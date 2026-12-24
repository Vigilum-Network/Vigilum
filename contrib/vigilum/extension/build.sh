#!/usr/bin/env bash
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
#
# Build the browser extension into build/extension. Needs clang and lld.
export LC_ALL=C
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
OUT="${1:-$ROOT/build/extension}"
FLAGS=(--target=wasm32 -O2 -ffreestanding -fno-builtin -Wall -Wextra -I"$HERE/wasm/include" -I"$ROOT/src/mldsa-native/mldsa"
  -DMLD_CONFIG_PARAMETER_SET=44 -DMLD_CONFIG_NAMESPACE_PREFIX=vigilum_mldsa44 -DMLD_CONFIG_NO_RANDOMIZED_API)

mkdir -p "$OUT"
TMP="$(mktemp -d)"
trap 'rm -r "$TMP"' EXIT
clang "${FLAGS[@]}" -DMLD_CONFIG_INTERNAL_API_QUALIFIER=static -c "$ROOT/src/mldsa-native/mldsa/mldsa_native.c" -o "$TMP/library.o"
clang "${FLAGS[@]}" -c "$HERE/wasm/mldsa_wasm.c" -o "$TMP/wasm.o"
wasm-ld --no-entry --strip-all --stack-first -z stack-size=1048576 "$TMP/library.o" "$TMP/wasm.o" -o "$OUT/mldsa.wasm"

# The word list of the wallet.
{ echo "// Made by build.sh from src/bip39_english.h"; echo -n "export const WORDS = ["; grep -oE '"[a-z]+"' "$ROOT/src/bip39_english.h" | tr '\n' ','; echo "];"; } > "$OUT/words.js"
if [ -d "$HERE/app" ]; then cp "$HERE"/app/* "$OUT"; fi
echo "Extension: $OUT"
