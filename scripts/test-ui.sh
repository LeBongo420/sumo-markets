#!/usr/bin/env bash
# Browser test of the swipe deck on a throwaway LOCAL validator (never devnet). Needs Google Chrome.
# The validator uses its own ports (RPC 18899) and ledger in a temp folder, and is stopped afterwards.
# Note: this validator version can't keep its RPC/faucet ports on 127.0.0.1 only, so while it runs they
# listen on all interfaces. It's a throwaway chain with nothing of value, deleted afterwards.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f target/deploy/sumo_markets.so ] || ./scripts/build.sh
if curl -s -m 2 http://127.0.0.1:18899 >/dev/null 2>&1; then echo "Something already listens on port 18899; not touching it."; exit 1; fi
LEDGER=$(mktemp -d /tmp/sumo-markets-ledger-XXXXXX)
VPID=""
cleanup() { [ -n "$VPID" ] && kill "$VPID" 2>/dev/null && wait "$VPID" 2>/dev/null || true; rm -rf "$LEDGER"; }
trap cleanup EXIT
solana-test-validator --ledger "$LEDGER" --bind-address 127.0.0.1 --rpc-port 18899 --faucet-port 19901 \
  --gossip-port 18100 --dynamic-port-range 18110-18160 --quiet --reset \
  --bpf-program "$(grep -o 'declare_id!("[^"]*")' programs/sumo_markets/src/lib.rs | cut -d'"' -f2)" target/deploy/sumo_markets.so \
  >"$LEDGER/log" 2>&1 &
VPID=$!
for i in $(seq 1 40); do
  sleep 1
  curl -s -m 2 -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' http://127.0.0.1:18899 | grep -q ok && break
done
node tests/ui/swipe-test.mjs
