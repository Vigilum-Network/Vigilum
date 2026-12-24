// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#ifndef BITCOIN_MLDSAKEY_H
#define BITCOIN_MLDSAKEY_H

#include <mldsa.h>
#include <script/script.h>
#include <support/allocators/secure.h>
#include <uint256.h>

#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <vector>

struct CMutableTransaction;
struct PrecomputedTransactionData;

//! 32 secret bytes, in memory that is not swapped to disk and is erased after use.
using MLDSASeed = std::vector<unsigned char, secure_allocator<unsigned char>>;

/** An ML-DSA-44 key pair. */
class MLDSAKey
{
public:
    /** The same seed always gives the same key. */
    static std::optional<MLDSAKey> FromSeed(std::span<const unsigned char> seed);

    const std::vector<unsigned char>& PublicKey() const { return m_public_key; }

    /** Sign with fresh randomness, and check the result before returning it. Empty if that fails. */
    std::vector<unsigned char> Sign(std::span<const unsigned char> message, std::span<const unsigned char> context) const;

private:
    MLDSAKey() = default;
    std::vector<unsigned char> m_public_key;
    std::vector<unsigned char, secure_allocator<unsigned char>> m_secret_key;
};

/** <public key> OP_CHECKSIG */
CScript GetMLDSAScript(std::span<const unsigned char> public_key);

/** Sign an input that is locked with GetMLDSAScript(). txdata must contain all outputs that are spent. */
[[nodiscard]] bool SignMLDSAInput(CMutableTransaction& tx, unsigned int input, const MLDSAKey& key, const PrecomputedTransactionData& txdata, int hash_type = 0);

/** Size of the witness that SignMLDSAInput() makes. */
size_t GetMLDSAWitnessSize(int hash_type = 0);

/**
 * Seed for one key in a wallet. All keys follow from the master seed with HKDF-SHA256 (RFC 5869). A public key says
 * nothing about the other keys in the wallet.
 */
MLDSASeed DeriveMLDSASeed(std::span<const unsigned char> master_seed, bool change, uint32_t index);

/** The master seed as 24 words: the encoding of BIP39, with its English word list and checksum. Unlike in BIP39
 *  the words are the seed itself; there is no password. */
SecureString MLDSASeedToWords(std::span<const unsigned char> master_seed);
/** nullopt if the number of words, a word or the checksum is wrong. */
std::optional<MLDSASeed> MLDSASeedFromWords(const SecureString& words);

#endif // BITCOIN_MLDSAKEY_H
