// SUMO Markets web page: connect a devnet wallet, list markets, stake, resolve, claim.
// Devnet only. Test $SUMO has no monetary value.
import { AnchorProvider, BN, Program } from "@coral-xyz/anchor";
import { Connection, PublicKey, Transaction } from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
} from "@solana/spl-token";
import idl from "../idl.json";

const CFG = window.SUMO_MARKETS_CONFIG;
const PROGRAM_ID = new PublicKey(CFG.programId);
const MINT = new PublicKey(CFG.mint);
const UNIT = 10n ** BigInt(CFG.decimals);
const OUTCOME = { 0: "Open", 1: "YES won", 2: "NO won", 3: "Void (refunds)" };
const conn = new Connection(CFG.rpcUrl, "confirmed");
const readOnlyWallet = {
  publicKey: PublicKey.default,
  signTransaction: async () => { throw new Error("Connect a wallet first"); },
  signAllTransactions: async () => { throw new Error("Connect a wallet first"); },
};

let wallet = null; // { provider, publicKey }
let program = new Program({ ...idl, address: CFG.programId }, new AnchorProvider(conn, readOnlyWallet, {}));
let markets = [];
let positions = new Map(); // market pubkey -> position

const $ = (id) => document.getElementById(id);
const big = (bn) => BigInt("0x" + bn.toString(16)); // via hex: avoids a BN decimal-print quirk
function fmt(base) {
  const whole = base / UNIT;
  const frac = (base % UNIT).toString().padStart(CFG.decimals, "0").replace(/0+$/, "").slice(0, 4);
  return whole.toLocaleString("en-GB") + (frac ? "." + frac : "");
}
function parseAmount(text) {
  const t = String(text).trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error("Enter an amount like 10 or 2.5");
  const [w, f = ""] = t.split(".");
  if (f.length > CFG.decimals) throw new Error("Too many decimal places");
  const v = BigInt(w) * UNIT + BigInt(f.padEnd(CFG.decimals, "0"));
  if (v <= 0n) throw new Error("Amount must be more than zero");
  return v;
}
function when(ts) {
  return new Date(ts * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}
function until(ts) {
  let s = ts - Math.floor(Date.now() / 1000);
  if (s <= 0) return "now";
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  const m = Math.floor(s / 60); s %= 60;
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function toast(msg, kind = "info", sig) {
  const el = document.createElement("div");
  el.className = "toast " + kind;
  el.innerHTML = esc(msg) + (sig ? ` <a target="_blank" rel="noopener" href="https://explorer.solana.com/tx/${sig}?cluster=${CFG.cluster}">View on Explorer</a>` : "");
  $("toasts").prepend(el);
  setTimeout(() => el.remove(), 12000);
  return el;
}
function friendlyError(e) {
  const m = (e && (e.error?.errorMessage || e.message)) || String(e);
  if (/insufficient funds/i.test(m) || /0x1\b/.test(m)) return "Not enough test $SUMO in this wallet";
  if (/User rejected/i.test(m)) return "Cancelled in the wallet";
  if (/no record of a prior credit|AccountNotFound/i.test(m)) return "This wallet has no devnet SOL for fees. Get some from faucet.solana.com";
  return m.replace(/^AnchorError.*Error Message: /, "");
}

// ---------- wallet ----------
function findWallet() {
  if (window.phantom?.solana?.isPhantom) return { name: "Phantom", p: window.phantom.solana };
  if (window.solflare?.isSolflare) return { name: "Solflare", p: window.solflare };
  if (window.solana) return { name: "Wallet", p: window.solana };
  return null;
}
async function connect() {
  const w = findWallet();
  if (!w) {
    toast("No Solana wallet found. Install Phantom or Solflare, switch it to Devnet, then reload.", "error");
    return;
  }
  await w.p.connect();
  const publicKey = new PublicKey(w.p.publicKey.toString());
  wallet = { provider: w.p, publicKey, name: w.name };
  const adapter = {
    publicKey,
    signTransaction: (tx) => w.p.signTransaction(tx),
    signAllTransactions: (txs) => w.p.signAllTransactions(txs),
  };
  program = new Program({ ...idl, address: CFG.programId }, new AnchorProvider(conn, adapter, { commitment: "confirmed" }));
  $("resolver").placeholder = publicKey.toBase58();
  await refresh();
}
async function disconnect() {
  try { await wallet?.provider.disconnect(); } catch {}
  wallet = null;
  program = new Program({ ...idl, address: CFG.programId }, new AnchorProvider(conn, readOnlyWallet, {}));
  await refresh();
}

// ---------- PDAs ----------
const marketPda = (creator, id) =>
  PublicKey.findProgramAddressSync([Buffer.from("market"), creator.toBuffer(), id.toArrayLike(Buffer, "le", 8)], PROGRAM_ID)[0];
const vaultPda = (market) => PublicKey.findProgramAddressSync([Buffer.from("vault"), market.toBuffer()], PROGRAM_ID)[0];
const positionPda = (market, user) =>
  PublicKey.findProgramAddressSync([Buffer.from("position"), market.toBuffer(), user.toBuffer()], PROGRAM_ID)[0];

// ---------- data ----------
async function loadMarkets() {
  // Only markets for test $SUMO: the mint sits after the 8-byte tag, creator and resolver.
  const all = await program.account.market.all([{ memcmp: { offset: 8 + 32 + 32, bytes: MINT.toBase58() } }]);
  markets = all.sort((a, b) => b.account.createdTs.toNumber() - a.account.createdTs.toNumber());
  positions = new Map();
  if (wallet && markets.length) {
    const keys = markets.map((m) => positionPda(m.publicKey, wallet.publicKey));
    const infos = await program.account.position.fetchMultiple(keys);
    markets.forEach((m, i) => infos[i] && positions.set(m.publicKey.toBase58(), infos[i]));
  }
}
async function walletBalance() {
  if (!wallet) return null;
  const ata = getAssociatedTokenAddressSync(MINT, wallet.publicKey);
  try {
    const b = await conn.getTokenAccountBalance(ata);
    return BigInt(b.value.amount);
  } catch {
    return 0n;
  }
}

function status(m) {
  const now = Math.floor(Date.now() / 1000);
  const a = m.account;
  if (a.outcome !== 0) return { key: "resolved", label: OUTCOME[a.outcome] };
  if (now < a.closeTs.toNumber()) return { key: "open", label: `Open · closes in ${until(a.closeTs.toNumber())}` };
  if (now < a.resolveByTs.toNumber()) return { key: "awaiting", label: `Closed · waiting for result (refunds from ${when(a.resolveByTs.toNumber())})` };
  return { key: "expired", label: "Not resolved in time · everyone can take a refund" };
}
// Mirrors the on-chain payout(): pro-rata winnings, or a refund for void/expired markets.
function owed(m, p) {
  if (!p || p.claimed) return 0n;
  const a = m.account, yes = big(a.yesTotal), no = big(a.noTotal);
  const py = big(p.yesAmount), pn = big(p.noAmount);
  const now = Math.floor(Date.now() / 1000);
  if (a.outcome === 1) return py === 0n ? 0n : (py * (yes + no)) / yes;
  if (a.outcome === 2) return pn === 0n ? 0n : (pn * (yes + no)) / no;
  if (a.outcome === 3 || (a.outcome === 0 && now >= a.resolveByTs.toNumber())) return py + pn;
  return 0n;
}
function pct(part, total) {
  return total === 0n ? 50 : Number((part * 1000n) / total) / 10;
}

// ---------- render ----------
async function refresh() {
  $("connect").textContent = wallet ? `${wallet.name}: ${wallet.publicKey.toBase58().slice(0, 4)}…${wallet.publicKey.toBase58().slice(-4)} (disconnect)` : "Connect wallet";
  $("create-card").hidden = !wallet;
  $("list").innerHTML = `<p class="muted">Loading markets from devnet…</p>`;
  try {
    await loadMarkets();
  } catch (e) {
    $("list").innerHTML = `<p class="error">Couldn't load markets: ${esc(friendlyError(e))}</p>`;
    return;
  }
  const bal = await walletBalance();
  $("balance").textContent = bal === null ? "" : `Your test balance: ${fmt(bal)} $${CFG.symbol}`;
  render();
}
function render() {
  if (!markets.length) {
    $("list").innerHTML = `<p class="muted">No markets yet.${wallet ? " Create the first one above." : " Connect a wallet to create one."}</p>`;
    return;
  }
  $("list").innerHTML = markets.map(card).join("");
}
function card(m) {
  const a = m.account, k = m.publicKey.toBase58();
  const yes = big(a.yesTotal), no = big(a.noTotal), pot = yes + no;
  const st = status(m);
  const p = positions.get(k);
  const me = wallet?.publicKey.toBase58();
  const isResolver = me && a.resolver.toBase58() === me;
  const due = owed(m, p);
  let actions = "";
  if (wallet && st.key === "open") {
    actions += `<div class="row">
      <input id="amt-${k}" inputmode="decimal" placeholder="Amount of $${CFG.symbol}" aria-label="Stake amount">
      <button class="yes" data-act="stake" data-side="1" data-m="${k}">▲ Stake YES</button>
      <button class="no" data-act="stake" data-side="2" data-m="${k}">▼ Stake NO</button></div>`;
  }
  if (isResolver && st.key === "awaiting") {
    actions += `<div class="row resolver"><span>You're the resolver. Result:</span>
      <button class="yes" data-act="resolve" data-o="1" data-m="${k}">▲ YES won</button>
      <button class="no" data-act="resolve" data-o="2" data-m="${k}">▼ NO won</button>
      <button data-act="resolve" data-o="3" data-m="${k}">Void (refund all)</button></div>`;
  }
  if (wallet && due > 0n) {
    actions += `<div class="row"><button class="claim" data-act="claim" data-m="${k}">Claim ${fmt(due)} $${CFG.symbol}</button></div>`;
  }
  let mine = "";
  if (p) {
    const parts = [];
    if (big(p.yesAmount) > 0n) parts.push(`▲ YES ${fmt(big(p.yesAmount))}`);
    if (big(p.noAmount) > 0n) parts.push(`▼ NO ${fmt(big(p.noAmount))}`);
    mine = `<p class="mine">Your stake: ${parts.join(" · ")}${p.claimed ? " · claimed ✓" : ""}</p>`;
    if (st.key === "open" && pot > 0n) {
      const ifYes = big(p.yesAmount) > 0n ? (big(p.yesAmount) * pot) / yes : 0n;
      const ifNo = big(p.noAmount) > 0n ? (big(p.noAmount) * pot) / no : 0n;
      mine += `<p class="muted small">At today's pools you'd get ${fmt(ifYes)} if YES wins, ${fmt(ifNo)} if NO wins.</p>`;
    }
  }
  return `<article class="market ${st.key}">
    <h3>${esc(a.question)}</h3>
    <p class="status">${esc(st.label)}</p>
    <div class="bar" role="img" aria-label="YES ${pct(yes, pot)} percent, NO ${pct(no, pot)} percent">
      <div class="y" style="width:${pct(yes, pot)}%"></div></div>
    <div class="pools"><span>▲ YES ${fmt(yes)} (${pct(yes, pot)}%)</span><span>Pot ${fmt(pot)} $${CFG.symbol}</span><span>▼ NO ${fmt(no)} (${pct(no, pot)}%)</span></div>
    ${mine}${actions}
    <p class="muted small">Closes ${when(a.closeTs.toNumber())} · resolver ${a.resolver.toBase58().slice(0, 4)}…${a.resolver.toBase58().slice(-4)} ·
      <a target="_blank" rel="noopener" href="https://explorer.solana.com/address/${k}?cluster=${CFG.cluster}">on-chain account</a></p>
  </article>`;
}

// ---------- actions ----------
async function run(label, fn) {
  let pending;
  try {
    pending = toast(label + "… approve it in your wallet", "info");
    const sig = await fn();
    pending.remove();
    toast(label + " done", "ok", sig);
  } catch (e) {
    console.error(e);
    pending?.remove();
    toast(label + " failed: " + friendlyError(e), "error");
  }
  await refresh();
}
function marketByKey(k) {
  return markets.find((m) => m.publicKey.toBase58() === k);
}
async function doStake(k, side) {
  const m = marketByKey(k);
  const amount = parseAmount($("amt-" + k).value);
  const user = wallet.publicKey;
  await run(side === 1 ? "Stake YES" : "Stake NO", () =>
    program.methods.stake(side, new BN(amount.toString()))
      .accountsPartial({
        user, market: m.publicKey, mint: MINT, vault: m.account.vault,
        userToken: getAssociatedTokenAddressSync(MINT, user),
        position: positionPda(m.publicKey, user),
      }).rpc());
}
async function doResolve(k, outcome) {
  const m = marketByKey(k);
  if (!confirm(`Set the result to "${OUTCOME[outcome]}"? This can't be changed.`)) return;
  await run("Resolve", () =>
    program.methods.resolve(outcome).accountsPartial({ resolver: wallet.publicKey, market: m.publicKey }).rpc());
}
async function doClaim(k) {
  const m = marketByKey(k);
  const user = wallet.publicKey;
  const ata = getAssociatedTokenAddressSync(MINT, user);
  await run("Claim", () =>
    program.methods.claim()
      .accountsPartial({ user, market: m.publicKey, mint: MINT, vault: m.account.vault, userToken: ata, position: positionPda(m.publicKey, user) })
      .preInstructions([createAssociatedTokenAccountIdempotentInstruction(user, ata, user, MINT)])
      .rpc());
}
async function doCreate(ev) {
  ev.preventDefault();
  const q = $("question").value.trim();
  const mult = { minutes: 60, hours: 3600, days: 86400 }[$("close-unit").value];
  const closeIn = Math.round(Number($("close-in").value) * mult);
  const windowSecs = Math.round(Number($("window").value) * 3600);
  if (!q) return toast("Write a question first", "error");
  if (!(closeIn >= 60)) return toast("Staking must stay open for at least 1 minute", "error");
  let resolver = wallet.publicKey;
  if ($("resolver").value.trim()) {
    try { resolver = new PublicKey($("resolver").value.trim()); } catch { return toast("That resolver address isn't valid", "error"); }
  }
  const id = new BN(Date.now());
  const market = marketPda(wallet.publicKey, id);
  const close = Math.floor(Date.now() / 1000) + closeIn;
  await run("Create market", () =>
    program.methods.createMarket(id, q, new BN(close), new BN(close + windowSecs), resolver)
      .accountsPartial({ creator: wallet.publicKey, market, mint: MINT, vault: vaultPda(market) })
      .rpc());
  $("question").value = "";
}

document.addEventListener("click", (ev) => {
  const b = ev.target.closest("button[data-act]");
  if (!b) return;
  const k = b.dataset.m;
  if (b.dataset.act === "stake") doStake(k, Number(b.dataset.side)).catch((e) => toast(friendlyError(e), "error"));
  if (b.dataset.act === "resolve") doResolve(k, Number(b.dataset.o));
  if (b.dataset.act === "claim") doClaim(k);
});
$("connect").addEventListener("click", () => (wallet ? disconnect() : connect().catch((e) => toast(friendlyError(e), "error"))));
$("create").addEventListener("submit", doCreate);
$("refresh").addEventListener("click", refresh);
$("question").addEventListener("input", () => ($("qlen").textContent = `${$("question").value.trim().length}/140`));
setInterval(() => markets.length && render(), 1000 * 15);
refresh();
