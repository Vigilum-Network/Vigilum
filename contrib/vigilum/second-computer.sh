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
if ! flock -n 9; then echo "Vigilum is already running on this computer."; exit 1; fi

# On a phone, in the app Termux: little memory, and Android stops a program when the screen is off unless it is asked not to.
small=()
if [ -n "${TERMUX_VERSION:-}" ]; then
  small=(-dbcache=50 -maxmempool=50 -maxconnections=16) NEEDS="Needed: Android 11 or later, with the app Termux."
  termux-wake-lock 2>/dev/null || true
fi

public="${VIGILUM_PUBLIC:-}"
echo "Vigilum testnet${public:+, over the internet}. Not audited. Test coins have no value."
if ! command -v sha256sum >/dev/null || ! (cd "$HERE" && sha256sum --quiet -c programma.sha256); then echo "The package is damaged or not complete. Download or copy it again."; exit 1; fi
if ! cmp -s "$HERE/programma.sha256" "$BIN/programma.sha256"; then
  echo "Preparing the programs..."
  if ! tar -xzf "$HERE/programma.tar.gz" -C "$BIN"; then echo "Unpacking failed."; exit 1; fi
  if ldd "$BIN/vigilumd" "$BIN/vigilum-miner" | grep -E "not found"; then
    echo "A library is missing. Run this in Ubuntu 24.04, and then this program again:"; echo "  sudo apt install libsqlite3-0"; exit 1
  fi
  if ! "$BIN/vigilumd" -version >/dev/null 2>&1; then echo "The programs do not work on this computer. ${NEEDS:-Needed: x86_64 with Ubuntu 24.04, Debian 13 or later.}"; exit 1; fi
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
if [ "$public" != 1 ]; then ask first "Address of the first PC, for example 192.168.0.10" '^[0-9]{1,3}(\.[0-9]{1,3}){3}(:[0-9]{1,5})?$' "This is not a network address. It has four numbers with dots."; fi
ask reward "Which address gets the rewards (tvglm1...)" '^tvglm1[0-9a-z]{59}$' "This is not a Vigilum testnet address. Copy a receiving address from your extension."
reward="$(cat "$DIR/reward")"
if [ "$public" = 1 ]; then first="the network" gone="The connection is gone" help="Does your internet work?" network=()
else
  first="$(cat "$DIR/first")" gone="The first PC is gone" help="Is Vigilum running on the first PC, and is it open for the second one?"
  if [[ "$first" != *:* ]]; then first="$first:15465"; fi
  network=(-connect="$first" -dnsseed=0)
fi

cli() { "$BIN/vigilum-cli" -testnet4 -datadir="$DIR/node" -rpcport="$RPC" "$@" 9>&- 2>/dev/null; }
miner=''
pause_miner() { if [ -n "$miner" ]; then kill -TERM "$miner" 2>/dev/null; wait "$miner" 2>/dev/null; miner=''; fi; }
finish() {
  trap '' INT TERM HUP
  echo "Vigilum is stopping. One moment..." 2>/dev/null
  pause_miner
  cli stop >/dev/null
  for _ in $(seq 120); do pgrep -f "vigilumd .*-datadir=$DIR/node" >/dev/null || break; sleep 0.5; done
  exit "${1:-0}"
}
trap finish INT TERM HUP

if ! "$BIN/vigilumd" -testnet4 -daemonwait -datadir="$DIR/node" "${network[@]}" "${small[@]}" -listen=0 -rpcport="$RPC" -natpmp=0 9>&- >"$DIR/start.log" 2>&1; then
  echo "The node does not start. Last message:"; tail -n 5 "$DIR/start.log"; finish 1
fi

options=(-threads="${VIGILUM_THREADS:-$(( ($(nproc) + 1) / 2 ))}")
if [ "${VIGILUM_LIGHT:-}" = 1 ] || [ "$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)" -lt 2600 ]; then
  options+=(-light); echo "There is little free memory: the miner uses its light mode, which is slow."
fi
echo "Connecting to $first..."
missing=0 shown=0 empty=0 checking=0
while true; do
  if [ "$(cli getconnectioncount || true)" -gt 0 ] 2>/dev/null; then
    missing=0
    if [ -n "$miner" ] && ! kill -0 "$miner" 2>/dev/null; then echo "The miner stopped and starts again."; miner=''; fi
    if [ -z "$miner" ]; then
      # Mine only on the chain of the others: wait until this node has all its blocks.
      read -r blocks headers top < <(echo "$(cli getblockcount) $(cli getblockchaininfo | awk -F'[:,]' '/"headers"/{print $2+0}') $(cli getpeerinfo | awk -F'[:,]' '/"synced_headers"/{if ($2+0>m) m=$2+0} END{print m+0}')")
      # On the day that a chain starts, nobody has a block yet and somebody must make the first one. Only on that day, and only
      # if no other node showed a block for half a minute. Later that would make a chain of its own.
      # A slow device needs minutes to check the first blocks. Until then it does not count them, but it did receive them.
      received="$(cli getpeerinfo | awk -F'[:,]' '/"headers":/{if ($2+0>m) m=$2+0} END{print m+0}')"
      if [ "${received:-0}" -lt 200 ] && [ "${top:-0}" = 0 ] && [ "${blocks:-x}${headers:-x}" = 00 ] && [ $(( $(date +%s) - $(cli getblockheader "$(cli getblockhash 0)" | awk -F'[:,]' '/"time"/{print $2+0}') )) -lt 86400 ]; then
        empty=$((empty + 1))
        if [ "$empty" = 1 ]; then echo "Connected. Nobody has a block yet. Waiting a moment to be sure..."; fi
      else empty=0; fi
      if [ "$empty" -ge 15 ] || { [ "${top:-0}" -gt 0 ] && [ "${blocks:-0}" = "${headers:-x}" ] && [ "$blocks" -ge "$top" ]; }; then
        echo "Connected. Block $blocks. Mining starts; press Ctrl+C to stop."
        empty=0
        "$BIN/vigilum-miner" -testnet4 -datadir="$DIR/node" -rpcport="$RPC" "${options[@]}" -address="$reward" 9>&- &
        miner=$!
      elif [ "${headers:-0}" -gt 0 ] && (( shown++ % 5 == 0 )); then echo "Fetching blocks: ${blocks:-0} of $headers"
      elif [ "${headers:-0}" = 0 ] && [ "${received:-0}" -ge 200 ] && (( ++checking == 5 )); then echo "Connected. Checking the first blocks. On a slow device this takes some minutes."; fi
    fi
  else
    missing=$((missing + 1)) empty=0
    # The node looks for others when it starts. If the internet did not work then, it needs a push.
    if [ "$public" = 1 ] && (( missing % 15 == 0 )); then cli addnode seed.vigilum.network onetry; fi
    if [ "$missing" = 5 ]; then
      if [ -n "$miner" ]; then echo "$gone. The miner waits until it is back."; pause_miner
      else echo "No connection with $first yet. $help"; fi
    fi
  fi
  sleep 2 9>&- & wait $!
done
