#!/usr/bin/env bash
# Deploy (or upgrade) SUMO Markets on Solana DEVNET with a throwaway key. Never mainnet.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && { set -a; . ./.env; set +a; }
RPC="${SUMO_MARKETS_RPC:-https://api.devnet.solana.com}"
DEPLOYER="${DEPLOYER_KEYPAIR:-.keys/devnet-deployer.json}"
PROGRAM="${PROGRAM_KEYPAIR:-.keys/program-keypair.json}"
case "$RPC" in
  *devnet*) ;;
  *) echo "Refusing: $RPC is not a devnet URL. This project is devnet only."; exit 1 ;;
esac
case "$RPC" in *mainnet*) echo "Refusing: mainnet URL."; exit 1 ;; esac
[ -f "$DEPLOYER" ] || { echo "Missing $DEPLOYER (see .env.example)"; exit 1; }
[ -f "$PROGRAM" ] || { echo "Missing $PROGRAM"; exit 1; }
SO=target/deploy/sumo_markets.so
[ -f "$SO" ] || ./scripts/build.sh
GENESIS=$(solana genesis-hash -u "$RPC")
# Devnet's genesis hash. Stops a mislabelled RPC URL pointing the deploy anywhere else.
[ "$GENESIS" = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" ] || { echo "Refusing: not devnet (genesis $GENESIS)"; exit 1; }
echo "Deployer balance: $(solana balance -k "$DEPLOYER" -u "$RPC")"
SIZE=$(stat -c %s "$SO")
solana program deploy "$SO" --program-id "$PROGRAM" --keypair "$DEPLOYER" -u "$RPC" --max-len $((SIZE + 20000))
echo "Program ID: $(solana address -k "$PROGRAM")"
