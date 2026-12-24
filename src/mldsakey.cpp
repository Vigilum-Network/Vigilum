// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <mldsakey.h>

#include <bip39_english.h>
#include <crypto/hkdf_sha256_32.h>
#include <crypto/sha256.h>
#include <primitives/transaction.h>
#include <random.h>
#include <script/interpreter.h>
#include <serialize.h>
#include <support/cleanse.h>
#include <tinyformat.h>
#include <util/check.h>
#include <util/strencodings.h>

#include <algorithm>
#include <array>

std::optional<MLDSAKey> MLDSAKey::FromSeed(std::span<const unsigned char> seed)
{
    if (seed.size() != mldsa::SEED_SIZE) return std::nullopt;
    MLDSAKey key;
    key.m_public_key.resize(mldsa::PUBLIC_KEY_SIZE);
    key.m_secret_key.resize(mldsa::SECRET_KEY_SIZE);
    if (!mldsa::MakeKey(std::span{key.m_public_key}.first<mldsa::PUBLIC_KEY_SIZE>(), std::span{key.m_secret_key}.first<mldsa::SECRET_KEY_SIZE>(), seed.first<mldsa::SEED_SIZE>())) return std::nullopt;
    return key;
}

std::vector<unsigned char> MLDSAKey::Sign(std::span<const unsigned char> message, std::span<const unsigned char> context) const
{
    std::vector<unsigned char, secure_allocator<unsigned char>> randomness(mldsa::RANDOMNESS_SIZE);
    GetStrongRandBytes(randomness);
    std::vector<unsigned char> sig(mldsa::SIGNATURE_SIZE);
    const auto sig_span{std::span{sig}.first<mldsa::SIGNATURE_SIZE>()};
    if (!mldsa::Sign(sig_span, message, context, std::span{randomness}.first<mldsa::RANDOMNESS_SIZE>(), std::span{m_secret_key}.first<mldsa::SECRET_KEY_SIZE>()) ||
        !mldsa::Verify(sig_span, message, context, std::span{m_public_key}.first<mldsa::PUBLIC_KEY_SIZE>())) return {};
    return sig;
}

CScript GetMLDSAScript(std::span<const unsigned char> public_key)
{
    return CScript{} << std::vector<unsigned char>(public_key.begin(), public_key.end()) << OP_CHECKSIG;
}

bool SignMLDSAInput(CMutableTransaction& tx, unsigned int input, const MLDSAKey& key, const PrecomputedTransactionData& txdata, int hash_type)
{
    if (input >= tx.vin.size() || !txdata.m_spent_outputs_ready || !txdata.m_bip341_taproot_ready) return false;
    const CScript script{GetMLDSAScript(key.PublicKey())};

    ScriptExecutionData execdata;
    execdata.m_annex_init = true;
    execdata.m_annex_present = false;
    execdata.m_tapleaf_hash = ComputeTapleafHash(TAPROOT_LEAF_TAPSCRIPT, script);
    execdata.m_tapleaf_hash_init = true;
    execdata.m_codeseparator_pos = 0xFFFFFFFFUL;
    execdata.m_codeseparator_pos_init = true;
    uint256 hash;
    if (hash_type < 0 || hash_type > 0xff || !SignatureHashSchnorr(hash, execdata, tx, input, static_cast<uint8_t>(hash_type), SigVersion::MLDSA, txdata, MissingDataBehavior::FAIL)) return false;

    std::vector<unsigned char> sig{key.Sign(hash, mldsa::TX_CONTEXT)};
    if (sig.empty()) return false;
    if (hash_type != SIGHASH_DEFAULT) sig.push_back(static_cast<unsigned char>(hash_type));
    tx.vin[input].scriptSig.clear();
    tx.vin[input].scriptWitness.stack = {std::move(sig), {script.begin(), script.end()}};
    return true;
}

size_t GetMLDSAWitnessSize(int hash_type)
{
    const std::vector<unsigned char> sig(mldsa::SIGNATURE_SIZE + (hash_type != SIGHASH_DEFAULT));
    const CScript script{GetMLDSAScript(std::vector<unsigned char>(mldsa::PUBLIC_KEY_SIZE))};
    return ::GetSerializeSize(std::vector<std::vector<unsigned char>>{sig, {script.begin(), script.end()}});
}

MLDSASeed DeriveMLDSASeed(std::span<const unsigned char> master_seed, bool change, uint32_t index)
{
    CHKDF_HMAC_SHA256_L32 hkdf{master_seed.data(), master_seed.size(), "Vigilum wallet v1"};
    MLDSASeed seed(mldsa::SEED_SIZE);
    hkdf.Expand32(strprintf("mldsa44/%d/%u", change ? 1 : 0, index), seed.data());
    return seed;
}

namespace {
constexpr size_t WORD_COUNT{24}; // 256 bits of seed and 8 bits of checksum, in groups of 11 bits
} // namespace

SecureString MLDSASeedToWords(std::span<const unsigned char> master_seed)
{
    Assert(master_seed.size() == mldsa::SEED_SIZE);
    std::vector<unsigned char, secure_allocator<unsigned char>> data(master_seed.begin(), master_seed.end());
    unsigned char hash[CSHA256::OUTPUT_SIZE];
    CSHA256().Write(data.data(), data.size()).Finalize(hash);
    data.push_back(hash[0]);
    memory_cleanse(hash, sizeof(hash));

    SecureString words;
    for (size_t word{0}; word < WORD_COUNT; ++word) {
        unsigned int index{0};
        for (size_t bit{word * 11}; bit < (word + 1) * 11; ++bit) index = index << 1 | (data[bit / 8] >> (7 - bit % 8) & 1);
        if (word) words += ' ';
        words += BIP39_ENGLISH[index];
    }
    return words;
}

std::optional<MLDSASeed> MLDSASeedFromWords(const SecureString& words)
{
    std::vector<unsigned char, secure_allocator<unsigned char>> data(mldsa::SEED_SIZE + 1);
    size_t count{0};
    for (size_t pos{0}; pos < words.size();) {
        if (IsSpace(words[pos])) {
            ++pos;
            continue;
        }
        SecureString word;
        for (; pos < words.size() && !IsSpace(words[pos]); ++pos) word += ToLower(words[pos]);
        const auto it{std::ranges::lower_bound(BIP39_ENGLISH, std::string_view{word})};
        if (count == WORD_COUNT || it == std::end(BIP39_ENGLISH) || *it != std::string_view{word}) return std::nullopt;
        const size_t index = it - std::begin(BIP39_ENGLISH);
        for (size_t bit{0}; bit < 11; ++bit) {
            const size_t target{count * 11 + bit};
            if (index >> (10 - bit) & 1) data[target / 8] |= 1 << (7 - target % 8);
        }
        ++count;
    }
    if (count != WORD_COUNT) return std::nullopt;
    unsigned char hash[CSHA256::OUTPUT_SIZE];
    CSHA256().Write(data.data(), mldsa::SEED_SIZE).Finalize(hash);
    const bool valid{hash[0] == data.back()};
    memory_cleanse(hash, sizeof(hash));
    if (!valid) return std::nullopt;
    return MLDSASeed{data.begin(), data.begin() + mldsa::SEED_SIZE};
}
