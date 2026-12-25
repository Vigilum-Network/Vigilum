// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <wallet/mldsa_spkm.h>

#include <consensus/token.h>
#include <addresstype.h>
#include <coins.h>
#include <crypto/sha256.h>
#include <hash.h>
#include <policy/policy.h>
#include <psbt.h>
#include <script/interpreter.h>
#include <util/check.h>
#include <util/translation.h>
#include <wallet/crypter.h>
#include <wallet/walletdb.h>

#include <algorithm>
#include <stdexcept>

using common::PSBTError;

namespace wallet {
namespace {
uint256 HashScript(const CScript& script)
{
    uint256 hash;
    CSHA256().Write(script.data(), script.size()).Finalize(hash.begin());
    return hash;
}

CScript ScriptForHash(const uint256& hash) { return GetScriptForDestination(WitnessV0ScriptHash{hash}); }
} // namespace

uint256 MLDSAScriptPubKeyMan::MakeID(bool change, const uint256& first_script_hash)
{
    return (HashWriter{} << std::string{"Vigilum ML-DSA keys"} << change << first_script_hash).GetHash();
}

uint256 MLDSAScriptPubKeyMan::MakeScriptHash(std::span<const unsigned char> seed, bool change, uint32_t index)
{
    const auto key{MLDSAKey::FromSeed(DeriveMLDSASeed(seed, change, index))};
    if (!key) throw std::runtime_error("Could not make an ML-DSA key");
    return HashScript(GetMLDSAScript(key->PublicKey()));
}

std::unique_ptr<MLDSAScriptPubKeyMan> MLDSAScriptPubKeyMan::Create(WalletStorage& storage, WalletBatch& batch, std::span<const unsigned char> seed, bool change, int64_t creation_time, int64_t keypool_size)
{
    MLDSAKeychain keychain;
    keychain.change = change;
    keychain.creation_time = creation_time;
    keychain.secret.assign(seed.begin(), seed.end());
    std::unique_ptr<MLDSAScriptPubKeyMan> spkm{new MLDSAScriptPubKeyMan(storage, MakeID(change, MakeScriptHash(seed, change, 0)), std::move(keychain), keypool_size)};

    if (storage.HasEncryptionKeys()) {
        if (storage.IsLocked()) throw std::runtime_error("The wallet is locked");
        // This also writes the chain of keys.
        if (!storage.WithEncryptionKey([&](const CKeyingMaterial& key) { return spkm->Encrypt(key, &batch); })) throw std::runtime_error("Could not encrypt the master seed");
    }
    LOCK(spkm->m_mutex);
    if (!spkm->TopUpWithDB(batch, 0) || !batch.WriteMLDSAKeychain(spkm->m_id, spkm->m_keychain)) throw std::runtime_error("Could not store the ML-DSA keys");
    storage.UnsetBlankWalletFlag(batch);
    return spkm;
}

std::unique_ptr<MLDSAScriptPubKeyMan> MLDSAScriptPubKeyMan::Load(WalletStorage& storage, const uint256& id, MLDSAKeychain keychain, std::vector<uint256> script_hashes, int64_t keypool_size)
{
    if (script_hashes.empty() || keychain.next_index > script_hashes.size() || MakeID(keychain.change, script_hashes[0]) != id) {
        throw std::runtime_error("The ML-DSA keys in the wallet file are damaged");
    }
    std::unique_ptr<MLDSAScriptPubKeyMan> spkm{new MLDSAScriptPubKeyMan(storage, id, std::move(keychain), keypool_size)};
    LOCK(spkm->m_mutex);
    for (const uint256& hash : script_hashes) spkm->AddScriptHash(hash);
    if (!spkm->m_keychain.encrypted && !spkm->IsSeedValid(spkm->m_keychain.secret)) {
        throw std::runtime_error("The master seed in the wallet file is damaged");
    }
    std::set<CScript> scripts;
    for (const auto& [script, _] : spkm->m_scripts) scripts.insert(script);
    storage.TopUpCallback(scripts, spkm.get());
    return spkm;
}

void MLDSAScriptPubKeyMan::AddScriptHash(const uint256& hash)
{
    m_scripts.emplace(ScriptForHash(hash), m_script_hashes.size());
    m_script_hashes.push_back(hash);
}

bool MLDSAScriptPubKeyMan::IsSeedValid(std::span<const unsigned char> seed) const
{
    return seed.size() == mldsa::SEED_SIZE && MakeID(m_keychain.change, MakeScriptHash(seed, m_keychain.change, 0)) == m_id;
}

std::optional<MLDSASeed> MLDSAScriptPubKeyMan::GetSeedLocked() const
{
    if (!m_keychain.encrypted) return m_keychain.secret;
    if (m_storage.IsLocked()) return std::nullopt;
    MLDSASeed seed;
    const bool ok{m_storage.WithEncryptionKey([&](const CKeyingMaterial& key) { return DecryptSecret(key, m_keychain.secret, m_id, seed); })};
    if (!ok || seed.size() != mldsa::SEED_SIZE) return std::nullopt;
    return seed;
}

std::optional<MLDSASeed> MLDSAScriptPubKeyMan::GetSeed() const
{
    LOCK(m_mutex);
    return GetSeedLocked();
}

bool MLDSAScriptPubKeyMan::IsChange() const
{
    LOCK(m_mutex);
    return m_keychain.change;
}

bool MLDSAScriptPubKeyMan::CheckDecryptionKey(const CKeyingMaterial& master_key)
{
    LOCK(m_mutex);
    MLDSASeed seed;
    return m_keychain.encrypted && DecryptSecret(master_key, m_keychain.secret, m_id, seed) && IsSeedValid(seed);
}

bool MLDSAScriptPubKeyMan::Encrypt(const CKeyingMaterial& master_key, WalletBatch* batch)
{
    LOCK(m_mutex);
    if (m_keychain.encrypted) return false;
    std::vector<unsigned char> encrypted;
    if (!EncryptSecret(master_key, m_keychain.secret, m_id, encrypted)) return false;
    m_keychain.secret.assign(encrypted.begin(), encrypted.end());
    m_keychain.encrypted = true;
    return batch->WriteMLDSAKeychain(m_id, m_keychain);
}

bool MLDSAScriptPubKeyMan::TopUp(unsigned int size)
{
    LOCK(m_mutex);
    WalletBatch batch{m_storage.GetDatabase()};
    if (!batch.TxnBegin()) return false;
    if (!TopUpWithDB(batch, size)) {
        batch.TxnAbort();
        return false;
    }
    return batch.TxnCommit();
}

bool MLDSAScriptPubKeyMan::TopUpWithDB(WalletBatch& batch, unsigned int size)
{
    const size_t target{size_t{m_keychain.next_index} + std::max<size_t>(1, size > 0 ? size : m_keypool_size)};
    if (m_script_hashes.size() >= target) return true;
    const auto seed{GetSeedLocked()};
    if (!seed) return false;

    std::set<CScript> new_scripts;
    while (m_script_hashes.size() < target) {
        const uint32_t index = m_script_hashes.size();
        const uint256 hash{MakeScriptHash(*seed, m_keychain.change, index)};
        if (!batch.WriteMLDSAScript(m_id, index, hash)) throw std::runtime_error("Could not store new addresses in the wallet file");
        AddScriptHash(hash);
        new_scripts.insert(ScriptForHash(hash));
    }
    m_storage.TopUpCallback(new_scripts, this);
    NotifyCanGetAddressesChanged();
    return true;
}

util::Result<CTxDestination> MLDSAScriptPubKeyMan::GetNewDestination(OutputType type)
{
    if (type != OutputType::BECH32) return util::Error{_("Vigilum has only one type of address")};
    LOCK(m_mutex);
    TopUp();
    if (m_keychain.next_index >= m_script_hashes.size()) return util::Error{_("Error: Keypool ran out, please call keypoolrefill first")};
    const CTxDestination dest{WitnessV0ScriptHash{m_script_hashes[m_keychain.next_index]}};
    ++m_keychain.next_index;
    if (!WalletBatch{m_storage.GetDatabase()}.WriteMLDSAKeychain(m_id, m_keychain)) {
        --m_keychain.next_index;
        return util::Error{_("Error: could not write to the wallet file")};
    }
    return dest;
}

util::Result<CTxDestination> MLDSAScriptPubKeyMan::GetReservedDestination(OutputType type, bool internal, int64_t& index)
{
    LOCK(m_mutex);
    auto dest{GetNewDestination(type)};
    index = int64_t{m_keychain.next_index} - 1;
    return dest;
}

void MLDSAScriptPubKeyMan::ReturnDestination(int64_t index, bool internal, const CTxDestination& addr)
{
    LOCK(m_mutex);
    // Only possible for the address that was given out last.
    if (index < 0 || int64_t{m_keychain.next_index} - 1 != index) return;
    --m_keychain.next_index;
    WalletBatch{m_storage.GetDatabase()}.WriteMLDSAKeychain(m_id, m_keychain);
}

std::vector<WalletDestination> MLDSAScriptPubKeyMan::MarkUnusedAddresses(const CScript& script)
{
    LOCK(m_mutex);
    std::vector<WalletDestination> result;
    const auto it{m_scripts.find(Consensus::WithoutToken(script))};
    if (it == m_scripts.end()) return result;
    if (it->second >= m_keychain.next_index) {
        while (m_keychain.next_index <= it->second) {
            result.push_back({WitnessV0ScriptHash{m_script_hashes[m_keychain.next_index]}, std::nullopt});
            ++m_keychain.next_index;
        }
        WalletBatch{m_storage.GetDatabase()}.WriteMLDSAKeychain(m_id, m_keychain);
    }
    if (!TopUp()) WalletLogPrintf("Could not make new addresses in advance, because the wallet is locked\n");
    return result;
}

bool MLDSAScriptPubKeyMan::IsMine(const CScript& script) const
{
    LOCK(m_mutex);
    return m_scripts.contains(Consensus::WithoutToken(script));
}

bool MLDSAScriptPubKeyMan::CanGetAddresses(bool internal) const
{
    LOCK(m_mutex);
    return m_keychain.next_index < m_script_hashes.size() || !m_keychain.encrypted || !m_storage.IsLocked();
}

bool MLDSAScriptPubKeyMan::HaveCryptedKeys() const
{
    LOCK(m_mutex);
    return m_keychain.encrypted;
}

unsigned int MLDSAScriptPubKeyMan::GetKeyPoolSize() const
{
    LOCK(m_mutex);
    return m_script_hashes.size() - m_keychain.next_index;
}

int64_t MLDSAScriptPubKeyMan::GetTimeFirstKey() const
{
    LOCK(m_mutex);
    return m_keychain.creation_time;
}

std::unique_ptr<CKeyMetadata> MLDSAScriptPubKeyMan::GetMetadata(const CTxDestination& dest) const
{
    LOCK(m_mutex);
    if (!m_scripts.contains(GetScriptForDestination(dest))) return nullptr;
    auto meta{std::make_unique<CKeyMetadata>()};
    meta->nCreateTime = m_keychain.creation_time;
    return meta;
}

std::unique_ptr<SigningProvider> MLDSAScriptPubKeyMan::GetSolvingProvider(const CScript& script) const
{
    // Bitcoin's signing code cannot use these keys. An empty provider only says that this script is ours.
    if (!IsMine(script)) return nullptr;
    return std::make_unique<FlatSigningProvider>();
}

std::unordered_set<CScript, SaltedSipHasher> MLDSAScriptPubKeyMan::GetScriptPubKeys() const
{
    LOCK(m_mutex);
    std::unordered_set<CScript, SaltedSipHasher> scripts;
    for (const auto& [script, _] : m_scripts) scripts.insert(script);
    return scripts;
}

std::optional<MLDSAKey> MLDSAScriptPubKeyMan::GetKey(const CScript& script) const
{
    const auto it{m_scripts.find(Consensus::WithoutToken(script))};
    if (it == m_scripts.end()) return std::nullopt;
    const auto seed{GetSeedLocked()};
    if (!seed) return std::nullopt;
    auto key{MLDSAKey::FromSeed(DeriveMLDSASeed(*seed, m_keychain.change, it->second))};
    if (!key || ScriptForHash(HashScript(GetMLDSAScript(key->PublicKey()))) != it->first) return std::nullopt;
    return key;
}

bool MLDSAScriptPubKeyMan::SignTransaction(CMutableTransaction& tx, const std::map<COutPoint, Coin>& coins, int sighash, std::map<int, bilingual_str>& input_errors) const
{
    // A signature covers the amounts and scripts of all inputs, so all of them have to be known.
    std::vector<CTxOut> spent;
    for (unsigned int i{0}; i < tx.vin.size(); ++i) {
        const auto coin{coins.find(tx.vin[i].prevout)};
        if (coin == coins.end() || coin->second.IsSpent()) {
            input_errors[i] = _("Input not found or already spent");
            return false;
        }
        spent.push_back(coin->second.out);
    }
    PrecomputedTransactionData txdata;
    txdata.Init(tx, std::move(spent), /*force=*/true);

    LOCK(m_mutex);
    bool complete{true};
    for (unsigned int i{0}; i < tx.vin.size(); ++i) {
        const CTxOut& out{txdata.m_spent_outputs[i]};
        const auto is_signed{[&] {
            return VerifyScript(tx.vin[i].scriptSig, out.scriptPubKey, &tx.vin[i].scriptWitness, StandardScriptVerifyFlags(),
                                MutableTransactionSignatureChecker{&tx, i, out.nValue, txdata, MissingDataBehavior::FAIL});
        }};
        if (!is_signed()) {
            if (const auto key{GetKey(out.scriptPubKey)}) (void)SignMLDSAInput(tx, i, *key, txdata, sighash);
            if (!is_signed()) {
                input_errors[i] = _("Unable to sign input, the key is not in this wallet or the wallet is locked");
                complete = false;
                continue;
            }
        }
        input_errors.erase(i);
    }
    return complete;
}

std::optional<PSBTError> MLDSAScriptPubKeyMan::FillPSBT(PartiallySignedTransaction& psbt, const PrecomputedTransactionData& txdata, const common::PSBTFillOptions& options, int* n_signed) const
{
    if (n_signed) *n_signed = 0;
    std::optional<CMutableTransaction> tx{psbt.GetUnsignedTx()};
    if (!tx) return PSBTError::INVALID_TX;

    LOCK(m_mutex);
    for (unsigned int i{0}; i < psbt.inputs.size(); ++i) {
        PSBTInput& input{psbt.inputs[i]};
        CTxOut utxo;
        if (PSBTInputSigned(input) || !input.GetUTXO(utxo) || !m_scripts.contains(Consensus::WithoutToken(utxo.scriptPubKey))) continue;
        if (options.sign) {
            const int sighash{options.sighash_type.value_or(input.sighash_type.value_or(SIGHASH_DEFAULT))};
            if (input.sighash_type && *input.sighash_type != sighash) return PSBTError::SIGHASH_MISMATCH;
            const auto key{GetKey(utxo.scriptPubKey)};
            if (!key || !SignMLDSAInput(*tx, i, *key, txdata, sighash)) continue;
            // There is one signature for one key, so the input is complete at once.
            input.final_script_witness = tx->vin[i].scriptWitness;
        }
        if (n_signed) ++*n_signed;
    }
    return {};
}

} // namespace wallet
