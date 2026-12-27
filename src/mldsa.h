// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#ifndef BITCOIN_MLDSA_H
#define BITCOIN_MLDSA_H

#include <cstddef>
#include <cstdint>
#include <span>

/**
 * ML-DSA-44 (FIPS 204), Vigilum's only signature scheme. This is a thin layer over mldsa-native.
 * The functions use the "pure" variant of the standard, with an optional context string.
 */
namespace mldsa {

inline constexpr size_t SEED_SIZE{32};
inline constexpr size_t PUBLIC_KEY_SIZE{1312};
inline constexpr size_t SECRET_KEY_SIZE{2560};
inline constexpr size_t SIGNATURE_SIZE{2420};
inline constexpr size_t RANDOMNESS_SIZE{32};

//! Context for signatures in transactions, so that they can never be valid for anything else.
inline constexpr unsigned char TX_CONTEXT[]{'V', 'i', 'g', 'i', 'l', 'u', 'm', ' ', 't', 'x'};
//! Context for signatures of other data. These can never be valid in a transaction.
inline constexpr unsigned char MESSAGE_CONTEXT[]{'V', 'i', 'g', 'i', 'l', 'u', 'm', ' ', 'm', 'e', 's', 's', 'a', 'g', 'e'};

[[nodiscard]] bool Verify(std::span<const unsigned char, SIGNATURE_SIZE> sig,
                          std::span<const unsigned char> message,
                          std::span<const unsigned char> context,
                          std::span<const unsigned char, PUBLIC_KEY_SIZE> public_key);

/** The same seed always gives the same key. */
[[nodiscard]] bool MakeKey(std::span<unsigned char, PUBLIC_KEY_SIZE> public_key,
                           std::span<unsigned char, SECRET_KEY_SIZE> secret_key,
                           std::span<const unsigned char, SEED_SIZE> seed);

/** @param[in] randomness  32 fresh random bytes for each signature. */
[[nodiscard]] bool Sign(std::span<unsigned char, SIGNATURE_SIZE> sig,
                        std::span<const unsigned char> message,
                        std::span<const unsigned char> context,
                        std::span<const unsigned char, RANDOMNESS_SIZE> randomness,
                        std::span<const unsigned char, SECRET_KEY_SIZE> secret_key);

} // namespace mldsa

#endif // BITCOIN_MLDSA_H
