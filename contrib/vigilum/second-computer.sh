#!/usr/bin/env bash
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
#
# Mine on a second computer: run a node that connects to the first computer only, and the miner.
# Without a connection the miner waits. Otherwise this computer would make a chain of its own.
# VIGILUM_PUBLIC=1: take part in the public testnet instead. The node finds others by itself, and opens no port at home.
# Settings: VIGILUM_SECOND_DIR, VIGILUM_THREADS, VIGILUM_LIGHT=1 (256 MB), VIGILUM_SECOND_RPC.
export LC_ALL=C
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR="${VIGILUM_SECOND_DIR:-$HOME/.vigilum-second}"
RPC="${VIGILUM_SECOND_RPC:-15490}"
BIN="$DIR/bin"
mkdir -p "$DIR/node" "$BIN"
exec 9>"$DIR/lock"
if ! flock -n 9; then echo "Vigilum draait al op deze computer."; exit 1; fi

public="${VIGILUM_PUBLIC:-}"
echo "Vigilum testnet${public:+, meedoen via internet}. Niet geauditeerd. Testmunten hebben geen waarde."
if ! command -v sha256sum >/dev/null || ! (cd "$HERE" && sha256sum --quiet -c programma.sha256); then echo "Het pakket is beschadigd of niet volledig. Kopieer de map opnieuw."; exit 1; fi
if ! cmp -s "$HERE/programma.sha256" "$BIN/programma.sha256"; then
  echo "Programma's klaarzetten..."
  if ! tar -xzf "$HERE/programma.tar.gz" -C "$BIN"; then echo "Uitpakken lukte niet."; exit 1; fi
  if ldd "$BIN/vigilumd" "$BIN/vigilum-miner" | grep -E "not found"; then
    echo "Er ontbreekt een bibliotheek. Voer dit uit in Ubuntu 24.04, en daarna opnieuw dit programma:"; echo "  sudo apt install libsqlite3-0"; exit 1
  fi
  if ! "$BIN/vigilumd" -version >/dev/null 2>&1; then echo "De programma's werken niet op deze computer. Nodig: x86_64 met Ubuntu 24.04, Debian 13 of nieuwer."; exit 1; fi
  cp "$HERE/programma.sha256" "$BIN/programma.sha256"
fi

ask() { # file, question, pattern, what is wrong
  local answer; answer="$(cat "$DIR/$1" 2>/dev/null)"
  while true; do
    local line=''
    if ! read -r -p "$2${answer:+ [$answer]}: " line; then echo; exit 1; fi
    line="$(echo "$line" | tr -d '[:space:]')"; line="${line:-$answer}"
    if [[ "$line" =~ $3 ]]; then echo "$line" > "$DIR/$1"; return; fi
    echo "$4"
  done
}
if [ "$public" != 1 ]; then ask first "Adres van de eerste pc, bijvoorbeeld 192.168.0.10" '^[0-9]{1,3}(\.[0-9]{1,3}){3}(:[0-9]{1,5})?$' "Dit is geen netwerkadres. Het bestaat uit vier getallen met punten."; fi
ask reward "Naar welk adres gaan de beloningen (tvglm1...)" '^tvglm1[0-9a-z]{59}$' "Dit is geen Vigilum-testnetadres. Kopieer een ontvangstadres uit je extensie."
reward="$(cat "$DIR/reward")"
if [ "$public" = 1 ]; then first="het netwerk" gone="Er is geen verbinding meer" help="Werkt je internet?" network=()
else
  first="$(cat "$DIR/first")" gone="De eerste pc is weg" help="Draait Vigilum op de eerste pc, en is ze daar opengezet voor de tweede pc?"
  if [[ "$first" != *:* ]]; then first="$first:15465"; fi
  network=(-connect="$first" -dnsseed=0)
fi

cli() { "$BIN/vigilum-cli" -testnet4 -datadir="$DIR/node" -rpcport="$RPC" "$@" 9>&- 2>/dev/null; }
miner=''
pause_miner() { if [ -n "$miner" ]; then kill -TERM "$miner" 2>/dev/null; wait "$miner" 2>/dev/null; miner=''; fi; }
finish() {
  trap '' INT TERM HUP
  echo "Vigilum stopt. Even geduld..." 2>/dev/null
  pause_miner
  cli stop >/dev/null
  for _ in $(seq 120); do pgrep -f "vigilumd .*-datadir=$DIR/node" >/dev/null || break; sleep 0.5; done
  exit "${1:-0}"
}
trap finish INT TERM HUP

if ! "$BIN/vigilumd" -testnet4 -daemonwait -datadir="$DIR/node" "${network[@]}" -listen=0 -rpcport="$RPC" -natpmp=0 9>&- >"$DIR/start.log" 2>&1; then
  echo "De node start niet. Laatste melding:"; tail -n 5 "$DIR/start.log"; finish 1
fi

options=(-threads="${VIGILUM_THREADS:-$(( ($(nproc) + 1) / 2 ))}")
if [ "${VIGILUM_LIGHT:-}" = 1 ] || [ "$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)" -lt 2600 ]; then
  options+=(-light); echo "Er is weinig geheugen vrij: de miner werkt in de zuinige, trage stand."
fi
echo "Verbinden met $first..."
missing=0 shown=0 empty=0
while true; do
  if [ "$(cli getconnectioncount || true)" -gt 0 ] 2>/dev/null; then
    missing=0
    if [ -n "$miner" ] && ! kill -0 "$miner" 2>/dev/null; then echo "De miner stopte en begint opnieuw."; miner=''; fi
    if [ -z "$miner" ]; then
      # Mine only on the chain of the others: wait until this node has all its blocks.
      read -r blocks headers top < <(echo "$(cli getblockcount) $(cli getblockchaininfo | awk -F'[:,]' '/"headers"/{print $2+0}') $(cli getpeerinfo | awk -F'[:,]' '/"synced_headers"/{if ($2+0>m) m=$2+0} END{print m+0}')")
      # On the day that a chain starts, nobody has a block yet and somebody must make the first one. Only on that day, and only
      # if no other node showed a block for half a minute. Later that would make a chain of its own.
      if [ "${top:-0}" = 0 ] && [ "${blocks:-x}${headers:-x}" = 00 ] && [ $(( $(date +%s) - $(cli getblockheader "$(cli getblockhash 0)" | awk -F'[:,]' '/"time"/{print $2+0}') )) -lt 86400 ]; then
        empty=$((empty + 1))
        if [ "$empty" = 1 ]; then echo "Verbonden. Nog niemand heeft een blok. Even wachten of dat zo blijft..."; fi
      else empty=0; fi
      if [ "$empty" -ge 15 ] || { [ "${top:-0}" -gt 0 ] && [ "${blocks:-0}" = "${headers:-x}" ] && [ "$blocks" -ge "$top" ]; }; then
        echo "Verbonden. Blok $blocks. Minen begint; stoppen doe je met Ctrl+C."
        empty=0
        "$BIN/vigilum-miner" -testnet4 -datadir="$DIR/node" -rpcport="$RPC" "${options[@]}" -address="$reward" 9>&- &
        miner=$!
      elif [ "${headers:-0}" -gt 0 ] && (( shown++ % 5 == 0 )); then echo "Blokken ophalen: ${blocks:-0} van $headers"; fi
    fi
  else
    missing=$((missing + 1)) empty=0
    # The node looks for others when it starts. If the internet did not work then, it needs a push.
    if [ "$public" = 1 ] && (( missing % 15 == 0 )); then cli addnode seed.vigilum.network onetry; fi
    if [ "$missing" = 5 ]; then
      if [ -n "$miner" ]; then echo "$gone. De miner wacht tot die terug is."; pause_miner
      else echo "Nog geen verbinding met $first. $help"; fi
    fi
  fi
  sleep 2 9>&- & wait $!
done
