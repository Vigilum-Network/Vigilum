#!/usr/bin/env bash
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
#
# Build vigilumd, vigilum-cli and vigilum-miner for a phone with 32-bit Android 11 or later, to run in the app Termux.
#   android.sh <folder "toolchains/llvm/prebuilt/..." of the Android NDK r27> <build folder> [more targets, such as test_bitcoin]
# It uses only the headers and libraries of the NDK, so an NDK for Windows works too. Needs: clang 18, lld, cmake, ninja and Boost.
export LC_ALL=C
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
NDK="${1:?the folder of the NDK}" OUT="${2:?a build folder}"
shift 2
mkdir -p "$OUT" && OUT="$(cd "$OUT" && pwd)"
TOOLS="$OUT/android"
TRIPLE=arm-linux-androideabi API=30

if [ ! -f "$TOOLS/ready" ]; then
  rm -rf "$TOOLS"
  mkdir -p "$TOOLS/sysroot/usr/lib/$TRIPLE" "$TOOLS/clang/lib/linux" "$TOOLS/include"
  cp -r "$NDK/sysroot/usr/include" "$TOOLS/sysroot/usr"
  cp -r "$NDK/sysroot/usr/lib/$TRIPLE"/*.a "$NDK/sysroot/usr/lib/$TRIPLE/$API" "$TOOLS/sysroot/usr/lib/$TRIPLE"
  cp -r "$NDK/lib/clang/18/include" "$TOOLS/clang"
  cp -r "$NDK/lib/clang/18/lib/linux/arm" "$NDK/lib/clang/18/lib/linux/libclang_rt.builtins-arm-android.a" "$TOOLS/clang/lib/linux"
  # Only the headers of Boost, and nothing else of this computer. Its package looks for them three folders up.
  boost="$(dirname "$(find /usr/lib -name BoostConfig.cmake | head -1)")"
  mkdir -p "$TOOLS/lib/arch/cmake"
  cp -r "$boost" "$(dirname "$boost")"/boost_headers-* "$TOOLS/lib/arch/cmake"
  cp -r /usr/include/boost "$TOOLS/include"
  cat > "$TOOLS/toolchain.cmake" <<T
set(CMAKE_SYSTEM_NAME Linux)
set(CMAKE_SYSTEM_PROCESSOR armv7-a)
set(CMAKE_C_COMPILER clang)
set(CMAKE_CXX_COMPILER clang++)
set(CMAKE_C_COMPILER_TARGET armv7a-linux-androideabi$API)
set(CMAKE_CXX_COMPILER_TARGET armv7a-linux-androideabi$API)
set(CMAKE_SYSROOT "$TOOLS/sysroot")
set(CMAKE_C_FLAGS_INIT "-resource-dir $TOOLS/clang -D_FILE_OFFSET_BITS=64 -mfpu=neon -ffile-prefix-map=$ROOT=.")
set(CMAKE_CXX_FLAGS_INIT "-resource-dir $TOOLS/clang -D_FILE_OFFSET_BITS=64 -mfpu=neon -ffile-prefix-map=$ROOT=. -stdlib=libc++")
set(CMAKE_EXE_LINKER_FLAGS_INIT "-fuse-ld=lld -static-libstdc++ -rtlib=compiler-rt -unwindlib=libunwind -Wl,-s")
set(CMAKE_FIND_ROOT_PATH "$TOOLS")
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE ONLY)
T
  touch "$TOOLS/ready"
fi

cmake -S "$ROOT" -B "$OUT" -G Ninja --toolchain "$TOOLS/toolchain.cmake" -DCMAKE_BUILD_TYPE=Release \
  -DBoost_DIR="$(dirname "$(find "$TOOLS/lib" -name BoostConfig.cmake)")" -DENABLE_WALLET=OFF -DENABLE_IPC=OFF -DENABLE_EXTERNAL_SIGNER=OFF \
  -DBUILD_BITCOIN_BIN=OFF -DBUILD_TX=OFF -DBUILD_UTIL=OFF -DBUILD_BENCH=OFF -DBUILD_TESTS=ON -DBUILD_MINER=ON
nice ninja -C "$OUT" ${VIGILUM_JOBS:+-j "$VIGILUM_JOBS"} vigilumd vigilum-cli vigilum-miner "$@"
