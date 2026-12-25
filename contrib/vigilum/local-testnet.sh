#!/usr/bin/env bash
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
#
# Run a private Vigilum testnet of three nodes on this computer.
# Everything listens on 127.0.0.1 only. Data is kept in $VIGILUM_LOCAL_DIR.
export LC_ALL=C
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BIN="${VIGILUM_BIN:-$ROOT/build/bin}"
DIR="${VIGILUM_LOCAL_DIR:-$HOME/.vigilum-local}"
P2P=15460
RPC=15470

# Every node has a wallet "test". The first can have another one, for the treasury of a swap site.
cli() { local n=$1; shift; "$BIN/vigilum-cli" -testnet4 -datadir="$DIR/node$n" -rpcport=$((RPC + n)) -rpcwallet=test "$@"; }

case "${1:-}" in
  start)
    for n in 0 1 2; do
      mkdir -p "$DIR/node$n"
      peers=()
      for m in 0 1 2; do if [ "$m" != "$n" ]; then peers+=("-addnode=127.0.0.1:$((P2P + m))"); fi; done
      "$BIN/vigilumd" -testnet4 -daemonwait -datadir="$DIR/node$n" -bind=127.0.0.1:$((P2P + n)) \
        -rpcport=$((RPC + n)) -dnsseed=0 -fixedseeds=0 -listenonion=0 -natpmp=0 -fallbackfee=0.0001 "${peers[@]}" >/dev/null
      if ! cli "$n" loadwallet test >/dev/null 2>&1 && ! cli "$n" getwalletinfo >/dev/null 2>&1; then
        cli "$n" createwallet test >/dev/null
      fi
    done
    echo "Three nodes are running. Next: $0 mine 721"
    ;;
  mine)
    cli 0 generatetoaddress "${2:-1}" "$(cli 0 getnewaddress)" 50000000 >/dev/null
    sleep 1
    "$0" status
    ;;
  send)
    cli 0 sendtoaddress "$(cli 1 getnewaddress)" "${2:-1}"
    ;;
  status)
    for n in 0 1 2; do
      echo "node$n: block $(cli "$n" getblockcount), peers $(cli "$n" getconnectioncount), balance $(cli "$n" getbalance) VGLM, tip $(cli "$n" getbestblockhash | cut -c1-16)..."
    done
    ;;
  cli) shift; cli "$@" ;;
  stop) for n in 0 1 2; do cli "$n" stop || true; done ;;
  *) echo "Usage: $0 start | mine [blocks] | send [amount] | status | cli <node> <command> | stop"; exit 1 ;;
esac
