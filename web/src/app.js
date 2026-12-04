// Hunch web page: connect a devnet wallet, list markets, stake, resolve, claim.
// Devnet only. Stakes are devnet SOL (wrapped as wSOL inside each transaction), which has no monetary value.
import { AnchorProvider, BN, Program } from "@coral-xyz/anchor";
import { Connection, PublicKey } from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  getMinimumBalanceForRentExemptAccount,
} from "@solana/spl-token";
import idl from "../idl.json";
import { CATEGORIES, EXAMPLES, tagged, parseQuestion } from "./examples.mjs";
import { QUESTION_LIMIT, RESERVE, utf8Bytes, spendable, stakeOverReserve } from "./money.mjs";
import { isWsol, wrapStakeIxs, throwawayClaimPlan } from "./wsol.mjs";
import { detectCoin, coinById, getChart, chartHtml } from "./charts.mjs";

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
let tab = "swipe";
let lastBalance = null; // base units, or null when no wallet
let loaded = false;
const skipOrder = []; // market keys skipped this visit, oldest first (they come back at the end)
const handled = new Set(); // market keys the user staked on this visit

const $ = (id) => document.getElementById(id);
const big = (bn) => BigInt("0x" + bn.toString(16)); // via hex: avoids a BN decimal-print quirk
function fmt(base) {
  const whole = base / UNIT;
  const frac = (base % UNIT).toString().padStart(CFG.decimals, "0").slice(0, 4).replace(/0+$/, "");
  if (base > 0n && whole === 0n && !frac) return "<0.0001";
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
function shortKey(pk) {
  const s = typeof pk === "string" ? pk : pk.toBase58();
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}
// Who can post the result, and that they may also have a stake. No program change: this is display only.
function resolverLine(m) {
  const a = m.account;
  const who = shortKey(a.resolver);
  const role = a.resolver.equals(a.creator) ? " (the market creator)" : "";
  return `Resolver: ${who}${role}. They post the result and can also have a stake. You are trusting them to report the result honestly.`;
}
// The category is stored as a "[World]"-style tag at the front of the on-chain question; show it as a word chip.
function qHtml(full) {
  const { cat, text } = parseQuestion(full);
  return { chip: `<span class="cat">${esc(cat)}</span>`, text: esc(text) };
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
  if (/insufficient funds/i.test(m) || /0x1\b/.test(m)) return "Not enough devnet SOL in this wallet (a little extra is needed for fees)";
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
  // Only SOL markets (wrapped SOL mint): the mint sits after the 8-byte tag, creator and resolver.
  const all = await program.account.market.all([{ memcmp: { offset: 8 + 32 + 32, bytes: MINT.toBase58() } }]);
  markets = all.sort((a, b) => b.account.createdTs.toNumber() - a.account.createdTs.toNumber());
  positions = new Map();
  if (wallet && markets.length) {
    const keys = markets.map((m) => positionPda(m.publicKey, wallet.publicKey));
    const infos = await program.account.position.fetchMultiple(keys);
    markets.forEach((m, i) => infos[i] && positions.set(m.publicKey.toBase58(), infos[i]));
  }
}
// Stakes are native SOL: the page wraps the exact amount into wSOL inside the same transaction.
async function walletBalance() {
  if (!wallet) return null;
  try {
    return BigInt(await conn.getBalance(wallet.publicKey, "confirmed"));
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
  $("create-form-wrap").hidden = !wallet;
  $("create-connect").hidden = !!wallet;
  if (!loaded) {
    $("list").innerHTML = `<p class="muted">Loading markets from devnet…</p>`;
    $("deck-area").innerHTML = `<p class="muted center">Loading markets from devnet…</p>`;
  }
  try {
    await loadMarkets();
  } catch (e) {
    const msg = `<p class="error">Couldn't load markets: ${esc(friendlyError(e))}</p>`;
    $("list").innerHTML = msg;
    $("deck-area").innerHTML = msg;
    return;
  }
  loaded = true;
  lastBalance = await walletBalance();
  $("balance").textContent = lastBalance === null ? "" : `Your balance: ${fmt(lastBalance)} ${CFG.symbol}`;
  render();
  renderDeck();
}
function render() {
  const todo = markets.filter((m) => {
    const st = status(m).key, p = positions.get(m.publicKey.toBase58());
    return wallet && ((st !== "open" && owed(m, p) > 0n) || (st === "awaiting" && m.account.resolver.toBase58() === wallet.publicKey.toBase58()));
  }).length;
  $("tab-markets").textContent = todo ? `Markets (${todo} to act on)` : "Markets";
  if (!markets.length) {
    $("list").innerHTML = `<p class="muted">No markets yet.${wallet ? " Create the first one in the Create tab." : " Connect a wallet to create one."}</p>`;
    return;
  }
  $("list").innerHTML = markets.map(card).join("");
  void fillCharts();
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
      <input id="amt-${k}" inputmode="decimal" placeholder="Amount in ${CFG.symbol}" aria-label="Stake amount">
      <button class="no" data-act="stake" data-side="2" data-m="${k}">✕ Stake NO</button>
      <button class="yes" data-act="stake" data-side="1" data-m="${k}">✓ Stake YES</button></div>`;
  }
  if (isResolver && st.key === "awaiting") {
    actions += `<div class="row resolver"><span>You're the resolver. Result:</span>
      <button class="no" data-act="resolve" data-o="2" data-m="${k}">✕ NO won</button>
      <button class="yes" data-act="resolve" data-o="1" data-m="${k}">✓ YES won</button>
      <button data-act="resolve" data-o="3" data-m="${k}">Void (refund all)</button></div>`;
  }
  if (wallet && due > 0n) {
    actions += `<div class="row"><button class="claim" data-act="claim" data-m="${k}">Claim ${fmt(due)} ${CFG.symbol}</button></div>`;
  }
  let mine = "";
  if (p) {
    const parts = [];
    if (big(p.noAmount) > 0n) parts.push(`✕ NO ${fmt(big(p.noAmount))}`);
    if (big(p.yesAmount) > 0n) parts.push(`✓ YES ${fmt(big(p.yesAmount))}`);
    mine = `<p class="mine">Your stake: ${parts.join(" · ")}${p.claimed ? " · claimed ✓" : ""}</p>`;
    if (st.key === "open" && pot > 0n) {
      const ifYes = big(p.yesAmount) > 0n ? (big(p.yesAmount) * pot) / yes : 0n;
      const ifNo = big(p.noAmount) > 0n ? (big(p.noAmount) * pot) / no : 0n;
      mine += `<p class="muted small">At today's pools you'd get ${fmt(ifYes)} if YES wins, ${fmt(ifNo)} if NO wins.</p>`;
    }
  }
  return `<article class="market ${st.key}">
    <h3>${qHtml(a.question).chip}${qHtml(a.question).text}</h3>
    <p class="status">${esc(st.label)}</p>
    <div class="bar" role="img" aria-label="NO ${pct(no, pot)} percent on the left, YES ${pct(yes, pot)} percent on the right">
      <div class="n" style="width:${pct(no, pot)}%"></div></div>
    <div class="pools"><span>✕ NO ${fmt(no)} (${pct(no, pot)}%)</span><span>Pot ${fmt(pot)} ${CFG.symbol}</span><span>✓ YES ${fmt(yes)} (${pct(yes, pot)}%)</span></div>
    ${chartSlot(a.question, "lg")}
    ${mine}${actions}
    <p class="muted small">Closes ${when(a.closeTs.toNumber())} · ${esc(resolverLine(m))} ·
      <a target="_blank" rel="noopener" href="https://explorer.solana.com/address/${k}?cluster=${CFG.cluster}">on-chain account</a></p>
  </article>`;
}

// ---------- actions ----------
async function run(label, fn) {
  let pending, ok = false;
  try {
    pending = toast(label + "… approve it in your wallet", "info");
    const sig = await fn();
    pending.remove();
    toast(label + " done", "ok", sig);
    ok = true;
  } catch (e) {
    console.error(e);
    pending?.remove();
    toast(label + " failed: " + friendlyError(e), "error");
  }
  await refresh();
  return ok;
}
function marketByKey(k) {
  return markets.find((m) => m.publicKey.toBase58() === k);
}
function stakeTx(m, side, amount) {
  const user = wallet.publicKey;
  const mint = m.account.mint;
  const { ata, ixs } = wrapStakeIxs(user, amount, mint);
  return run(side === 1 ? "Stake YES" : "Stake NO", () =>
    program.methods.stake(side, new BN(amount.toString()))
      .accountsPartial({
        user, market: m.publicKey, mint, vault: m.account.vault,
        userToken: ata,
        position: positionPda(m.publicKey, user),
      })
      // Wrap exactly the stake into the user's standard wSOL account (then the program moves it to the vault).
      .preInstructions(ixs)
      .rpc());
}
async function doStake(k, side) {
  const amount = parseAmount($("amt-" + k).value);
  const total = (await walletBalance()) ?? 0n;
  const over = stakeOverReserve(amount, total);
  if (over) {
    toast(`Keep at least ${fmt(over.reserve)} ${CFG.symbol} for fees. You can stake up to ${fmt(over.cap)}.`, "error");
    return;
  }
  await stakeTx(marketByKey(k), side, amount);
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
  const mint = m.account.mint;
  if (isWsol(mint)) {
    // Claim into a fresh throwaway wSOL account and close it, so winnings arrive as plain SOL
    // and the user's standard wSOL account (and any balance already in it) is left alone.
    const rent = await getMinimumBalanceForRentExemptAccount(conn);
    const plan = throwawayClaimPlan(user, mint, rent);
    await run("Claim", () =>
      program.methods.claim()
        .accountsPartial({
          user, market: m.publicKey, mint, vault: m.account.vault,
          userToken: plan.tokenAccount, position: positionPda(m.publicKey, user),
        })
        .preInstructions(plan.pre)
        .postInstructions(plan.post)
        .signers(plan.signers)
        .rpc());
    return;
  }
  const ata = getAssociatedTokenAddressSync(mint, user);
  await run("Claim", () =>
    program.methods.claim()
      .accountsPartial({
        user, market: m.publicKey, mint, vault: m.account.vault,
        userToken: ata, position: positionPda(m.publicKey, user),
      })
      .preInstructions([createAssociatedTokenAccountIdempotentInstruction(user, ata, user, mint)])
      .rpc());
}
async function doCreate(ev) {
  ev.preventDefault();
  const text = $("question").value.trim();
  const q = text ? tagged($("category").value, text) : "";
  const mult = { minutes: 60, hours: 3600, days: 86400 }[$("close-unit").value];
  const closeIn = Math.round(Number($("close-in").value) * mult);
  const windowSecs = Math.round(Number($("window").value) * 3600);
  if (!q) return toast("Write a question first", "error");
  const qBytes = utf8Bytes(q);
  if (qBytes > QUESTION_LIMIT) return toast(`That question is ${qBytes - QUESTION_LIMIT} bytes too long (${QUESTION_LIMIT} byte max, including the [${$("category").value}] tag)`, "error");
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
  $("example").value = "";
  $("example-note").hidden = true;
  updateQlen();
}
// ---- example topics: prefill the form (demo examples, not a news feed) ----
function updateQlen() {
  const t = $("question").value.trim();
  const n = t ? utf8Bytes(tagged($("category").value, t)) : 0;
  $("qlen").textContent = `${n}/${QUESTION_LIMIT} bytes (with the category tag)`;
  $("qlen").classList.toggle("over", n > QUESTION_LIMIT);
}
function initExamples() {
  $("category").innerHTML = CATEGORIES.map((c) => `<option>${c}</option>`).join("");
  const now = Date.now();
  const usable = EXAMPLES.map((e, i) => ({ ...e, i, hoursLeft: (Date.parse(e.closeAt) - now) / 3600000 })).filter((e) => e.hoursLeft >= 1);
  $("example").innerHTML = `<option value="">Pick an example to start from…</option>` +
    CATEGORIES.filter((c) => usable.some((e) => e.cat === c)).map((c) =>
      `<optgroup label="${c}">${usable.filter((e) => e.cat === c).map((e) => `<option value="${e.i}">${esc(e.q)}</option>`).join("")}</optgroup>`).join("");
  $("example").addEventListener("change", () => {
    const e = EXAMPLES[Number($("example").value)];
    if (!e) { $("example-note").hidden = true; return; }
    const hours = Math.max(1, Math.floor((Date.parse(e.closeAt) - Date.now()) / 3600000)); // round down: never close after the event
    $("question").value = e.q;
    $("category").value = e.cat;
    $("close-in").value = hours; $("close-unit").value = "hours";
    $("window").value = e.resolveHours;
    $("example-note").hidden = false;
    $("example-note").innerHTML = `<strong>Example for the demo.</strong> Check the latest facts and adjust the date or price level before creating. Suggested source for the resolver: ${esc(e.source)}.`;
    updateQlen();
  });
  $("category").addEventListener("change", updateQlen);
}

// ---------- swipe deck ----------
const DIR = { yes: { side: 1, word: "YES", sym: "▲" }, no: { side: 2, word: "NO", sym: "▼" } };
const THRESHOLD = 90; // px of drag that counts as a swipe
let busy = false; // a card is flying out, the stake sheet is open or a transaction is running
let pendingStake = null; // { key, side }

function chartSlot(question, size) {
  const coin = detectCoin(question);
  if (!coin) return "";
  return `<div class="price-chart" data-coin="${coin.id}" data-size="${size}" hidden></div>`;
}
async function fillCharts() {
  const nodes = document.querySelectorAll(".price-chart");
  if (!nodes.length) return;
  try {
    await Promise.all([...nodes].map(async (el) => {
      const coin = coinById(el.dataset.coin);
      if (!coin) return;
      const data = await getChart(coin.id);
      if (!data) return;
      el.innerHTML = chartHtml(coin, data, el.dataset.size);
      if (el.innerHTML) el.hidden = false;
    }));
  } catch {
    // Keep the slots hidden; a failed fetch must not break the page.
  }
}
function deckMarkets() {

  const open = markets.filter((m) => status(m).key === "open" && !handled.has(m.publicKey.toBase58()));
  const byKey = new Map(open.map((m) => [m.publicKey.toBase58(), m]));
  const fresh = open.filter((m) => !skipOrder.includes(m.publicKey.toBase58()));
  const back = skipOrder.filter((k) => byKey.has(k)).map((k) => byKey.get(k));
  return [...fresh, ...back];
}
function deckCardHtml(m, role) {
  const a = m.account, k = m.publicKey.toBase58();
  const yes = big(a.yesTotal), no = big(a.noTotal), pot = yes + no;
  const p = positions.get(k);
  const mine = [];
  if (p && big(p.noAmount) > 0n) mine.push(`✕ NO ${fmt(big(p.noAmount))}`);
  if (p && big(p.yesAmount) > 0n) mine.push(`✓ YES ${fmt(big(p.yesAmount))}`);
  return `<article class="swipe-card ${role}" data-m="${k}" ${role === "top" ? 'id="topcard" tabindex="0" aria-label="Market card. Arrow right stakes YES, arrow left stakes NO, arrow up skips."' : 'aria-hidden="true"'}>
    <div class="stamp no" aria-hidden="true">✕</div>
    <div class="stamp yes" aria-hidden="true">✓</div>
    <div class="stamp skip" aria-hidden="true">↑</div>
    <p class="muted small">Closes in <strong class="closes" data-ts="${a.closeTs.toNumber()}">${until(a.closeTs.toNumber())}</strong> · ${esc(when(a.closeTs.toNumber()))}</p>
    <span class="cat">${esc(parseQuestion(a.question).cat)}</span>
    <h3 class="q">${esc(parseQuestion(a.question).text)}</h3>
    <div class="bar" role="img" aria-label="NO ${pct(no, pot)} percent on the left, YES ${pct(yes, pot)} percent on the right"><div class="n" style="width:${pct(no, pot)}%"></div></div>
    <div class="pools"><span>✕ NO ${pct(no, pot)}%</span><span>✓ YES ${pct(yes, pot)}%</span></div>
    <p class="pot">Pot: <strong>${fmt(pot)} ${CFG.symbol}</strong></p>
    ${chartSlot(a.question, "sm")}
    ${mine.length ? `<p class="mine">Your stake: ${mine.join(" · ")}</p>` : ""}
  </article>`;
}
function renderDeck() {
  if (busy) return; // don't rebuild under a card that is moving or a sheet that is open
  const area = $("deck-area");
  const deck = deckMarkets();
  if (!deck.length) {
    const anyOpen = markets.some((m) => status(m).key === "open");
    area.innerHTML = `<div class="empty"><h3>${anyOpen ? "You're all caught up" : "No open markets right now"}</h3>
      <p class="muted">${anyOpen ? "You've been through every open market." : "Be the first to ask a question."}</p>
      <div class="row center">${skipOrder.length || handled.size ? '<button id="deck-reset">↺ Start the deck again</button>' : ""}
      <button id="go-create">+ Create a market</button><button id="go-markets">See all markets</button></div></div>`;
    $("deck-buttons").hidden = true;
    return;
  }
  $("deck-buttons").hidden = false;
  area.innerHTML = `<div class="deck">${deck[1] ? deckCardHtml(deck[1], "behind") : ""}${deckCardHtml(deck[0], "top")}</div>
    <p class="muted small center deck-count">${deck.length} open market${deck.length === 1 ? "" : "s"}</p>`;
  attachDrag($("topcard"));
  void fillCharts();
}
function intent(dx, dy) {
  // Which way is this drag pointing? null until it is clearly one of the three.
  if (-dy > Math.abs(dx) && -dy > 30) return "skip";
  if (Math.abs(dx) > 30 && Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? "yes" : "no";
  return null;
}
function paintDrag(card, dx, dy) {
  const it = intent(dx, dy);
  card.style.transform = `translate(${dx}px, ${Math.min(dy, 40)}px) rotate(${dx / 18}deg)`;
  const strength = Math.min(1, Math.max(Math.abs(dx), -dy) / THRESHOLD);
  for (const n of ["yes", "no", "skip"]) {
    card.classList.toggle("drag-" + n, it === n);
    card.querySelector(".stamp." + n).style.opacity = it === n ? String(0.35 + 0.65 * strength) : "0";
  }
  card.classList.toggle("committed", it !== null && strength >= 1);
  return it;
}
function snapBack(card) {
  card.style.transition = "transform .25s ease";
  card.style.transform = "";
  card.classList.remove("drag-yes", "drag-no", "drag-skip", "committed");
  card.querySelectorAll(".stamp").forEach((e) => (e.style.opacity = "0"));
}
function attachDrag(card) {
  let sx = 0, sy = 0, dx = 0, dy = 0, active = false;
  card.addEventListener("pointerdown", (e) => {
    if (busy || (e.pointerType === "mouse" && e.button !== 0)) return;
    active = true; dx = dy = 0; sx = e.clientX; sy = e.clientY;
    card.setPointerCapture(e.pointerId);
    card.style.transition = "none";
    card.classList.add("dragging");
  });
  card.addEventListener("pointermove", (e) => {
    if (!active) return;
    dx = e.clientX - sx; dy = e.clientY - sy;
    paintDrag(card, dx, dy);
  });
  const end = () => {
    if (!active) return;
    active = false;
    card.classList.remove("dragging");
    const it = intent(dx, dy);
    const far = Math.max(Math.abs(dx), -dy) >= THRESHOLD;
    if (it && far) commit(it, card); else snapBack(card);
  };
  card.addEventListener("pointerup", end);
  card.addEventListener("pointercancel", end);
}
function fly(card, dir) {
  const off = { yes: [window.innerWidth * 0.55, 0, 14], no: [-window.innerWidth * 0.55, 0, -14], skip: [0, -window.innerHeight * 0.6, 0] }[dir];
  card.style.transition = "transform .28s ease, opacity .28s ease";
  card.style.transform = `translate(${off[0]}px, ${off[1]}px) rotate(${off[2]}deg)`;
  card.classList.remove("drag-yes", "drag-no", "drag-skip");
  card.classList.add("drag-" + dir, "committed");
  card.querySelector(".stamp." + dir).style.opacity = "1";
  if (dir === "skip") card.style.opacity = "0";
  return new Promise((r) => setTimeout(r, 300));
}
async function commit(dir, card = $("topcard")) {
  if (busy || !card) return;
  busy = true;
  const k = card.dataset.m;
  await fly(card, dir);
  if (dir === "skip") {
    const i = skipOrder.indexOf(k);
    if (i >= 0) skipOrder.splice(i, 1);
    skipOrder.push(k);
    busy = false;
    if (deckMarkets().length === 1) toast("That's the only open market, so it stays here.", "info");
    renderDeck();
    return;
  }
  // YES or NO: make sure a wallet is connected, then ask how much.
  if (!wallet) {
    try { await connect(); } catch (e) { toast(friendlyError(e), "error"); }
    if (!wallet) { busy = false; snapBack(card); return; }
  }
  pendingStake = { key: k, side: DIR[dir].side, dir };
  await openSheet();
}
function cancelSheet() {
  $("sheet").hidden = true;
  pendingStake = null;
  busy = false;
  const card = $("topcard");
  if (card) { card.style.opacity = ""; snapBack(card); }
}

// ---------- stake sheet ----------
let sheetBalance = 0n;
async function openSheet() {
  const m = marketByKey(pendingStake.key);
  const d = DIR[pendingStake.dir];
  const sheet = $("sheet");
  $("sheet-card").className = "sheet-card " + pendingStake.dir;
  $("sheet-title").textContent = `${d.sym} Stake on ${d.word}`;
  { const pq = parseQuestion(m.account.question); $("sheet-question").textContent = `${pq.cat.toUpperCase()}: ${pq.text}`; }
  $("sheet-resolver").textContent = resolverLine(m);
  $("sheet-custom").value = "";
  $("sheet-error").textContent = "";
  $("sheet-balance").textContent = "Checking your balance…";
  sheet.hidden = false;
  $("sheet-confirm").disabled = true;
  const total = (await walletBalance()) ?? 0n;
  lastBalance = total;
  sheetBalance = spendable(total);
  $("balance").textContent = `Your balance: ${fmt(total)} ${CFG.symbol}`;
  $("sheet-balance").innerHTML = `Your balance: <strong>${fmt(total)} ${CFG.symbol}</strong> · you can stake up to <strong>${fmt(sheetBalance)}</strong> (${fmt(RESERVE)} stays back for fees)` +
    (sheetBalance === 0n ? `<br><span class="error">You need devnet SOL to stake. Get some free at faucet.solana.com, then try again.</span>` : "");
  const chips = [["0.01", 10_000_000n], ["0.05", 50_000_000n], ["0.1", 100_000_000n]].map(([label, v]) => ({ label, v }));
  chips.push({ label: "Max", v: sheetBalance });
  $("sheet-chips").innerHTML = chips.map((c, i) =>
    `<button type="button" class="chip" data-v="${c.v}" aria-pressed="false" ${c.v > sheetBalance || c.v === 0n ? "disabled" : ""}>${c.label}${c.label === "Max" ? ` (${fmt(c.v)})` : ""}</button>`).join("");
  updateSheet();
  $("sheet-card").focus();
}
function sheetAmount() {
  const t = $("sheet-custom").value.trim();
  if (!t) return null;
  try { return parseAmount(t); } catch (e) { return e; }
}
function updateSheet() {
  const m = marketByKey(pendingStake.key);
  const d = DIR[pendingStake.dir];
  const amt = sheetAmount();
  const err = $("sheet-error"), prev = $("sheet-preview"), ok = $("sheet-confirm");
  err.textContent = ""; prev.textContent = ""; ok.disabled = true;
  document.querySelectorAll("#sheet-chips .chip").forEach((c) => c.setAttribute("aria-pressed", String(typeof amt === "bigint" && BigInt(c.dataset.v) === amt)));
  if (amt === null) return;
  if (typeof amt !== "bigint") { err.textContent = amt.message; return; }
  if (amt > sheetBalance) { err.textContent = `That's more than your balance (${fmt(sheetBalance)} ${CFG.symbol})`; return; }
  ok.disabled = false;
  const a = m.account, p = positions.get(pendingStake.key);
  const yes = big(a.yesTotal), no = big(a.noTotal);
  const sideTotal = (d.side === 1 ? yes : no) + amt;
  const myTotal = (p ? big(d.side === 1 ? p.yesAmount : p.noAmount) : 0n) + amt;
  const win = (myTotal * (yes + no + amt)) / sideTotal;
  prev.innerHTML = `If <strong>${d.word}</strong> wins you'd get about <strong>${fmt(win)} ${CFG.symbol}</strong> back at today's pools. If it loses, this stake goes to the other side.`;
}
async function confirmSheet() {
  const amt = sheetAmount();
  if (typeof amt !== "bigint" || amt > sheetBalance) return;
  const { key, side } = pendingStake;
  const m = marketByKey(key);
  $("sheet").hidden = true;
  pendingStake = null;
  const ok = await stakeTx(m, side, amt); // refreshes the page data when it finishes
  if (ok) handled.add(key);
  busy = false;
  renderDeck();
}

// ---------- tabs and wiring ----------
function setTab(t) {
  tab = t;
  for (const name of ["swipe", "markets", "create"]) {
    $("view-" + name).hidden = name !== t;
    $("tab-" + name).setAttribute("aria-selected", String(name === t));
  }
  if (t === "swipe") renderDeck();
}
document.addEventListener("click", (ev) => {
  const t = ev.target.closest("[data-tab]");
  if (t) return setTab(t.dataset.tab);
  if (ev.target.id === "go-create") return setTab("create");
  if (ev.target.id === "go-markets") return setTab("markets");
  if (ev.target.id === "deck-reset") { skipOrder.length = 0; handled.clear(); return renderDeck(); }
  const db = ev.target.closest("[data-swipe]");
  if (db) return commit(db.dataset.swipe);
  const chip = ev.target.closest("#sheet-chips .chip");
  if (chip && !chip.disabled) { $("sheet-custom").value = fmtPlain(BigInt(chip.dataset.v)); return updateSheet(); }
  const b = ev.target.closest("button[data-act]");
  if (!b) return;
  const k = b.dataset.m;
  if (b.dataset.act === "stake") doStake(k, Number(b.dataset.side)).catch((e) => toast(friendlyError(e), "error"));
  if (b.dataset.act === "resolve") doResolve(k, Number(b.dataset.o));
  if (b.dataset.act === "claim") doClaim(k);
});
function fmtPlain(base) {
  const frac = (base % UNIT).toString().padStart(CFG.decimals, "0").replace(/0+$/, "");
  return (base / UNIT).toString() + (frac ? "." + frac : "");
}
function openInfo() {
  $("info").hidden = false;
  $("info-card").focus();
}
function closeInfo() {
  if ($("info").hidden) return;
  $("info").hidden = true;
  $("info-open").focus();
}
document.addEventListener("keydown", (ev) => {
  if (!$("info").hidden) {
    if (ev.key === "Escape") closeInfo();
    return;
  }
  if (pendingStake) {
    if (ev.key === "Escape") cancelSheet();
    return;
  }
  if (tab !== "swipe" || busy) return;
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName)) return;
  const dir = { ArrowLeft: "no", ArrowRight: "yes", ArrowUp: "skip" }[ev.key];
  if (dir && $("topcard")) { ev.preventDefault(); commit(dir); }
});
$("sheet-custom").addEventListener("input", updateSheet);
$("sheet-custom").addEventListener("keydown", (ev) => { if (ev.key === "Enter" && !$("sheet-confirm").disabled) confirmSheet(); });
$("sheet-confirm").addEventListener("click", confirmSheet);
$("sheet-cancel").addEventListener("click", cancelSheet);
$("sheet").addEventListener("click", (ev) => { if (ev.target.id === "sheet") cancelSheet(); });
$("connect").addEventListener("click", () => (wallet ? disconnect() : connect().catch((e) => toast(friendlyError(e), "error"))));
$("create").addEventListener("submit", doCreate);
$("refresh").addEventListener("click", refresh);
$("info-open").addEventListener("click", openInfo);
$("info-close").addEventListener("click", closeInfo);
$("info").addEventListener("click", (ev) => { if (ev.target.id === "info") closeInfo(); });
$("question").addEventListener("input", updateQlen);
const THEMES = ["sky", "graphite", "sand", "mist"];
function applyTheme(name) {
  const t = THEMES.includes(name) ? name : "graphite";
  document.documentElement.setAttribute("data-theme", t);
  document.querySelectorAll(".theme-opt").forEach((b) => {
    b.setAttribute("aria-pressed", b.dataset.theme === t ? "true" : "false");
  });
}
function initTheme() {
  const q = new URLSearchParams(location.search).get("theme");
  applyTheme(q || "graphite");
  document.querySelectorAll(".theme-opt").forEach((b) => {
    b.addEventListener("click", () => applyTheme(b.dataset.theme));
  });
}
initTheme();
initExamples();
setInterval(() => {
  if (markets.length && tab === "markets") render();
  document.querySelectorAll(".closes").forEach((e) => (e.textContent = until(Number(e.dataset.ts))));
}, 15000);
setTab("swipe");
refresh();
