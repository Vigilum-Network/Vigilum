// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#ifndef BITCOIN_POW_RANDOMX_H
#define BITCOIN_POW_RANDOMX_H

#include <uint256.h>

#include <cstdint>

class CBlockHeader;

/**
 * The RandomX key changes every week. It follows from the time in the block header alone, so that a
 * header can be checked without knowing the blocks before it.
 */
inline constexpr int64_t RANDOMX_KEY_SECONDS{7 * 24 * 60 * 60};

int64_t GetRandomXEpoch(const CBlockHeader& header);
uint256 GetRandomXKey(int64_t epoch);

/**
 * RandomX v2 hash of the 80-byte header, with Vigilum's configuration (src/randomx/src/configuration.h).
 * Takes tens of milliseconds, and up to a few seconds for the first hash of a new key. Uses 256 MiB
 * per key; at most two keys are kept. Thread-safe. Throws if there is not enough memory, because that
 * must never be mistaken for invalid proof of work.
 */
uint256 GetRandomXHash(const CBlockHeader& header);

#endif // BITCOIN_POW_RANDOMX_H
