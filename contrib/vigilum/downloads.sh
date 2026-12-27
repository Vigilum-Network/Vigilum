#!/usr/bin/env bash
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
#
# Make the downloads for people that join the public testnet: for Linux, for Windows (it runs in Ubuntu in WSL2) and the extension.
#   downloads.sh <folder with vigilumd, vigilum-cli and vigilum-miner> <folder made by extension/build.sh> <empty folder for the result> [<folder with the programs for Android>]
# The same input gives the same files. Settings: VIGILUM_SERVER, the website that the extension asks.
export LC_ALL=C TZ=UTC
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN="${1:?a folder with the programs}" EXTENSION="${2:?a folder with the extension}" OUT="${3:?a folder for the result}" ANDROID="${4:-}"
SERVER="${VIGILUM_SERVER:-https://vigilum.network}"
mkdir "$OUT" && OUT="$(cd "$OUT" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -r "$TMP"' EXIT
pack() { tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C "$1" -cf - "${@:2}" | gzip -n -9; }

mkdir "$TMP/bin" "$TMP/vigilum-testnet" "$TMP/vigilum-extension"
for program in vigilumd vigilum-cli vigilum-miner; do
  strip -o "$TMP/bin/$program" "$BIN/$program"
  chmod 755 "$TMP/bin/$program"
done
P="$TMP/vigilum-testnet"
pack "$TMP/bin" vigilum-cli vigilum-miner vigilumd > "$P/programma.tar.gz"
(cd "$P" && sha256sum programma.tar.gz > programma.sha256)
cp "$HERE/second-computer.sh" "$P/join.sh"
cp "$HERE/downloads/start.sh" "$HERE/../../COPYING" "$P"
cp "$HERE/downloads/README-linux.txt" "$P/README.txt"
chmod 644 "$P"/*
chmod 755 "$P"/*.sh
pack "$TMP" vigilum-testnet > "$OUT/vigilum-testnet-linux-x86_64.tar.gz"

# Windows wants its own line ends in the files that it reads itself.
sed 's/$/\r/' "$HERE/downloads/README-windows.txt" > "$P/README.txt"
sed 's/$/\r/' "$HERE/downloads/start.cmd" > "$P/start.cmd"

if [ -n "$ANDROID" ]; then
  A="$TMP/android/vigilum-testnet"
  mkdir -p "$TMP/android/bin" "$A"
  for program in vigilumd vigilum-cli vigilum-miner; do
    install -m 755 "$ANDROID/$program" "$TMP/android/bin/$program"
  done
  pack "$TMP/android/bin" vigilum-cli vigilum-miner vigilumd > "$A/programma.tar.gz"
  (cd "$A" && sha256sum programma.tar.gz > programma.sha256)
  cp "$P/join.sh" "$P/start.sh" "$P/COPYING" "$A"
  cp "$HERE/downloads/README-android.txt" "$A/README.txt"
  pack "$TMP/android" vigilum-testnet > "$OUT/vigilum-testnet-android-arm32.tar.gz"
fi

cp "$EXTENSION"/* "$TMP/vigilum-extension"
wallet="$TMP/vigilum-extension/wallet.js"
[ "$(grep -c '^export const DEFAULT_SERVER = "http://localhost:8054";$' "$wallet")" = 1 ] || { echo "The server of the extension is not where it should be."; exit 1; }
sed -i "s|^export const DEFAULT_SERVER = .*|export const DEFAULT_SERVER = \"$SERVER\";|" "$wallet"

python3 - "$TMP" "$OUT" <<'P'
import sys, zipfile
from pathlib import Path
tmp, out = map(Path, sys.argv[1:])
for folder, name in (("vigilum-testnet", "vigilum-testnet-windows.zip"), ("vigilum-extension", "vigilum-extension.zip")):
    with zipfile.ZipFile(out / name, "w", zipfile.ZIP_DEFLATED) as z:
        for file in sorted((tmp / folder).iterdir()):
            info = zipfile.ZipInfo(f"{folder}/{file.name}")
            info.external_attr = (0o755 if file.suffix == ".sh" else 0o644) << 16
            info.create_system, info.compress_type = 3, zipfile.ZIP_DEFLATED
            z.writestr(info, file.read_bytes())
P
(cd "$OUT" && sha256sum vigilum-* > SHA256SUMS && cat SHA256SUMS)
