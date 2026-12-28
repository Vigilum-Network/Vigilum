#!/usr/bin/env bash
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
#
# Use the downloads as somebody new would, in a network of its own without internet: test-downloads.sh <folder made by downloads.sh>
# Run it as root. It needs iproute2 and python3.
export LC_ALL=C
set -uo pipefail
OUT="$(cd "${1:?a folder made by downloads.sh}" && pwd)" NET=vigilum-downloads SEED=60.1.1.10 bad=0
T="$(mktemp -d)"
run() { ip netns exec "$NET" "$@"; }
ok() { if [ "$1" = 0 ]; then echo "ok   $2"; else echo "BAD  $2"; bad=1; fi; }
# Only what runs in the network of this test: the computer can have a miner of its own.
stop_joined() { local pid; for pid in $(ip netns pids "$NET"); do grep -qzxF ./join.sh "/proc/$pid/cmdline" 2>/dev/null && kill -TERM "$pid"; done; }
clean() { [ -d "$T/seed" ] && seed stop >/dev/null 2>&1; pkill -TERM -f "$T/" ; sleep 2; ip netns del "$NET" 2>/dev/null; ip netns del "$NET-seed" 2>/dev/null; rm -rf "/etc/netns/$NET" "$T"; }
trap clean EXIT
mkdir -p "/etc/netns/$NET" "$T/seed" "$T/linux" "$T/windows" "$T/bin"
printf '127.0.0.1 localhost\n%s seed.vigilum.network x9.seed.vigilum.network seed.vigilum.network. x9.seed.vigilum.network.\n' "$SEED" > "/etc/netns/$NET/hosts"
for n in "$NET" "$NET-seed"; do ip netns add "$n" && ip -n "$n" link set lo up; done
ip link add line netns "$NET" type veth peer name line netns "$NET-seed"
ip -n "$NET" addr add 60.1.1.20/24 dev line; ip -n "$NET" link set line up
ip -n "$NET-seed" addr add "$SEED/24" dev line; ip -n "$NET-seed" link set line up

(cd "$OUT" && sha256sum --quiet -c SHA256SUMS); ok $? "the checksums are right"
if [ -e "$OUT/SHA256SUMS.sig" ]; then
  verify() { ssh-keygen -Y verify -f "$OUT/vigilum-signers" -I vigilum -n vigilum-downloads -s "$OUT/SHA256SUMS.sig"; }
  verify < "$OUT/SHA256SUMS"; ok $? "the signature is right"
  ! { cat "$OUT/SHA256SUMS"; echo x; } | verify >/dev/null 2>&1; ok $? "the signature is not right for another list"
else
  echo "     these downloads are not signed"
fi
[ "$bad" = 0 ] || exit 1 # without the files the other checks say nothing
tar -xzf "$OUT/vigilum-testnet-linux-x86_64.tar.gz" -C "$T/linux"
python3 - "$OUT" "$T" <<'P'
import sys, zipfile
for n in ("vigilum-testnet-windows", "vigilum-extension"):
    zipfile.ZipFile(f"{sys.argv[1]}/{n}.zip").extractall(f"{sys.argv[2]}/windows")
P
W="$T/windows/vigilum-testnet" L="$T/linux/vigilum-testnet"
for f in "$W/start.cmd" "$W/README.txt" "$L/README.txt" "$T/windows/vigilum-extension/wallet.js"; do [ -s "$f" ] || { ok 1 "$f is there"; exit 1; }; done
for f in programma.tar.gz programma.sha256 join.sh start.sh COPYING; do cmp -s "$W/$f" "$L/$f" || ok 1 "$f is the same for Windows and Linux"; done
if [ -e "$OUT/vigilum-testnet-android-arm32.tar.gz" ]; then
  mkdir "$T/android" && tar -xzf "$OUT/vigilum-testnet-android-arm32.tar.gz" -C "$T/android"
  A="$T/android/vigilum-testnet"
  cmp -s "$A/join.sh" "$L/join.sh" && cmp -s "$A/start.sh" "$L/start.sh" && (cd "$A" && sha256sum --quiet -c programma.sha256); ok $? "Android: the same scripts, and whole programs"
  tar -xzf "$A/programma.tar.gz" -C "$T/android"
  for program in vigilumd vigilum-cli vigilum-miner; do head -c 20 "$T/android/$program" | od -An -tx1 | tr -d ' \n' | grep -q '^7f454c4601.*2800$'; ok $? "Android: $program is for a 32-bit ARM processor"; done
fi
! grep -LU $'\r$' "$W/start.cmd" "$W/README.txt" | grep -q .; ok $? "the files for Windows have the line ends of Windows"
! grep -lU $'\r' "$W"/*.sh | grep -q .; ok $? "the scripts do not"
! grep -rlaE "localhost:8054|/home/|/Users/|/opt/" "$T/windows" "$T/linux" | grep -q .; ok $? "nothing of the computer that made them is in there"
tar -xzf "$L/programma.tar.gz" -C "$T/bin"
! grep -laE "/home/|/Users/|/opt/|/mnt/" "$T"/bin/* | grep -q .; ok $? "also not in the programs"
grep -q 'DEFAULT_SERVER = "https://' "$T/windows/vigilum-extension/wallet.js"; ok $? "the extension asks a website with HTTPS"

seed() { ip netns exec "$NET-seed" "$T/bin/vigilum-cli" -testnet4 -datadir="$T/seed" "$@"; }
ip netns exec "$NET-seed" "$T/bin/vigilumd" -testnet4 -datadir="$T/seed" -daemonwait -dnsseed=0 -natpmp=0 -listenonion=0 >/dev/null; ok $? "the node starts"
D="raw(0020$(printf '11%.0s' {1..32}))"; D="$D#$(seed getdescriptorinfo "$D" | grep '"checksum"' | cut -d'"' -f4)"
address="$(seed decodescript "0020$(printf '11%.0s' {1..32})" | grep -m1 '"address"' | cut -d'"' -f4)"

# Nobody has a block yet. On the first day somebody must begin, later a new node must wait for the others.
age=$(( $(date +%s) - $(seed getblockheader "$(seed getblockhash 0)" | grep '"time"' | grep -o '[0-9]*') ))
mkdir "$T/home-empty"
(cd / && printf '%s\n' "$address"; sleep 100) | HOME="$T/home-empty" VIGILUM_THREADS=1 VIGILUM_LIGHT=1 run bash "$T/linux/vigilum-testnet/start.sh" > "$T/empty.log" 2>&1 &
for _ in $(seq 60); do [ "$(seed getblockcount)" -gt 0 ] && break; sleep 1; done
grep -q "Connecting to" "$T/empty.log"; ok $? "empty chain: the node connects"
if [ "$age" -lt 86400 ]; then [ "$(seed getblockcount)" -gt 0 ]; ok $? "empty chain, on its first day: mines the first block"
else [ "$(seed getblockcount)" = 0 ]; ok $? "empty chain, later: does not start a chain of its own"; fi
stop_joined
for _ in $(seq 40); do pgrep -f "$T/home-empty" >/dev/null || break; sleep 0.5; done
seed generatetodescriptor $((40 - $(seed getblockcount))) "$D" 1000000 >/dev/null
for kind in windows linux; do # the second one gets the chain with the blocks of the first
  P="$T/$kind/vigilum-testnet" start="$(seed getblockcount)"
  mkdir "$T/home-$kind"
  (cd / && printf 'verkeerd\n%s\n' "$address"; sleep 100) | HOME="$T/home-$kind" VIGILUM_THREADS=1 VIGILUM_LIGHT=1 run bash "$P/start.sh" > "$T/$kind.log" 2>&1 &
  for _ in $(seq 60); do [ "$(seed getblockcount)" -gt "$start" ] && break; sleep 0.5; done
  [ "$(seed getblockcount)" -gt "$start" ]; ok $? "$kind: joins with only the name, and mines a block"
  grep -q "This is not a Vigilum testnet address" "$T/$kind.log"; ok $? "$kind: refuses a wrong address"
  grep -q "Connected. Block $start\." "$T/$kind.log"; ok $? "$kind: has all $start blocks before it mines"
  stop_joined
  for _ in $(seq 40); do pgrep -f "$T/home-$kind" >/dev/null || break; sleep 0.5; done
  ! pgrep -f "$T/home-$kind" >/dev/null; ok $? "$kind: stops the node and the miner"
  [ "$bad" = 0 ] || tail -n 6 "$T/$kind.log"
done

mkdir "$T/broken" && cp "$L"/* "$T/broken" && printf x >> "$T/broken/programma.tar.gz"
HOME="$T/broken" run bash "$T/broken/start.sh" </dev/null > "$T/broken.log" 2>&1; grep -q "is damaged" "$T/broken.log"; ok $? "a damaged download does not start"
[ "$bad" = 0 ] && echo "ALL OK" || { echo FAILED; exit 1; }
