# Hunch

**Swipe-to-bet YES/NO prediction markets on Solana, staked in devnet SOL.**
Swipe through open questions like a card deck: right or ✓ for Yes, left or ✕ for No, up to skip. After a
swipe you choose how much SOL to stake. A named resolver posts the result, and winners split the whole
pot in proportion to what they staked. If nobody posts a result in time, everyone gets their stake back
automatically.

> **Devnet only. Devnet SOL has no monetary value.** It's free test money from a faucet. No real money
> is used anywhere in this project. Set your wallet to **Devnet** to try it.

If a market names a coin such as Bitcoin or Solana, the page can show a 7-day price
chart loaded from CoinGecko. That request is made from your browser, so CoinGecko can
see your IP address.

Built for the Solana Foundation **Perps & Prediction Markets** hackathon (December 2026).

**Live page (devnet):** https://lebongo420.github.io/sumo-markets/ ·
**Code:** https://github.com/LeBongo420/sumo-markets

## What was built during the hackathon

Everything in this repository was written during the hackathon, starting 2 December 2026:

- the `sumo_markets` Anchor program (`programs/sumo_markets`): create a market, stake, resolve, claim,
  plus the refund path for markets nobody resolves;
- its tests (`tests/`, and Rust unit tests for the payout maths), plus a browser test of the swipe
  deck (`tests/ui/`);
- the web app (`web/`), called **Hunch**: a swipe deck with Tinder-style Yes/No buttons, a stake pop-up, a market list, create (with example topics),
  resolve and claim. Colours (Graphite, the default): background `#F5F5F7`, card `#FFFFFF`, text `#1D1D1F`, YES `#2C2C2E`,
  NO `#6B5348`, skip `#6E6E73`.

The same author also made the free-to-mine **$SUMO** test token ([sumofrog](https://github.com/LeBongo420/sumofrog)),
which existed before the hackathon. It isn't used for staking here: the program takes any SPL token,
and the live app stakes devnet SOL. This project doesn't touch the sumofrog program or token.

## How it works

1. **Create.** A creator writes a question (up to 140 characters), a close time and a resolver
   (themselves by default, or any other wallet), and how long the resolver has to post a result
   (1 minute to 30 days after close).
2. **Topics.** The Create tab has a list of **example questions** for the demo (world events, the US
   economy and politics, and crypto and stocks in the headlines). Pick one and it prefills the question,
   a category, the close time and a suggested source for the resolver. They're curated examples, not a
   live news feed, and their dates and price levels are illustrative, so check them before creating.
   The category is stored as a tag at the front of the question (for example `[US] Will ...`) and the
   deck shows it as a word chip: World, US, Crypto, Markets or Other.
3. **Swipe and stake.** The Swipe tab shows one open market at a time: question, close time, YES/NO split
   and pot. Drag the card (mouse or touch), press the buttons, or use the arrow keys:
   **right or ✓ = Yes, left or ✕ = No, up or ↑ = skip** (skipped markets come back at the end of the deck).
   After a left or right swipe a pop-up asks how much to stake, with quick amounts (0.01, 0.05, 0.1,
   Max), a custom amount, your balance, **Confirm** (your wallet signs on devnet) and **Cancel** (back
   to the same card). The card shows a large tick or cross stamp on the matching side while you drag, and each one
   has its own border style, so it doesn't depend on colour alone.
4. **Resolve.** After close and before the resolve-by deadline, only the resolver can post
   YES, NO or Void (Markets tab).
5. **Claim.** Winners claim `their winning stake × whole pot ÷ winning side's total`, rounded down so
   the vault can never be short. Void markets, a "win" for a side nobody backed, and markets not
   resolved by the deadline all refund every stake exactly. Claiming pays out as plain SOL. A claim uses a fresh throwaway wSOL account, so any wrapped SOL you already hold is left alone.

There are no fees. The Markets tab keeps the full list with stake, resolve and claim buttons, and the
Create tab makes new markets.

## How Solana is used

- **Anchor program** (`programs/sumo_markets/src/lib.rs`) with four instructions:
  `create_market`, `stake`, `resolve`, `claim`.
- **PDAs** hold all state: `Market` (`["market", creator, market_id]`), its token **vault**
  (`["vault", market]`, an SPL token account whose authority is the market PDA) and one
  `Position` per wallet per market (`["position", market, wallet]`).
- **Native SOL via wrapped SOL.** Stakes are SOL: the page wraps exactly the stake into wSOL (the SPL
  native mint) inside the same transaction (create the wSOL account, transfer lamports, sync), and the
  claim transaction closes the wSOL account again so winnings land back as plain SOL. The program
  itself is mint-agnostic, so SOL needed no special code.
- **SPL Token CPIs** move the stake in on `stake` and out on `claim` (the market PDA signs for the vault).
- The **Clock sysvar** enforces close time, resolve window and the refund deadline on-chain.
- The web app lists markets with `getProgramAccounts` filtered by the wSOL mint, and wallets
  (Phantom or Solflare) sign every transaction.

| | |
|---|---|
| Program ID | `3AEpQ2RBt1B9ZvvaLZWh28Lq1a9izfq5yjDJH7wypQUa` |
| Stake token | devnet SOL, wrapped as wSOL (`So11111111111111111111111111111111111111112`) |
| Network | Solana devnet (`https://api.devnet.solana.com`) |

## Try it (devnet)

1. Install [Phantom](https://phantom.com) or [Solflare](https://solflare.com) and switch it to
   **Devnet** (Phantom: Settings → Developer settings → Testnet mode → Solana Devnet).
2. Get free devnet SOL at [faucet.solana.com](https://faucet.solana.com).
3. Open the [live page](https://lebongo420.github.io/sumo-markets/), connect your wallet, swipe, and
   stake. (No markets yet? Make one in the Create tab.)

## Run it yourself

Needs Rust, the Solana CLI (Agave 2.x or newer), Anchor 0.32 and Node 20+.

```bash
npm install
./scripts/build.sh          # builds the program (SBPF v0) and the IDL, copies the IDL to web/
npm test                    # 15 tests on an in-process LiteSVM (no validator needed), including helpers
cargo test --manifest-path programs/sumo_markets/Cargo.toml   # payout maths unit tests
npm run build:web           # bundles web/src/app.js into web/app.js
npm run test:ui             # swipe-deck test in headless Chrome on a throwaway local validator
```

Run the web app locally (wallet extensions don't work on `file://` pages):

```bash
cd web && python3 -m http.server 8000 --bind 127.0.0.1
# then open http://127.0.0.1:8000
```

The live page is the `web/` folder, served by GitHub Pages through
`.github/workflows/pages.yml` (`web/app.js` is committed, so there's no build step on GitHub).
`web/config.js` holds the public settings (RPC URL, program ID, stake mint). Nothing secret.

### Deploy your own copy to devnet

```bash
cp .env.example .env      # optional; defaults are devnet
solana-keygen new --no-bip39-passphrase -o .keys/program-keypair.json   # your own program ID
solana-keygen new --no-bip39-passphrase -o .keys/devnet-deployer.json   # throwaway deploy key
# fund the deployer with about 2 devnet SOL (faucet.solana.com), then:
./scripts/deploy-devnet.sh
```

If you use your own program ID, update `declare_id!` in `lib.rs`, `Anchor.toml` and
`web/config.js`, then rebuild. The deploy script refuses anything that isn't devnet.

## Tests

`tests/sumo_markets.ts` runs the real compiled program in LiteSVM and covers:

- creating a market and rejecting bad settings (empty or too-long question, close in the past or
  too far away, bad resolve window, empty resolver);
- the full flow: three wallets stake, staking closes, only the resolver can resolve, winners get
  exact pro-rata payouts (375 and 125 of a 500 pot), losers and double claims are refused, the
  vault ends empty;
- rounding down leaves dust in the vault rather than overpaying;
- refunds when the resolver misses the deadline (and a late resolve is refused);
- voided markets, and a "win" for a side nobody backed, refund everyone;
- a separate resolver; bad stakes (zero, bad side, more than you hold);
- nobody can claim someone else's position or pay out to someone else's token account, and the
  vault/mint must be the market's own;
- **real SOL**: wrap, stake, resolve, claim and unwrap, ending with the winner holding plain SOL;
- claiming into a throwaway wSOL account so any wrapped SOL the user already held is left in place;
- the 140-byte question limit is counted in UTF-8 bytes, and the 0.01 SOL fee reserve is applied in both the swipe pop-up and the Markets tab.

`tests/ui/swipe-test.mjs` drives the real page in headless Chrome against a local chain (53 checks):
mouse drag, touch drag, arrow keys and buttons; the YES, NO and SKIP stamps while dragging; the stake
pop-up (balance, chips, custom amount, validation, Confirm signing a real stake, Cancel returning to the
same card); skipped cards coming back round; the palette, the category chips, creating a market from an example question, and the list, create, resolve and claim tabs.

## Limits (it's a hackathon demo)

- The resolver is trusted to post the right result. A real product would add an oracle or a
  dispute window; the refund-on-timeout path already protects stakers from a resolver who
  disappears.
- Pari-mutuel pools only (no order book, no early exit).
- Devnet and devnet SOL only. Nothing here should be used with real money.

## Licence

ISC
