// Browser test for the swipe deck: mouse, keyboard, buttons and touch, on a throwaway local chain.
// Run it with scripts/test-ui.sh (starts and stops the local validator). Needs Google Chrome.
import { createRequire } from "module";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(ROOT, "package.json"));
const anchor = require("@coral-xyz/anchor");
const web3 = require("@solana/web3.js");
const spl = require("@solana/spl-token");
import nacl from "tweetnacl";
import puppeteer from "puppeteer-core";
import fs from "fs";
import net from "net";
import { spawn } from "child_process";

const RPC = "http://127.0.0.1:18899";
const OUT = process.env.SHOTS_DIR || path.join(ROOT, "tests/ui/out");
const SITE = fs.mkdtempSync(path.join(os.tmpdir(), "sumo-markets-site-"));
const CHROME = process.env.CHROME || "/usr/bin/google-chrome";
fs.mkdirSync(OUT, { recursive: true });
const conn = new web3.Connection(RPC, "confirmed");
const { Keypair, LAMPORTS_PER_SOL, PublicKey } = web3;
const { EXAMPLES, tagged } = await import(path.join(ROOT, "web/src/examples.mjs"));
const { utf8Bytes, QUESTION_LIMIT } = await import(path.join(ROOT, "web/src/money.mjs"));
const idl = JSON.parse(fs.readFileSync(path.join(ROOT, "target/idl/sumo_markets.json"), "utf8"));
const PID = new PublicKey(idl.address);

let results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  [" + extra + "]" : "")); };

// ---------- chain setup ----------
const admin = Keypair.generate(), creator = Keypair.generate(), user = Keypair.generate();
for (const k of [admin, creator, user]) await conn.confirmTransaction(await conn.requestAirdrop(k.publicKey, 5 * LAMPORTS_PER_SOL), "confirmed");
const mint = spl.NATIVE_MINT; // stakes are native SOL, wrapped as wSOL in each transaction
const prog = new anchor.Program(idl, new anchor.AnchorProvider(conn, new anchor.Wallet(creator), { commitment: "confirmed" }));
const pda = (seeds) => PublicKey.findProgramAddressSync(seeds, PID)[0];
const mk = (id) => pda([Buffer.from("market"), creator.publicKey.toBuffer(), new anchor.BN(id).toArrayLike(Buffer, "le", 8)]);
// one sample question from each of three categories, in the order they are created (the deck shows the newest first)
const picks = [EXAMPLES.find((e) => e.cat === "World"), EXAMPLES.find((e) => e.cat === "US"), EXAMPLES.find((e) => e.cat === "Crypto")];
const questions = picks.map((e) => tagged(e.cat, e.q)); // what is stored on-chain
const plain = picks.map((e) => e.q); // what the card shows (the tag becomes a chip)
const markets = [];
for (let i = 0; i < questions.length; i++) {
  const id = (Date.now() % 1000000000) + i, m = mk(id), close = Math.floor(Date.now() / 1000) + 3600 * (i + 1);
  await prog.methods.createMarket(new anchor.BN(id), questions[i], new anchor.BN(close), new anchor.BN(close + 86400), creator.publicKey)
    .accountsPartial({ creator: creator.publicKey, market: m, mint, vault: pda([Buffer.from("vault"), m.toBuffer()]) }).rpc();
  markets.push(m);
  await new Promise((r) => setTimeout(r, 1100)); // distinct created_ts so the deck order is stable
}
// give market 0 (the oldest) some stakes so the pot shows
const creatorAta = spl.getAssociatedTokenAddressSync(mint, creator.publicKey);
await prog.methods.stake(1, new anchor.BN(30_000_000)).accountsPartial({ user: creator.publicKey, market: markets[0], mint, vault: pda([Buffer.from("vault"), markets[0].toBuffer()]), userToken: creatorAta, position: pda([Buffer.from("position"), markets[0].toBuffer(), creator.publicKey.toBuffer()]) })
  .preInstructions([spl.createAssociatedTokenAccountIdempotentInstruction(creator.publicKey, creatorAta, creator.publicKey, mint), web3.SystemProgram.transfer({ fromPubkey: creator.publicKey, toPubkey: creatorAta, lamports: 30_000_000 }), spl.createSyncNativeInstruction(creatorAta)]).rpc();
console.log("chain ready: 3 open markets");
// deck order is newest first: [Q3, Q2, Q1]
const marketQ3 = markets[2];

// ---------- site copy pointed at the local chain ----------
fs.cpSync(path.join(ROOT, "web"), SITE, { recursive: true });
let cfg = fs.readFileSync(path.join(SITE, "config.js"), "utf8").replace(/rpcUrl: "[^"]+"/, `rpcUrl: "${RPC}"`).replace(/mint: "[^"]+"/, `mint: "${mint.toBase58()}"`).replace(/cluster: "devnet"/, 'cluster: "custom"');
fs.writeFileSync(path.join(SITE, "config.js"), cfg);
const PORT = await new Promise((res) => { const l = net.createServer().listen(0, "127.0.0.1", () => { const p = l.address().port; l.close(() => res(p)); }); });
const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "-d", SITE], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
const pageErrors = [];
async function newPage(opts = {}) {
  const page = await browser.newPage();
  if (opts.mobile) await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  else await page.setViewport({ width: 1100, height: 900 });
  page.on("pageerror", (e) => { pageErrors.push(e.message); console.log("PAGEERROR", e.message); });
  page.on("dialog", (d) => d.accept());
  await page.exposeFunction("__sign", (b64) => Buffer.from(nacl.sign.detached(Buffer.from(b64, "base64"), user.secretKey)).toString("base64"));
  await page.exposeFunction("__pub", () => user.publicKey.toBase58());
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    const url = req.url();
    if (/^https:\/\/api\.coingecko\.com\//.test(url)) {
      const id = (url.match(/coins\/([^/]+)/) || [])[1] || "bitcoin";
      const start = id === "solana" ? 200 : 100000;
      const end = id === "solana" ? 210 : 104000;
      const prices = [];
      for (let i = 0; i < 8; i++) prices.push([1_700_000_000_000 + i * 86_400_000, start + ((end - start) * i) / 7]);
      req.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ prices }), headers: { "access-control-allow-origin": "*" } });
      return;
    }
    req.continue();
  });
  await page.evaluateOnNewDocument(() => {
    let pk = null;
    window.__connects = 0;
    const signOne = async (tx) => { const sig = await window.__sign(tx.serializeMessage().toString("base64")); tx.addSignature(tx.feePayer, Buffer.from(sig, "base64")); return tx; };
    window.phantom = { solana: { isPhantom: true,
      get publicKey() { return pk && { toString: () => pk }; },
      async connect() { window.__connects++; pk = await window.__pub(); return { publicKey: this.publicKey }; },
      async disconnect() { pk = null; }, signTransaction: signOne,
      async signAllTransactions(txs) { for (const t of txs) await signOne(t); return txs; } } };
  });
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: "networkidle0" });
  return page;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const topQ = (p) => p.$eval("#topcard .q", (e) => e.textContent).catch(() => null);
const sheetOpen = (p) => p.$eval("#sheet", (e) => !e.hidden);
const waitTop = (p, q) => p.waitForFunction((s) => document.querySelector("#topcard .q")?.textContent === s, { timeout: 15000 }, q);
const waitSheet = (p, open = true) => p.waitForFunction((o) => !document.getElementById("sheet").hidden === o, { timeout: 15000 }, open);
const stampOpacity = (p, n) => p.$eval(`#topcard .stamp.${n}`, (e) => Number(e.style.opacity || 0));
const cardBox = async (p) => { const b = await p.$eval("#topcard", (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }); return b; };
// NO colour/controls must sit to the left of YES, matching left=NO and right=YES.
const sidesLayout = (p) => p.evaluate(() => {
  const box = (sel) => {
    const e = document.querySelector(sel);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { left: r.left, right: r.right, width: r.width, height: r.height, text: (e.textContent || "").trim() };
  };
  const noBtn = box('[data-swipe="no"]');
  const yesBtn = box('[data-swipe="yes"]');
  const skipBtn = box('[data-swipe="skip"]');
  const stampNo = box("#topcard .stamp.no");
  const stampYes = box("#topcard .stamp.yes");
  const bar = box("#topcard .bar");
  const n = box("#topcard .bar .n");
  const pools = [...document.querySelectorAll("#topcard .pools span")].map((s) => s.textContent.trim());
  return { noBtn, yesBtn, skipBtn, stampNo, stampYes, bar, n, pools };
});
const sidesOk = (s) => s.noBtn && s.yesBtn && s.bar && s.n
  && s.noBtn.left < s.yesBtn.left
  && s.skipBtn && s.noBtn.left < s.skipBtn.left && s.skipBtn.left < s.yesBtn.left
  && s.n.left <= s.bar.left + 1
  && /NO/.test(s.pools[0] || "") && /YES/.test(s.pools[s.pools.length - 1] || "");
// During a drag, the stamp must stay inside the viewport (on a phone the leading edge goes off-screen).
const stampOnScreen = (p, n) => p.evaluate((name) => {
  const e = document.querySelector(`#topcard .stamp.${name}`);
  const r = e.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  return {
    ok: Number(e.style.opacity || 0) > 0.8 && r.width > 1 && r.height > 1
      && r.left >= -0.5 && r.right <= vw + 0.5 && r.top >= -0.5 && r.bottom <= vh + 0.5,
    left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw, vh, opacity: Number(e.style.opacity || 0),
  };
}, n);
const onchain = async (m) => { const a = await prog.account.market.fetch(m); return { yes: BigInt("0x" + a.yesTotal.toString(16)), no: BigInt("0x" + a.noTotal.toString(16)) }; };

// ================= DESKTOP: mouse, keyboard, buttons =================
let page = await newPage();
await page.waitForSelector("#topcard");
check("deck shows newest market first", (await topQ(page)) === plain[2], await topQ(page));
check("deck count says 3 open markets", /3 open markets/.test(await page.$eval("#deck-area", (e) => e.innerText)));
const cardText = await page.$eval("#topcard", (e) => e.innerText);
check("card shows close time, split and pot", /Closes in/.test(cardText) && /YES/.test(cardText) && /NO/.test(cardText) && /Pot:/.test(cardText));
check("card has a category chip with a word label (Crypto)", (await page.$eval("#topcard .cat", (e) => e.textContent)) === "Crypto");
check("swipe card keeps the question, close time and pot, and does not show the resolver trust line", /Closes in/.test(cardText) && /Pot:/.test(cardText) && !/You are trusting them to report the result honestly\./.test(cardText) && !/Resolver:/.test(cardText));
check("the page is branded Hunch", (await page.$eval("h1", (e) => e.textContent.trim())) === "Hunch" && /Hunch/.test(await page.title()));
await page.waitForSelector("#topcard .chart-block svg path", { timeout: 10000 });
const chartText = await page.$eval("#topcard .chart-readout", (e) => e.textContent);
check("Bitcoin swipe card shows a 7-day chart and a worded price readout", /BTC/.test(chartText) && /up/.test(chartText) && /7 days/.test(chartText) && !/#[0-9A-Fa-f]{3,8}/.test(await page.$eval("#topcard .chart-block path", (e) => e.getAttribute("stroke") || "")), chartText);
check("the chart line uses the theme colour (currentColor), not a fixed hue", (await page.$eval("#topcard .chart-block path", (e) => e.getAttribute("stroke"))) === "currentColor");
const css = (sel, prop) => page.$eval(sel, (e, pr) => getComputedStyle(e)[pr], prop);
check("palette: page background #F5F5F7", (await css("body", "backgroundColor")) === "rgb(245, 245, 247)");
check("palette: card #FFFFFF and text #1D1D1F", (await css("#topcard", "backgroundColor")) === "rgb(255, 255, 255)" && (await css("#topcard", "color")) === "rgb(29, 29, 31)");
check("palette: NO and YES are white circles with taupe and charcoal icons", (await css('[data-swipe="no"]', "backgroundColor")) === "rgb(255, 255, 255)" && (await css('[data-swipe="no"]', "color")) === "rgb(107, 83, 72)" && (await css('[data-swipe="yes"]', "backgroundColor")) === "rgb(255, 255, 255)" && (await css('[data-swipe="yes"]', "color")) === "rgb(44, 44, 46)");
const btnShape = await page.evaluate(() => {
  const no = document.querySelector('[data-swipe="no"]').getBoundingClientRect();
  const yes = document.querySelector('[data-swipe="yes"]').getBoundingClientRect();
  const skip = document.querySelector('[data-swipe="skip"]').getBoundingClientRect();
  return { noRound: Math.abs(no.width - no.height) < 1, yesRound: Math.abs(yes.width - yes.height) < 1, skipSmaller: skip.width < no.width - 4, labels: [document.querySelector('[data-swipe="no"]').getAttribute("aria-label"), document.querySelector('[data-swipe="skip"]').getAttribute("aria-label"), document.querySelector('[data-swipe="yes"]').getAttribute("aria-label")] };
});
check("NO and YES are equal round buttons, Skip is smaller, with No/Skip/Yes labels", btnShape.noRound && btnShape.yesRound && btnShape.skipSmaller && btnShape.labels[0] === "No" && btnShape.labels[1] === "Skip" && btnShape.labels[2] === "Yes", JSON.stringify(btnShape));
const deskSides = await sidesLayout(page);
check("NO controls and colour sit left of YES on desktop", sidesOk(deskSides), JSON.stringify(deskSides));
await page.click("#info-open");
await page.waitForFunction(() => !document.getElementById("info").hidden);
const infoText = await page.$eval("#info-card", (e) => e.innerText);
check("info panel holds the devnet note, how it works, the resolver trust line, and the CoinGecko IP note", /devnet SOL/.test(infoText) && /no monetary value/.test(infoText) && /How it works/.test(infoText) && /You are trusting them to report the result honestly\./.test(infoText) && /CoinGecko/.test(infoText) && /IP address/.test(infoText));
await page.click("#info-close");
await page.waitForFunction(() => document.getElementById("info").hidden);
check("closing About Hunch returns focus to the info button", await page.evaluate(() => document.activeElement && document.activeElement.id === "info-open"));
await page.screenshot({ path: `${OUT}/01-desktop-card.png` });

// no wallet yet: swipe right should connect then open the sheet
await page.keyboard.press("ArrowRight");
await waitSheet(page, true);
check("swiping with no wallet connects it first, then opens the stake sheet", (await page.evaluate(() => window.__connects)) === 1);
check("sheet says YES with the question", /Stake on YES/.test(await page.$eval("#sheet-title", (e) => e.textContent)) && (await page.$eval("#sheet-question", (e) => e.textContent)) === "CRYPTO: " + plain[2]);
const sheetRes = await page.$eval("#sheet-resolver", (e) => e.textContent);
check("stake pop-up names the resolver, says they can have a stake, and says you are trusting them", /Resolver: /.test(sheetRes) && /the market creator/.test(sheetRes) && /can also have a stake/.test(sheetRes) && /You are trusting them to report the result honestly\./.test(sheetRes), sheetRes);
await page.keyboard.press("Escape");
await waitSheet(page, false);
await sleep(400);
check("Escape cancels and returns to the same card", (await topQ(page)) === plain[2] && (await page.$eval("#topcard", (e) => e.style.transform)) === "");

// drag states with the mouse
let b = await cardBox(page);
const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
await page.mouse.move(cx, cy); await page.mouse.down();
await page.mouse.move(cx + 40, cy + 4, { steps: 4 });
await page.mouse.move(cx + 120, cy + 8, { steps: 6 });
check("dragging right shows YES stamp, solid blue border class", (await stampOpacity(page, "yes")) > 0.8 && (await page.$eval("#topcard", (e) => e.classList.contains("drag-yes"))));
await page.screenshot({ path: `${OUT}/02-desktop-drag-yes.png` });
await page.mouse.move(cx - 120, cy + 8, { steps: 10 });
check("dragging left shows NO stamp, dashed orange border class", (await stampOpacity(page, "no")) > 0.8 && (await stampOpacity(page, "yes")) === 0 && (await page.$eval("#topcard", (e) => e.classList.contains("drag-no"))));
await page.screenshot({ path: `${OUT}/03-desktop-drag-no.png` });
await page.mouse.move(cx, cy - 130, { steps: 10 });
check("dragging up shows SKIP stamp, dotted border class", (await stampOpacity(page, "skip")) > 0.8 && (await page.$eval("#topcard", (e) => e.classList.contains("drag-skip"))));
await page.screenshot({ path: `${OUT}/04-desktop-drag-skip.png` });
await page.mouse.move(cx + 30, cy + 2, { steps: 5 }); // small drag, then let go: no commit
await page.mouse.up();
await sleep(400);
check("a short drag springs back (no sheet, same card)", !(await sheetOpen(page)) && (await topQ(page)) === plain[2]);

// mouse swipe right past the threshold opens the sheet
await page.mouse.move(cx, cy); await page.mouse.down();
await page.mouse.move(cx + 80, cy + 5, { steps: 5 }); await page.mouse.move(cx + 200, cy + 10, { steps: 8 }); await page.mouse.up();
await waitSheet(page, true);
check("mouse swipe right opens the YES stake sheet", /Stake on YES/.test(await page.$eval("#sheet-title", (e) => e.textContent)));
await sleep(300);
const bal = await page.$eval("#sheet-balance", (e) => e.innerText);
check("sheet shows the SOL balance (5) and the fee reserve", /5 SOL/.test(bal) && /0\.01/.test(bal), bal.replace(/\n/g, " "));
const chips = await page.$$eval("#sheet-chips .chip", (els) => els.map((e) => ({ t: e.textContent.trim(), d: e.disabled })));
check("chips 10, 50, 100 and Max are there and enabled", chips.length === 4 && chips.every((c) => !c.d) && chips[0].t === "0.01" && chips[3].t.startsWith("Max"), JSON.stringify(chips.map((c) => c.t)));
await page.click("#sheet-chips .chip:nth-child(1)");
check("clicking the 0.01 chip fills the amount", (await page.$eval("#sheet-custom", (e) => e.value)) === "0.01");
check("palette: Confirm button takes the YES colour on a YES stake", (await css("#sheet-confirm", "backgroundColor")) === "rgb(44, 44, 46)");
await page.screenshot({ path: `${OUT}/05-desktop-stake-sheet-yes.png` });
await page.click("#sheet-cancel");
await waitSheet(page, false); await sleep(400);
check("Cancel returns to the same card, nothing staked", (await topQ(page)) === plain[2] && (await onchain(marketQ3)).yes === 0n);

// keyboard: left = NO, validation, then confirm
await page.keyboard.press("ArrowLeft");
await waitSheet(page, true);
check("ArrowLeft opens the NO stake sheet", /Stake on NO/.test(await page.$eval("#sheet-title", (e) => e.textContent)));
await sleep(300);
await page.type("#sheet-custom", "abc");
check("bad amount shows an error and disables Confirm", (await page.$eval("#sheet-error", (e) => e.textContent)).length > 0 && (await page.$eval("#sheet-confirm", (e) => e.disabled)));
await page.$eval("#sheet-custom", (e) => (e.value = "")); await page.type("#sheet-custom", "50");
check("more than the balance is refused", /more than your balance/.test(await page.$eval("#sheet-error", (e) => e.textContent)) && (await page.$eval("#sheet-confirm", (e) => e.disabled)));
await page.$eval("#sheet-custom", (e) => (e.value = "")); await page.type("#sheet-custom", "0.25");
check("valid amount enables Confirm and shows a payout preview", !(await page.$eval("#sheet-confirm", (e) => e.disabled)) && /about/.test(await page.$eval("#sheet-preview", (e) => e.textContent)));
check("palette: Confirm button takes the NO colour on a NO stake", (await css("#sheet-confirm", "backgroundColor")) === "rgb(107, 83, 72)");
await page.screenshot({ path: `${OUT}/06-desktop-stake-sheet-no.png` });
await page.click("#sheet-confirm");
await page.waitForFunction(() => /Stake NO done/.test(document.getElementById("toasts").innerText), { timeout: 30000 });
const oc = await onchain(marketQ3);
check("Confirm signs and stakes 0.25 SOL on NO on-chain", oc.no === 250_000_000n && oc.yes === 0n, `no=${oc.no}`);
const vaultBal = await conn.getTokenAccountBalance(pda([Buffer.from("vault"), marketQ3.toBuffer()]));
check("the SOL sits in the market vault (wSOL)", vaultBal.value.amount === "250000000", vaultBal.value.amount);
await page.waitForFunction(() => /Your balance: 4\.7/.test(document.getElementById("balance")?.textContent || ""), { timeout: 15000 });
const hdr = await page.$eval("#balance", (e) => e.textContent);
check("header balance dropped by about the stake", /Your balance: 4\.7/.test(hdr), hdr);
await sleep(500);
check("staked card leaves the deck (2 left)", /2 open markets/.test(await page.$eval("#deck-area", (e) => e.innerText)) && (await topQ(page)) === plain[1]);

// skip: up arrow sends the card to the back
await page.keyboard.press("ArrowUp"); await sleep(700);
check("ArrowUp skips (next card on top)", (await topQ(page)) === plain[0], await topQ(page));
await page.keyboard.press("ArrowUp"); await sleep(700);
check("skipped cards cycle back round", (await topQ(page)) === plain[1], await topQ(page));
// buttons
await page.click('[data-swipe="yes"]'); await waitSheet(page, true);
check("YES button opens the YES sheet", /Stake on YES/.test(await page.$eval("#sheet-title", (e) => e.textContent)));
await page.click("#sheet-cancel"); await waitSheet(page, false); await sleep(400);
await page.click('[data-swipe="skip"]'); await sleep(700);
check("Skip button skips", (await topQ(page)) === plain[0]);
// tabs keep the old features
await page.click("#tab-markets");
const listHtml = await page.$eval("#list", (e) => e.innerText);
check("Markets tab still lists every market with stake buttons", /Stake YES/.test(listHtml) && /Stake NO/.test(listHtml) && listHtml.includes(plain[2]) && /Your stake: ✕ NO 0\.25/.test(listHtml));
await page.waitForSelector("#list .chart-block.lg svg path", { timeout: 10000 });
const listCharts = await page.evaluate(() => {
  const cards = [...document.querySelectorAll("#list .market")];
  return cards.map((card) => ({
    q: (card.querySelector("h3")?.innerText || "").replace(/\s+/g, " ").trim(),
    hasLg: !!card.querySelector(".chart-block.lg"),
    readout: card.querySelector(".chart-readout")?.textContent || "",
  }));
});
const withChart = listCharts.filter((x) => x.hasLg);
const without = listCharts.filter((x) => !x.hasLg);
check("Markets tab shows a larger 7-day chart only on coin markets", withChart.length >= 1 && withChart.every((x) => /Bitcoin|Solana|BTC|SOL|Ethereum|ETH/i.test(x.q) && /7 days/.test(x.readout)) && without.length >= 1 && without.every((x) => !/Bitcoin|Solana|\bBTC\b|\bSOL\b/i.test(x.q)), JSON.stringify(listCharts));
check("Markets tab names the resolver, says they can have a stake, and says you are trusting them", /Resolver: /.test(listHtml) && /the market creator/.test(listHtml) && /can also have a stake/.test(listHtml) && /You are trusting them to report the result honestly\./.test(listHtml));
// Fee reserve: an amount that fits the wallet but not the 0.01 SOL keep-back must be refused.
const mkStake = await page.$eval("button[data-act=stake]", (b) => b.dataset.m);
const lamports = BigInt(await conn.getBalance(user.publicKey));
const overReserve = Number(lamports - 5_000_000n) / 1e9; // leave only 0.005 SOL, less than the 0.01 reserve
const potBefore = await onchain(new PublicKey(mkStake));
await page.click(`#amt-${mkStake}`, { clickCount: 3 });
await page.type(`#amt-${mkStake}`, String(overReserve));
await page.click(`button[data-act="stake"][data-side="1"][data-m="${mkStake}"]`);
await page.waitForFunction(() => /Keep at least/.test(document.getElementById("toasts").innerText), { timeout: 10000 });
const potAfter = await onchain(new PublicKey(mkStake));
check("Markets tab refuses a stake that would break the 0.01 SOL fee reserve", potAfter.yes === potBefore.yes && potAfter.no === potBefore.no, `tried ${overReserve} SOL`);
await page.screenshot({ path: `${OUT}/07-desktop-markets-tab.png` });
await page.click("#tab-create");
check("Create tab shows the form when connected", !(await page.$eval("#create-form-wrap", (e) => e.hidden)));
const exOptions = await page.$$eval("#example option", (os) => os.filter((o) => o.value).map((o) => ({ v: o.value, t: o.textContent })));
check("Create tab lists the example topics, grouped by category", exOptions.length >= 6 && (await page.$$eval("#example optgroup", (g) => g.map((x) => x.label))).includes("US"), `${exOptions.length} examples`);
const usOpt = exOptions.find((o) => EXAMPLES[Number(o.v)].cat === "US");
await page.select("#example", usOpt.v);
check("picking an example fills question, category and times", (await page.$eval("#question", (e) => e.value)) === EXAMPLES[Number(usOpt.v)].q && (await page.$eval("#category", (e) => e.value)) === "US" && /Example for the demo/.test(await page.$eval("#example-note", (e) => e.textContent)));
await page.screenshot({ path: `${OUT}/13-desktop-create-example.png` });
await page.click('#create button[type="submit"]');
await page.waitForFunction(() => /Create market done/.test(document.getElementById("toasts").innerText), { timeout: 30000 });
const all = await prog.account.market.all();
check("creating from an example stores the tagged question on-chain", all.some((m) => m.account.question === tagged("US", EXAMPLES[Number(usOpt.v)].q)));
// Wait until the create form has been cleared, then type a too-long question.
await page.waitForFunction(() => document.getElementById("question").value === "", { timeout: 10000 });
// UTF-8 byte limit: 70 × "é" plus the [US] tag is 145 bytes and must be refused before it is sent.
await page.$eval("#question", (e) => { e.value = "é".repeat(70); e.dispatchEvent(new Event("input", { bubbles: true })); });
const qlen = await page.$eval("#qlen", (e) => e.textContent);
check("the question counter shows UTF-8 bytes (145/140) for 70 accented letters plus the tag", /145\/140 bytes/.test(qlen), qlen);
const nBefore = (await prog.account.market.all()).length;
await page.click('#create button[type="submit"]');
await page.waitForFunction(() => /bytes too long/.test(document.getElementById("toasts").innerText), { timeout: 10000 });
await sleep(500);
check("a question over the 140-byte limit is not sent to the program", (await prog.account.market.all()).length === nBefore);
await page.click("#tab-swipe");
await page.close();

// ================= MOBILE: touch =================
page = await newPage({ mobile: true });
await page.click("#connect"); await page.waitForFunction(() => /Your balance/.test(document.body.innerText));
await page.waitForSelector("#topcard");
const mobileSides = await sidesLayout(page);
check("NO controls and colour sit left of YES at 390x844", sidesOk(mobileSides), JSON.stringify(mobileSides));
const cdp = await page.createCDPSession();
const touch = async (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
async function touchDrag(dx, dy, hold = false) {
  const bx = await cardBox(page); const x0 = bx.x + bx.w / 2, y0 = bx.y + bx.h / 2;
  await touch("touchStart", x0, y0);
  for (let i = 1; i <= 10; i++) { await touch("touchMove", x0 + (dx * i) / 10, y0 + (dy * i) / 10); await sleep(15); }
  if (hold) return { x0, y0 };
  await touch("touchEnd");
}
await page.screenshot({ path: `${OUT}/08-mobile-card.png` });
const q0 = await topQ(page);
await touchDrag(110, 6, true);
check("touch drag right shows YES stamp (no page scroll stealing it)", (await stampOpacity(page, "yes")) > 0.8);
const yesStampVis = await stampOnScreen(page, "yes");
check("YES stamp stays on a 390px screen while dragging right", yesStampVis.ok, JSON.stringify(yesStampVis));
await page.screenshot({ path: `${OUT}/09-mobile-drag-yes.png` });
await touch("touchEnd"); await waitSheet(page, true);
check("touch swipe right opens the YES stake sheet", /Stake on YES/.test(await page.$eval("#sheet-title", (e) => e.textContent)));
await page.waitForSelector("#sheet-chips .chip", { timeout: 10000 });
await sleep(300);
await page.tap("#sheet-chips .chip:nth-child(2)");
check("tapping the 0.05 chip fills 0.05", (await page.$eval("#sheet-custom", (e) => e.value)) === "0.05");
await page.screenshot({ path: `${OUT}/10-mobile-stake-sheet.png` });
await page.tap("#sheet-cancel"); await waitSheet(page, false); await sleep(400);
check("touch Cancel returns to the same card", (await topQ(page)) === q0);
await touchDrag(-110, 6, true);
check("touch drag left shows NO stamp", (await stampOpacity(page, "no")) > 0.8);
const noStampVis = await stampOnScreen(page, "no");
check("NO stamp stays on a 390px screen while dragging left", noStampVis.ok, JSON.stringify(noStampVis));
await page.screenshot({ path: `${OUT}/11-mobile-drag-no.png` });
await touch("touchEnd"); await waitSheet(page, true);
check("touch swipe left opens the NO sheet", /Stake on NO/.test(await page.$eval("#sheet-title", (e) => e.textContent)));
await page.tap("#sheet-cancel"); await waitSheet(page, false); await sleep(400);
await touchDrag(4, -120, true);
check("touch drag up shows SKIP stamp", (await stampOpacity(page, "skip")) > 0.8);
await page.screenshot({ path: `${OUT}/12-mobile-drag-skip.png` });
await touch("touchEnd"); await sleep(700);
check("touch swipe up skips to the next card", (await topQ(page)) !== q0, await topQ(page));
await page.close();

// ================= MOBILE: a 140-byte question must not clip the close time or the trust line =================
const longCat = "World";
const longNeed = QUESTION_LIMIT - utf8Bytes(tagged(longCat, ""));
const longSeed = "Will a 140-byte question keep the close time and the pot fully visible on a narrow phone, with no clipped text at all here now?";
const longText = longSeed.length >= longNeed ? longSeed.slice(0, longNeed) : longSeed + " " + "x".repeat(longNeed - longSeed.length - 1);
const longTagged = tagged(longCat, longText);
check("long test question is exactly 140 bytes including the tag", utf8Bytes(longTagged) === QUESTION_LIMIT, String(utf8Bytes(longTagged)));
const longId = (Date.now() % 1000000000) + 80;
const longClose = Math.floor(Date.now() / 1000) + 7200;
await prog.methods.createMarket(new anchor.BN(longId), longTagged, new anchor.BN(longClose), new anchor.BN(longClose + 86400), creator.publicKey)
  .accountsPartial({ creator: creator.publicKey, market: mk(longId), mint, vault: pda([Buffer.from("vault"), mk(longId).toBuffer()]) }).rpc();
page = await newPage({ mobile: true });
await page.click("#connect"); await page.waitForFunction(() => /Your balance/.test(document.body.innerText));
await waitTop(page, longText);
const fit = await page.evaluate(() => {
  const card = document.querySelector("#topcard");
  const cr = card.getBoundingClientRect();
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return {
      ok: r.height > 1 && r.top >= cr.top - 0.5 && r.bottom <= cr.bottom + 0.5 && r.left >= cr.left - 0.5 && r.right <= cr.right + 0.5,
      top: r.top, bottom: r.bottom, cardTop: cr.top, cardBottom: cr.bottom,
    };
  };
  const closes = [...card.querySelectorAll("p")].find((p) => /Closes in/.test(p.textContent));
  const pot = card.querySelector(".pot");
  return {
    closes: closes ? { ...box(closes), text: closes.textContent } : { ok: false, text: "" },
    pot: pot ? { ...box(pot), text: pot.textContent } : { ok: false, text: "" },
  };
});
check("on a 390x844 phone, Closes in is fully inside the card even with a 140-byte question", fit.closes.ok, JSON.stringify(fit.closes));
check("on a 390x844 phone, the pot is fully inside the card even with a 140-byte question",
  fit.pot.ok && /Pot:/.test(fit.pot.text), JSON.stringify(fit.pot));
await page.screenshot({ path: `${OUT}/20-mobile-long-question.png` });
await page.close();

console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed; page errors: ${pageErrors.length}`);
await browser.close(); srv.kill(); fs.rmSync(SITE, { recursive: true, force: true });
process.exit(results.every(Boolean) && pageErrors.length === 0 ? 0 : 1);
