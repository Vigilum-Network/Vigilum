#!/usr/bin/env bash
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
#
# Build the fuzz tests with GCC, AddressSanitizer, UndefinedBehaviorSanitizer and our own small engine.
# Usage: contrib/vigilum/fuzz-build.sh <build directory> [jobs]
export LC_ALL=C
set -euo pipefail

if [ "${1:-}" = "--launch" ]; then
  # Called by CMake for every file: measure coverage, but not in the RandomX library, where it is too slow.
  shift
  case "${VIGILUM_COVERAGE:-0} $*" in
    0*|*src/randomx/*) exec ccache "$@" ;;
    *) exec ccache "$@" -fsanitize-coverage=trace-pc,trace-cmp ;;
  esac
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BUILD="$1"
mkdir -p "$BUILD"
g++ -std=c++20 -O2 -g -Wall -c "$ROOT/contrib/vigilum/fuzz-engine.cpp" -o "$BUILD/fuzz-engine.o"
cmake -S "$ROOT" -B "$BUILD" -GNinja -DBUILD_FOR_FUZZING=ON -DENABLE_WALLET=ON -DENABLE_IPC=OFF -DWITH_CCACHE=OFF \
  -DSANITIZERS=address,undefined -DFUZZ_LIBS="$BUILD/fuzz-engine.o" -DCMAKE_BUILD_TYPE=RelWithDebInfo \
  -DCMAKE_CXX_COMPILER_LAUNCHER="$ROOT/contrib/vigilum/fuzz-build.sh;--launch" \
  -DCMAKE_CXX_FLAGS_RELWITHDEBINFO="-O1 -g1" -DCMAKE_C_FLAGS_RELWITHDEBINFO="-O2 -g1" >"$BUILD/configure.log" 2>&1
VIGILUM_COVERAGE=1 cmake --build "$BUILD" --target fuzz -j "${2:-4}"
