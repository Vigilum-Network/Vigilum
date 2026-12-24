// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#ifndef BITCOIN_WALLET_MLDSA_SPKM_H
#define BITCOIN_WALLET_MLDSA_SPKM_H

#include <mldsakey.h>
#include <serialize.h>
#include <sync.h>
#include <uint256.h>
#include <wallet/scriptpubkeyman.h>

#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <unordered_set>
#include <vector>

namespace wallet {

/** What the wallet file stores for one chain of keys. */
struct MLDSAKeychain {
    uint8_t version{1};
    //! Whether these keys are for change, or for receiving.
    bool change{false};
    int64_t creation_time{0};
    //! Index of the first key that has not been given out.
    uint32_t next_index{0};
    bool encrypted{false};
    //! The master seed of the wallet, encrypted with the wallet's encryption key if `encrypted` is set.
    std::vector<unsigned char, secure_allocator<unsigned char>> secret;

    SERIALIZE_METHODS(MLDSAKeychain, obj)
    {
        READWRITE(obj.version);
        if (obj.version != 1) throw std::ios_base::failure("Unknown version of ML-DSA keys, made by a newer wallet");
        READWRITE(obj.change, obj.creation_time, obj.next_index, obj.encrypted, obj.secret);
    }
};

/**
 * Vigilum's keys: every address has its own ML-DSA-44 key, and all keys follow from one master seed.
 *
 * ML-DSA cannot derive addresses from public keys alone. So the wallet makes a stock of addresses in advance and
 * stores their hashes. That stock is all a locked wallet can use.
 */
class MLDSAScriptPubKeyMan final : public ScriptPubKeyMan
{
public:
    //! Make a new chain of keys and store it.
    static std::unique_ptr<MLDSAScriptPubKeyMan> Create(WalletStorage& storage, WalletBatch& batch, std::span<const unsigned char> seed, bool change, int64_t creation_time, int64_t keypool_size);
    //! Load a chain of keys from the wallet file. Throws std::runtime_error if it is damaged.
    static std::unique_ptr<MLDSAScriptPubKeyMan> Load(WalletStorage& storage, const uint256& id, MLDSAKeychain keychain, std::vector<uint256> script_hashes, int64_t keypool_size);

    util::Result<CTxDestination> GetNewDestination(OutputType type) override;
    util::Result<CTxDestination> GetReservedDestination(OutputType type, bool internal, int64_t& index) override;
    void ReturnDestination(int64_t index, bool internal, const CTxDestination& addr) override;
    bool IsMine(const CScript& script) const override;
    bool CheckDecryptionKey(const CKeyingMaterial& master_key) override;
    bool Encrypt(const CKeyingMaterial& master_key, WalletBatch* batch) override;
    bool TopUp(unsigned int size = 0) override;
    std::vector<WalletDestination> MarkUnusedAddresses(const CScript& script) override;
    bool IsHDEnabled() const override { return true; }
    bool CanGetAddresses(bool internal = false) const override;
    bool HavePrivateKeys() const override { return true; }
    bool HaveCryptedKeys() const override;
    unsigned int GetKeyPoolSize() const override;
    int64_t GetTimeFirstKey() const override;
    std::unique_ptr<CKeyMetadata> GetMetadata(const CTxDestination& dest) const override;
    std::unique_ptr<SigningProvider> GetSolvingProvider(const CScript& script) const override;
    bool CanProvide(const CScript& script, SignatureData& sigdata) override { return IsMine(script); }
    bool SignTransaction(CMutableTransaction& tx, const std::map<COutPoint, Coin>& coins, int sighash, std::map<int, bilingual_str>& input_errors) const override;
    std::optional<common::PSBTError> FillPSBT(PartiallySignedTransaction& psbt, const PrecomputedTransactionData& txdata, const common::PSBTFillOptions& options, int* n_signed = nullptr) const override;
    uint256 GetID() const override { return m_id; }
    std::unordered_set<CScript, SaltedSipHasher> GetScriptPubKeys() const override;

    bool IsChange() const;
    //! The master seed, or nullopt if the wallet is locked.
    std::optional<MLDSASeed> GetSeed() const;

private:
    MLDSAScriptPubKeyMan(WalletStorage& storage, const uint256& id, MLDSAKeychain keychain, int64_t keypool_size)
        : ScriptPubKeyMan(storage), m_id{id}, m_keypool_size{keypool_size}, m_keychain{std::move(keychain)} {}

    static uint256 MakeID(bool change, const uint256& first_script_hash);
    static uint256 MakeScriptHash(std::span<const unsigned char> seed, bool change, uint32_t index);
    bool TopUpWithDB(WalletBatch& batch, unsigned int size) EXCLUSIVE_LOCKS_REQUIRED(m_mutex);
    std::optional<MLDSAKey> GetKey(const CScript& script) const EXCLUSIVE_LOCKS_REQUIRED(m_mutex);
    std::optional<MLDSASeed> GetSeedLocked() const EXCLUSIVE_LOCKS_REQUIRED(m_mutex);
    //! Whether the seed belongs to this chain of keys.
    bool IsSeedValid(std::span<const unsigned char> seed) const EXCLUSIVE_LOCKS_REQUIRED(m_mutex);
    void AddScriptHash(const uint256& hash) EXCLUSIVE_LOCKS_REQUIRED(m_mutex);

    mutable RecursiveMutex m_mutex;
    const uint256 m_id;
    const int64_t m_keypool_size;
    MLDSAKeychain m_keychain GUARDED_BY(m_mutex);
    //! Script hash of every key that was made so far; the position is the index of the key.
    std::vector<uint256> m_script_hashes GUARDED_BY(m_mutex);
    std::map<CScript, uint32_t> m_scripts GUARDED_BY(m_mutex);
};

} // namespace wallet

#endif // BITCOIN_WALLET_MLDSA_SPKM_H
