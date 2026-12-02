#!/usr/bin/env bash
# Build the program and its IDL.
# The .so is built for SBPF v0 (the most widely supported program format on devnet and in LiteSVM).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p target/deploy
# anchor build only writes a program keypair if one is missing; keep ours (gitignored).
if [ -f .keys/program-keypair.json ] && [ ! -f target/deploy/sumo_markets-keypair.json ]; then
  (umask 077; cp .keys/program-keypair.json target/deploy/sumo_markets-keypair.json)
fi
anchor build 2>&1 | tail -2
cargo build-sbf --arch v0 --manifest-path programs/sumo_markets/Cargo.toml --sbf-out-dir target/deploy 2>&1 | tail -2
cp target/idl/sumo_markets.json web/idl.json
echo "built: target/deploy/sumo_markets.so ($(stat -c %s target/deploy/sumo_markets.so) bytes)"
