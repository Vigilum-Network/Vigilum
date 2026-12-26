#!/usr/bin/env bash
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
#
# Run the private testnet, the website and the miner together, until Ctrl+C,
# until the window is closed, or until "testnet.sh stop".
# "testnet.sh give" asks for an address and sends test coins to it.
# "testnet.sh miner" asks for the address that gets the rewards, for example of your extension.
# Settings: VIGILUM_LOCAL_DIR, VIGILUM_THREADS (0: no miner), VIGILUM_OPEN (command that opens the website).
export LC_ALL=C
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN="${VIGILUM_BIN:-$HERE/../../build/bin}"
export VIGILUM_LOCAL_DIR="${VIGILUM_LOCAL_DIR:-$HOME/.vigilum-local}"
DIR="$VIGILUM_LOCAL_DIR"
SITE=http://localhost:8054
mkdir -p "$DIR"

running() { ! flock -n "$DIR/lock" true; }
# shellcheck disable=SC2086
open_site() { if [ -n "${VIGILUM_OPEN:-}" ]; then $VIGILUM_OPEN "$SITE" >/dev/null 2>&1 9>&- || true; fi; }
nodes() { pgrep -f "vigilumd .*-datadir=$DIR/node" >/dev/null; }

case "${1:-run}" in
  run) ;;
  stop)
    if ! running; then echo "Vigilum draait niet."; exit 0; fi
    echo "Vigilum stopt..."
    kill -TERM "$(cat "$DIR/pid")"
    for _ in $(seq 120); do if ! running; then echo "Alles is gestopt. Je munten zijn bewaard."; exit 0; fi; sleep 0.5; done
    echo "Stoppen duurt te lang. Kijk in $DIR/testnet.log"; exit 1 ;;
  give)
    if ! running; then echo "Vigilum draait niet. Start het eerst."; exit 1; fi
    read -r -p "Naar welk adres (tvglm1...)? " address
    address="$(echo "$address" | tr -d '[:space:]')"
    if ! [[ "$address" =~ ^tvglm1[0-9a-z]{59}$ ]]; then echo "Dit is geen Vigilum-testnetadres."; exit 1; fi
    if txid="$("$HERE/local-testnet.sh" cli 0 sendtoaddress "$address" 25 2>&1)"; then
      echo "25 testmunten verstuurd. Ze staan na ongeveer 20 seconden in een blok."; echo "$SITE/explorer#/tx/$txid"; exit 0
    fi
    echo "Dat lukte niet: $txid"; exit 1 ;;
  miner)
    read -r -p "Naar welk adres gaan de beloningen (tvglm1...)? Leeg: de wallet van de node. " address
    address="$(echo "$address" | tr -d '[:space:]')"
    if [ -n "$address" ] && ! [[ "$address" =~ ^tvglm1[0-9a-z]{59}$ ]]; then echo "Dit is geen Vigilum-testnetadres."; exit 1; fi
    echo "$address" > "$DIR/miner-address"
    echo "Bewaard. Het geldt vanaf de volgende keer dat je Vigilum start."; exit 0 ;;
  *) echo "Usage: $0 [run | stop | give | miner]"; exit 1 ;;
esac

exec 9>"$DIR/lock"
if ! flock -n 9; then echo "Vigilum draait al: $SITE"; open_site; exit 0; fi
echo $$ > "$DIR/pid"

web='' miner=''
finish() {
  trap '' INT TERM HUP
  echo "Vigilum stopt. Even geduld..." 2>/dev/null
  exec >>"$DIR/testnet.log" 2>&1 # the window can be gone
  for pid in $miner $web; do kill -TERM "$pid" 2>/dev/null; done
  "$HERE/local-testnet.sh" stop
  for _ in $(seq 120); do nodes || break; sleep 0.5; done
  date -u +"%FT%TZ stopped"
  exit "${1:-0}"
}
trap finish INT TERM HUP

echo "Vigilum testnet. Niet geauditeerd. Testmunten hebben geen waarde."
echo "De nodes starten..."
if ! "$HERE/local-testnet.sh" start 9>&- >"$DIR/testnet.log" 2>&1; then
  echo "De nodes starten niet. Laatste melding:"; tail -n 5 "$DIR/testnet.log"
  finish 1
fi
# The swap site asks a fee. It goes to a wallet of its own, on the first node. The site only knows the address.
treasury="$("$HERE/treasury.py" address 9>&- 2>>"$DIR/testnet.log")"
if [ -z "$treasury" ]; then echo "Het adres van de treasury ontbreekt. Laatste melding:"; tail -n 5 "$DIR/testnet.log"; finish 1; fi
# Where the rewards go, and all addresses that got them before, so that the site can show what this computer earned.
miner_address="$(cat "$DIR/miner-address" 2>/dev/null)"
if [ -z "$miner_address" ]; then
  miner_address="$("$HERE/local-testnet.sh" cli 0 getnewaddress 9>&-)"
  echo "$miner_address" > "$DIR/miner-address"
fi
{ cat "$DIR/miner-addresses" 2>/dev/null; echo "$miner_address"; "$HERE/local-testnet.sh" cli 0 listreceivedbyaddress 0 false false "" true 9>&- | grep -oE 'tvglm1[0-9a-z]{59}'; } | sort -u > "$DIR/miner-addresses.new"
mv "$DIR/miner-addresses.new" "$DIR/miner-addresses"
python3 "$HERE/web/server.py" --swap-port 8055 --miner-addresses "$DIR/miner-addresses" --miner-names "$DIR/miner-names" --swap-address "$treasury" --treasury-notes "$DIR/treasury-notes.json" --questions "$DIR/questions.json" --downloads "$DIR/downloads" --rpc-port 15470 --cookie "$DIR/node0/testnet4/.cookie" --database "$DIR/explorer.sqlite" 9>&- >>"$DIR/testnet.log" 2>&1 &
web=$!
for _ in $(seq 60); do if (exec 3<>/dev/tcp/127.0.0.1/8054) 2>/dev/null; then break; fi; sleep 0.5; done
if ! kill -0 "$web" 2>/dev/null; then echo "De website start niet. Laatste melding:"; tail -n 5 "$DIR/testnet.log"; finish 1; fi
echo
echo "  Website en explorer:  $SITE"
echo "  Ruilsite:             http://localhost:8055"
echo "  Stoppen:              sluit dit venster, of druk op Ctrl+C"
echo
open_site
if [ "${VIGILUM_THREADS:-2}" != 0 ]; then
  "$BIN/vigilum-miner" -testnet4 -datadir="$DIR/node0" -rpcport=15470 -threads="${VIGILUM_THREADS:-2}" -address="$miner_address" 9>&- &
  miner=$!
fi
wait "$web"
echo "De website is onverwacht gestopt. Zie $DIR/testnet.log"
finish 1
