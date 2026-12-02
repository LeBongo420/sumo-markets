# SUMO Markets

**Simple YES/NO prediction markets on Solana, staked in test $SUMO.**
Anyone can ask a question, people back ▲ YES or ▼ NO, a named resolver posts the result, and the
winners split the whole pot in proportion to what they staked. If nobody posts a result in time,
everyone gets their stake back automatically.

> **Devnet only. Test $SUMO has no monetary value.** It can't be bought, sold or swapped, and no
> real money is used anywhere in this project. Set your wallet to **Devnet** to try it.

Built for the Solana Foundation **Perps & Prediction Markets** hackathon (December 2026).

**Live page (devnet):** https://lebongo420.github.io/sumo-markets/ ·
**Code:** https://github.com/LeBongo420/sumo-markets

## What was built during the hackathon

Everything in this repository was written during the hackathon, starting 2 December 2026:

- the `sumo_markets` Anchor program (`programs/sumo_markets`): create a market, stake, resolve, claim,
  plus the refund path for markets nobody resolves;
- its tests (`tests/`, and Rust unit tests for the payout maths);
- the web app (`web/`): wallet connect, market list, create, stake, resolve and claim.

What existed **before** the hackathon and is only *used* here: the $SUMO token itself, a
proof-of-work mineable devnet SPL token from the separate
[sumofrog](https://github.com/LeBongo420/sumofrog) project (mint
`7VNZhAWFCKjrZVKcbU2sXxT5mNAbzYh8qmtD7HfePabR`). This project doesn't change that program or token
in any way; it just accepts it as the staking currency.

## How it works

1. **Create.** A creator writes a question (up to 140 characters), a close time and a resolver
   (themselves by default, or any other wallet), and how long the resolver has to post a result
   (1 minute to 30 days after close).
2. **Stake.** Until the close time, anyone can stake test $SUMO on YES, NO or both. Tokens go into a
   vault owned by the program, not by a person.
3. **Resolve.** After close and before the resolve-by deadline, only the resolver can post
   YES, NO or Void.
4. **Claim.** Winners claim `their winning stake × whole pot ÷ winning side's total`, rounded down so
   the vault can never be short. Void markets, a "win" for a side nobody backed, and markets not
   resolved by the deadline all refund every stake exactly.

There are no fees.

## How Solana is used

- **Anchor program** (`programs/sumo_markets/src/lib.rs`) with four instructions:
  `create_market`, `stake`, `resolve`, `claim`.
- **PDAs** hold all state: `Market` (`["market", creator, market_id]`), its token **vault**
  (`["vault", market]`, an SPL token account whose authority is the market PDA) and one
  `Position` per wallet per market (`["position", market, wallet]`).
- **SPL Token CPIs** move test $SUMO in on `stake` and out on `claim` (the market PDA signs for the
  vault).
- The **Clock sysvar** enforces close time, resolve window and the refund deadline on-chain.
- The web app lists markets with `getProgramAccounts` filtered by the $SUMO mint, and wallets
  (Phantom or Solflare) sign each transaction.

| | |
|---|---|
| Program ID | `3AEpQ2RBt1B9ZvvaLZWh28Lq1a9izfq5yjDJH7wypQUa` |
| Stake token | test $SUMO, `7VNZhAWFCKjrZVKcbU2sXxT5mNAbzYh8qmtD7HfePabR` (9 decimals) |
| Network | Solana devnet (`https://api.devnet.solana.com`) |

## Try it (devnet)

1. Install [Phantom](https://phantom.com) or [Solflare](https://solflare.com) and switch it to
   **Devnet** (Phantom: Settings → Developer settings → Testnet mode → Solana Devnet).
2. Get free devnet SOL for fees at [faucet.solana.com](https://faucet.solana.com).
3. Get some test $SUMO by mining it with the free $SUMO miner (see the sumofrog project).
4. Open the web app, connect your wallet, and create or back a market.

## Run it yourself

Needs Rust, the Solana CLI (Agave 2.x or newer), Anchor 0.32 and Node 20+.

```bash
npm install
./scripts/build.sh          # builds the program (SBPF v0) and the IDL, copies the IDL to web/
npm test                    # 11 integration tests on an in-process LiteSVM (no validator needed)
cargo test --manifest-path programs/sumo_markets/Cargo.toml   # payout maths unit tests
npm run build:web           # bundles web/src/app.js into web/app.js
```

The live page is the `web/` folder, served by GitHub Pages through
`.github/workflows/pages.yml` (`web/app.js` is committed, so there's no build step on GitHub).

Run the web app locally (wallet extensions don't work on `file://` pages):

```bash
cd web && python3 -m http.server 8000 --bind 127.0.0.1
# then open http://127.0.0.1:8000
```

`web/config.js` holds the public settings (RPC URL, program ID, token mint). Nothing secret.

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
  vault/mint must be the market's own.

## Limits (it's a hackathon demo)

- The resolver is trusted to post the right result. A real product would add an oracle or a
  dispute window; the refund-on-timeout path already protects stakers from a resolver who
  disappears.
- Pari-mutuel pools only (no order book, no early exit).
- Devnet and test $SUMO only. Nothing here should be used with real money.

## Licence

ISC
