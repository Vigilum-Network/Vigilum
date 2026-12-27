// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <mldsakey.h>

#include <addresstype.h>
#include <coins.h>
#include <consensus/mldsa_rules.h>
#include <consensus/token.h>
#include <consensus/tx_verify.h>
#include <consensus/validation.h>
#include <key.h>
#include <key_io.h>
#include <policy/policy.h>
#include <primitives/transaction.h>
#include <script/interpreter.h>
#include <script/script_error.h>
#include <script/sigcache.h>
#include <script/sign.h>
#include <script/signingprovider.h>
#include <test/data/mldsa44_acvp.json.h>
#include <test/util/json.h>
#include <test/util/setup_common.h>
#include <util/strencodings.h>
#include <util/translation.h>

#include <boost/test/unit_test.hpp>

#include <functional>

namespace {
using valtype = std::vector<unsigned char>;

struct MLDSASetup : public BasicTestingSetup {
    // Vigilum's rules are on for the main network.
    MLDSASetup() : BasicTestingSetup{ChainType::MAIN, {.mldsa = true}} { BOOST_REQUIRE(Consensus::g_mldsa_rules); }

    MLDSAKey Key(uint32_t index) { return *Assert(MLDSAKey::FromSeed(DeriveMLDSASeed(valtype(32, 7), false, index))); }
};

CScript PayTo(const CScript& script) { return GetScriptForDestination(WitnessV0ScriptHash{script}); }

//! A transaction that spends one output of 1 VGLM for each script.
struct Spend {
    CMutableTransaction tx;
    std::vector<CTxOut> spent;

    explicit Spend(const std::vector<CScript>& script_pub_keys)
    {
        tx.version = 2;
        for (const CScript& script : script_pub_keys) {
            tx.vin.emplace_back(COutPoint{Txid::FromUint256(uint256{1}), static_cast<uint32_t>(tx.vin.size())});
            spent.emplace_back(COIN, script);
        }
        tx.vout.emplace_back(COIN / 2, PayTo(CScript{} << OP_1));
        tx.vout.emplace_back(COIN / 4, PayTo(CScript{} << OP_2));
    }

    PrecomputedTransactionData Data() const
    {
        PrecomputedTransactionData data;
        data.Init(tx, std::vector<CTxOut>{spent}, /*force=*/true);
        return data;
    }

    ScriptError Verify(unsigned int input = 0) const
    {
        const PrecomputedTransactionData data{Data()};
        ScriptError error;
        const bool ok{VerifyScript(tx.vin[input].scriptSig, spent[input].scriptPubKey, &tx.vin[input].scriptWitness, SCRIPT_VERIFY_P2SH | SCRIPT_VERIFY_WITNESS | SCRIPT_VERIFY_TAPROOT | SCRIPT_VERIFY_CHECKLOCKTIMEVERIFY | SCRIPT_VERIFY_CHECKSEQUENCEVERIFY | SCRIPT_VERIFY_MLDSA,
                                   MutableTransactionSignatureChecker{&tx, input, spent[input].nValue, data, MissingDataBehavior::FAIL}, &error)};
        BOOST_CHECK_EQUAL(ok, error == SCRIPT_ERR_OK);
        return error;
    }

    //! Sign for a script other than <key> OP_CHECKSIG.
    valtype Sign(const MLDSAKey& key, const CScript& script, uint8_t hash_type = 0, unsigned int input = 0) const
    {
        ScriptExecutionData execdata;
        execdata.m_annex_init = execdata.m_tapleaf_hash_init = execdata.m_codeseparator_pos_init = true;
        execdata.m_annex_present = false;
        execdata.m_tapleaf_hash = ComputeTapleafHash(TAPROOT_LEAF_TAPSCRIPT, script);
        execdata.m_codeseparator_pos = 0xFFFFFFFF;
        uint256 hash;
        BOOST_REQUIRE(SignatureHashSchnorr(hash, execdata, tx, input, hash_type, SigVersion::MLDSA, Data(), MissingDataBehavior::FAIL));
        valtype sig{key.Sign(hash, mldsa::TX_CONTEXT)};
        BOOST_REQUIRE_EQUAL(sig.size(), mldsa::SIGNATURE_SIZE);
        if (hash_type) sig.push_back(hash_type);
        return sig;
    }

    void SetWitness(std::vector<valtype> stack, const CScript& script)
    {
        stack.emplace_back(script.begin(), script.end());
        tx.vin[0].scriptWitness.stack = std::move(stack);
    }
};
} // namespace

BOOST_FIXTURE_TEST_SUITE(vigilum_mldsa_tests, MLDSASetup)

BOOST_AUTO_TEST_CASE(nist_vectors)
{
    const UniValue file{read_json(json_tests::mldsa44_acvp)};
    const UniValue& data{file[0]};
    const auto hex{[](const UniValue& test, size_t i) { return ParseHex(test[i].get_str()); }};
    BOOST_CHECK_EQUAL(data["keygen"].size(), 25U);
    for (const UniValue& test : data["keygen"].getValues()) {
        valtype pub(mldsa::PUBLIC_KEY_SIZE), secret(mldsa::SECRET_KEY_SIZE);
        const valtype seed{hex(test, 0)};
        BOOST_CHECK(mldsa::MakeKey(std::span{pub}.first<mldsa::PUBLIC_KEY_SIZE>(), std::span{secret}.first<mldsa::SECRET_KEY_SIZE>(), std::span{seed}.first<mldsa::SEED_SIZE>()));
        BOOST_CHECK(pub == hex(test, 1));
        BOOST_CHECK(secret == hex(test, 2));
    }
    BOOST_CHECK_EQUAL(data["sign"].size(), 30U);
    for (const UniValue& test : data["sign"].getValues()) {
        valtype sig(mldsa::SIGNATURE_SIZE);
        const valtype secret{hex(test, 0)}, message{hex(test, 1)}, context{hex(test, 2)}, randomness{hex(test, 3)};
        BOOST_CHECK(mldsa::Sign(std::span{sig}.first<mldsa::SIGNATURE_SIZE>(), message, context, std::span{randomness}.first<mldsa::RANDOMNESS_SIZE>(), std::span{secret}.first<mldsa::SECRET_KEY_SIZE>()));
        BOOST_CHECK(sig == hex(test, 4));
    }
    BOOST_CHECK_EQUAL(data["verify"].size(), 15U);
    for (const UniValue& test : data["verify"].getValues()) {
        const valtype pub{hex(test, 0)}, message{hex(test, 1)}, context{hex(test, 2)}, sig{hex(test, 3)};
        BOOST_REQUIRE_EQUAL(sig.size(), mldsa::SIGNATURE_SIZE);
        BOOST_CHECK_EQUAL(mldsa::Verify(std::span{sig}.first<mldsa::SIGNATURE_SIZE>(), message, context, std::span{pub}.first<mldsa::PUBLIC_KEY_SIZE>()), test[4].get_bool());
    }
}

BOOST_AUTO_TEST_CASE(sign_and_verify)
{
    const MLDSAKey key{Key(0)};
    const valtype message(32, 1);
    const valtype sig{key.Sign(message, mldsa::TX_CONTEXT)};
    const auto verify{[&](const valtype& s, const valtype& m, std::span<const unsigned char> context, const valtype& pub) {
        return mldsa::Verify(std::span{s}.first<mldsa::SIGNATURE_SIZE>(), m, context, std::span{pub}.first<mldsa::PUBLIC_KEY_SIZE>());
    }};
    BOOST_CHECK(verify(sig, message, mldsa::TX_CONTEXT, key.PublicKey()));
    // Signing uses fresh randomness.
    BOOST_CHECK(sig != key.Sign(message, mldsa::TX_CONTEXT));
    // A signature of a message is never one of a transaction, and the other way around.
    BOOST_CHECK(!verify(sig, message, mldsa::MESSAGE_CONTEXT, key.PublicKey()));
    const valtype other{key.Sign(message, mldsa::MESSAGE_CONTEXT)};
    BOOST_CHECK(verify(other, message, mldsa::MESSAGE_CONTEXT, key.PublicKey()) && !verify(other, message, mldsa::TX_CONTEXT, key.PublicKey()));
    BOOST_CHECK(!verify(sig, valtype(32, 2), mldsa::TX_CONTEXT, key.PublicKey()));
    BOOST_CHECK(!verify(sig, message, {}, key.PublicKey()));
    BOOST_CHECK(!verify(sig, message, mldsa::TX_CONTEXT, Key(1).PublicKey()));
    for (int i{0}; i < 500; ++i) {
        valtype changed{sig};
        changed[m_rng.randrange(changed.size())] ^= 1 << m_rng.randrange(8);
        BOOST_CHECK(!verify(changed, message, mldsa::TX_CONTEXT, key.PublicKey()));
    }
    BOOST_CHECK(!MLDSAKey::FromSeed(valtype(31)));
}

BOOST_AUTO_TEST_CASE(spend_and_commitments)
{
    const MLDSAKey key{Key(0)};
    const CScript script{GetMLDSAScript(key.PublicKey())};
    for (const uint8_t hash_type : {0, 1, 2, 3, 0x81, 0x82, 0x83}) {
        Spend spend{{PayTo(script), PayTo(GetMLDSAScript(Key(1).PublicKey()))}};
        BOOST_REQUIRE(SignMLDSAInput(spend.tx, 0, key, spend.Data(), hash_type));
        BOOST_CHECK_EQUAL(::GetSerializeSize(spend.tx.vin[0].scriptWitness.stack), GetMLDSAWitnessSize(hash_type));
        BOOST_CHECK_EQUAL(spend.Verify(), SCRIPT_ERR_OK);

        const auto changed{[&](const std::function<void(Spend&)>& change) {
            Spend copy{spend};
            change(copy);
            return copy.Verify();
        }};
        const bool any{(hash_type & 0x80) != 0};
        const int outputs{hash_type & 3};
        const auto expect{[](bool committed) { return committed ? SCRIPT_ERR_MLDSA_SIG : SCRIPT_ERR_OK; }};
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.version = 3; }), SCRIPT_ERR_MLDSA_SIG);
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.nLockTime = 3; }), SCRIPT_ERR_MLDSA_SIG);
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.vin[0].prevout.n = 9; }), SCRIPT_ERR_MLDSA_SIG);
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.vin[0].nSequence = 9; }), SCRIPT_ERR_MLDSA_SIG);
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.spent[0].nValue += 1; }), SCRIPT_ERR_MLDSA_SIG);
        // The amounts of the other inputs count too, so a server cannot lie about them.
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.spent[1].nValue += 1; }), expect(!any));
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.spent[1].scriptPubKey = PayTo(CScript{}); }), expect(!any));
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.vin[1].prevout.n = 9; }), expect(!any));
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.vin[1].nSequence = 9; }), expect(!any));
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.vout[0].nValue += 1; }), expect(outputs != 2));
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.vout[1].nValue += 1; }), expect(outputs < 2));
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.vin[0].scriptWitness.stack[0].push_back(0); }), hash_type ? SCRIPT_ERR_PUSH_SIZE : SCRIPT_ERR_MLDSA_SIG_HASHTYPE);
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.vin[0].scriptWitness.stack[0].resize(2420); s.tx.vin[0].scriptWitness.stack[0].push_back(4); }), SCRIPT_ERR_MLDSA_SIG_HASHTYPE);
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.vin[0].scriptWitness.stack[0].resize(2419); }), SCRIPT_ERR_MLDSA_SIG_SIZE);
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.vin[0].scriptWitness.stack[0].clear(); }), SCRIPT_ERR_EVAL_FALSE);
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.vin[0].scriptWitness.stack.insert(s.tx.vin[0].scriptWitness.stack.begin(), valtype{1}); }), SCRIPT_ERR_CLEANSTACK);
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.vin[0].scriptWitness.SetNull(); }), SCRIPT_ERR_WITNESS_PROGRAM_WITNESS_EMPTY);
        BOOST_CHECK_EQUAL(changed([](Spend& s) { s.tx.vin[0].scriptSig << OP_1; }), SCRIPT_ERR_WITNESS_MALLEATED);
        BOOST_CHECK_EQUAL(changed([&](Spend& s) { (void)SignMLDSAInput(s.tx, 0, Key(1), s.Data()); }), SCRIPT_ERR_WITNESS_PROGRAM_MISMATCH);
    }
}

BOOST_AUTO_TEST_CASE(old_paths_are_closed)
{
    const CKey ec{GenerateRandomKey()};
    const CPubKey pub{ec.GetPubKey()};
    const CScript p2pk{GetScriptForRawPubKey(pub)};
    const std::vector<CScript> old_types{
        p2pk,
        GetScriptForDestination(PKHash{pub}),
        GetScriptForMultisig(1, {pub}),
        GetScriptForDestination(ScriptHash{p2pk}),
        GetScriptForDestination(ScriptHash{PayTo(p2pk)}),
        GetScriptForDestination(WitnessV0KeyHash{pub}),
        GetScriptForDestination(WitnessV1Taproot{XOnlyPubKey{pub}}),
        GetScriptForDestination(PayToAnchor{}),
        CScript{} << OP_2 << valtype(32, 1),
        CScript{} << OP_16 << valtype(40, 1),
        CScript{} << OP_TRUE,
        CScript{},
    };
    for (const CScript& type : old_types) {
        Spend spend{{type}};
        const auto closed{[&] { BOOST_CHECK_EQUAL(spend.Verify(), SCRIPT_ERR_MLDSA_OUTPUT_TYPE); }};
        closed();
        const auto old_flags{STANDARD_SCRIPT_VERIFY_FLAGS & ~SCRIPT_VERIFY_DISCOURAGE_UPGRADABLE_WITNESS_PROGRAM};
        // Make a signature that Bitcoin accepts, where there is one. Vigilum refuses it.
        FlatSigningProvider provider;
        provider.keys[pub.GetID()] = ec;
        provider.pubkeys[pub.GetID()] = pub;
        for (const CScript& script : {p2pk, PayTo(p2pk)}) provider.scripts[CScriptID{script}] = script;
        std::map<COutPoint, Coin> coins{{spend.tx.vin[0].prevout, Coin{spend.spent[0], 1, false}}};
        std::map<int, bilingual_str> errors;
        Consensus::g_mldsa_rules = false;
        (void)SignTransaction(spend.tx, &provider, coins, {.sighash_type = SIGHASH_ALL}, errors);
        Consensus::g_mldsa_rules = true;
        const PrecomputedTransactionData data{spend.Data()};
        const bool bitcoin_accepts{VerifyScript(spend.tx.vin[0].scriptSig, type, &spend.tx.vin[0].scriptWitness, old_flags, MutableTransactionSignatureChecker{&spend.tx, 0, COIN, data, MissingDataBehavior::FAIL})};
        if (type != old_types[6] && !type.empty()) BOOST_CHECK(bitcoin_accepts);
        closed();

        // Paying to these types is not possible either.
        CMutableTransaction pay;
        pay.vout.emplace_back(COIN, type);
        BOOST_CHECK(!Consensus::CheckOutputTypes(CTransaction{pay}));
    }

    // Bitcoin's keys, signatures and multisig in a script with a hash.
    Spend spend{{PayTo(p2pk)}};
    spend.SetWitness({valtype(71, 0x30)}, p2pk);
    BOOST_CHECK_EQUAL(spend.Verify(), SCRIPT_ERR_MLDSA_PUBKEY_SIZE);
    spend.SetWitness({valtype(64, 1)}, p2pk);
    BOOST_CHECK_EQUAL(spend.Verify(), SCRIPT_ERR_MLDSA_PUBKEY_SIZE);
    for (const size_t size : {0, 32, 33, 65, 1311, 1313, 1952}) {
        const CScript script{CScript{} << valtype(size, 2) << OP_CHECKSIG};
        Spend other{{PayTo(script)}};
        for (const size_t sig : {0, 64, 71, 2420}) {
            other.SetWitness({valtype(sig, 1)}, script);
            BOOST_CHECK_EQUAL(other.Verify(), SCRIPT_ERR_MLDSA_PUBKEY_SIZE);
        }
    }
    const CScript multisig{GetScriptForMultisig(1, {pub})};
    Spend multi{{PayTo(multisig)}};
    multi.SetWitness({{}, valtype(71, 0x30)}, multisig);
    BOOST_CHECK_EQUAL(multi.Verify(), SCRIPT_ERR_TAPSCRIPT_CHECKMULTISIG);

    CMutableTransaction pay;
    pay.vout.emplace_back(COIN, PayTo(p2pk));
    pay.vout.emplace_back(0, CScript{} << OP_RETURN << valtype(80));
    BOOST_CHECK(Consensus::CheckOutputTypes(CTransaction{pay}));
    // Coins cannot be burned in an output with data.
    pay.vout[1].nValue = 1;
    BOOST_CHECK(!Consensus::CheckOutputTypes(CTransaction{pay}));

    // Addresses
    std::string error;
    BOOST_CHECK(IsValidDestination(DecodeDestination(EncodeDestination(WitnessV0ScriptHash{p2pk}))));
    for (const CTxDestination& dest : std::vector<CTxDestination>{PKHash{pub}, ScriptHash{p2pk}, WitnessV0KeyHash{pub}, WitnessV1Taproot{XOnlyPubKey{pub}}, WitnessUnknown{2, valtype(32)}}) {
        BOOST_CHECK(!IsValidDestination(DecodeDestination(EncodeDestination(dest), error, nullptr)));
        BOOST_CHECK(!error.empty());
    }
}

BOOST_AUTO_TEST_CASE(scripts)
{
    // 2 of 3
    const std::vector<MLDSAKey> keys{Key(0), Key(1), Key(2)};
    const CScript multisig{CScript{} << keys[0].PublicKey() << OP_CHECKSIG << keys[1].PublicKey() << OP_CHECKSIGADD << keys[2].PublicKey() << OP_CHECKSIGADD << OP_2 << OP_NUMEQUAL};
    Spend spend{{PayTo(multisig)}};
    const auto sign{[&](int i) { return spend.Sign(keys[i], multisig); }};
    spend.SetWitness({sign(2), {}, sign(0)}, multisig);
    BOOST_CHECK_EQUAL(spend.Verify(), SCRIPT_ERR_OK);
    spend.SetWitness({{}, sign(1), sign(0)}, multisig);
    BOOST_CHECK_EQUAL(spend.Verify(), SCRIPT_ERR_OK);
    spend.SetWitness({{}, {}, sign(0)}, multisig);
    BOOST_CHECK_EQUAL(spend.Verify(), SCRIPT_ERR_EVAL_FALSE);
    spend.SetWitness({sign(2), sign(1), sign(0)}, multisig);
    BOOST_CHECK_EQUAL(spend.Verify(), SCRIPT_ERR_EVAL_FALSE);
    spend.SetWitness({sign(1), {}, sign(0)}, multisig);
    BOOST_CHECK_EQUAL(spend.Verify(), SCRIPT_ERR_MLDSA_SIG);
    // A signature for one script is not valid for another script with the same key.
    const CScript other{GetMLDSAScript(keys[0].PublicKey())};
    Spend single{{PayTo(other)}};
    single.SetWitness({single.Sign(keys[0], multisig)}, other);
    BOOST_CHECK_EQUAL(single.Verify(), SCRIPT_ERR_MLDSA_SIG);

    // Hash and time lock, as in an atomic swap.
    const valtype secret(32, 9);
    valtype hash(32);
    CSHA256().Write(secret.data(), secret.size()).Finalize(hash.data());
    const CScript swap{CScript{} << OP_IF << OP_SHA256 << hash << OP_EQUALVERIFY << keys[0].PublicKey() << OP_ELSE << 100 << OP_CHECKLOCKTIMEVERIFY << OP_DROP << keys[1].PublicKey() << OP_ENDIF << OP_CHECKSIG};
    Spend htlc{{PayTo(swap)}};
    htlc.tx.vin[0].nSequence = 0;
    htlc.SetWitness({htlc.Sign(keys[0], swap), secret, {1}}, swap);
    BOOST_CHECK_EQUAL(htlc.Verify(), SCRIPT_ERR_OK);
    htlc.SetWitness({htlc.Sign(keys[0], swap), valtype(32), {1}}, swap);
    BOOST_CHECK_EQUAL(htlc.Verify(), SCRIPT_ERR_EQUALVERIFY);
    htlc.SetWitness({htlc.Sign(keys[0], swap), secret, {2}}, swap);
    BOOST_CHECK_EQUAL(htlc.Verify(), SCRIPT_ERR_TAPSCRIPT_MINIMALIF);
    htlc.SetWitness({htlc.Sign(keys[1], swap), {}}, swap);
    BOOST_CHECK_EQUAL(htlc.Verify(), SCRIPT_ERR_UNSATISFIED_LOCKTIME);
    htlc.tx.nLockTime = 100;
    htlc.SetWitness({htlc.Sign(keys[1], swap), {}}, swap);
    BOOST_CHECK_EQUAL(htlc.Verify(), SCRIPT_ERR_OK);

    // Every check has to be paid for with bytes, so a small transaction cannot ask for many checks.
    CScript many{CScript{} << keys[0].PublicKey()};
    for (int i{0}; i < 20; ++i) many << OP_2DUP << OP_CHECKSIGVERIFY;
    many << OP_CHECKSIG;
    Spend costly{{PayTo(many)}};
    costly.SetWitness({costly.Sign(keys[0], many)}, many);
    BOOST_CHECK_EQUAL(costly.Verify(), SCRIPT_ERR_TAPSCRIPT_VALIDATION_WEIGHT);

    // Limits for sizes
    const CScript drop{CScript{} << OP_DROP << OP_1};
    Spend big{{PayTo(drop)}};
    big.SetWitness({valtype(2421)}, drop);
    BOOST_CHECK_EQUAL(big.Verify(), SCRIPT_ERR_OK);
    big.SetWitness({valtype(2422)}, drop);
    BOOST_CHECK_EQUAL(big.Verify(), SCRIPT_ERR_PUSH_SIZE);
    CScript large{CScript{} << OP_1};
    for (int i{0}; i < 5; ++i) large << valtype(2000) << OP_DROP;
    Spend too_large{{PayTo(large)}};
    too_large.SetWitness({}, large);
    BOOST_CHECK_EQUAL(too_large.Verify(), SCRIPT_ERR_SCRIPT_SIZE);
}

//! What a payment channel needs, as in Lightning: two owners, a penalty for an old state, and payments with a secret.
//! This does not make channels. It shows that the scripts of today are enough to build them later.
BOOST_AUTO_TEST_CASE(channel_building_blocks)
{
    const MLDSAKey alice{Key(1)}, bob{Key(2)}, stranger{Key(3)}, penalty{Key(4)};

    // The money of the channel: both must sign.
    const CScript both{CScript{} << alice.PublicKey() << OP_CHECKSIG << bob.PublicKey() << OP_CHECKSIGADD << OP_2 << OP_NUMEQUAL};
    Spend close{{PayTo(both)}};
    close.SetWitness({close.Sign(bob, both), close.Sign(alice, both)}, both);
    BOOST_CHECK_EQUAL(close.Verify(), SCRIPT_ERR_OK);
    CCoinsViewCache coins{&CoinsViewEmpty::Get()};
    coins.AddCoin(close.tx.vin[0].prevout, Coin{close.spent[0], 1, false}, false);
    BOOST_CHECK(IsWitnessStandard(CTransaction{close.tx}, coins)); // nodes relay it
    // The id does not change with the signatures, so both can sign how to get out before the money goes in.
    const Txid id{close.tx.GetHash()};
    close.SetWitness({valtype{}, close.Sign(alice, both)}, both);
    BOOST_CHECK(id == close.tx.GetHash());
    BOOST_CHECK(close.Verify() != SCRIPT_ERR_OK);
    close.SetWitness({close.Sign(stranger, both), close.Sign(alice, both)}, both);
    BOOST_CHECK(close.Verify() != SCRIPT_ERR_OK);

    // Alice can leave alone, but has to wait. If she used an old state, Bob has the key for the penalty and takes all.
    const int64_t wait{2160}; // half a day
    const CScript leave{CScript{} << OP_IF << penalty.PublicKey() << OP_ELSE << wait << OP_CHECKSEQUENCEVERIFY << OP_DROP << alice.PublicKey() << OP_ENDIF << OP_CHECKSIG};
    Spend later{{PayTo(leave)}};
    later.tx.vin[0].nSequence = wait;
    later.SetWitness({later.Sign(alice, leave), {}}, leave);
    BOOST_CHECK_EQUAL(later.Verify(), SCRIPT_ERR_OK);
    later.tx.vin[0].nSequence = wait - 1;
    later.SetWitness({later.Sign(alice, leave), {}}, leave);
    BOOST_CHECK_EQUAL(later.Verify(), SCRIPT_ERR_UNSATISFIED_LOCKTIME);
    later.SetWitness({later.Sign(penalty, leave), {1}}, leave);
    BOOST_CHECK_EQUAL(later.Verify(), SCRIPT_ERR_OK);
    later.SetWitness({later.Sign(alice, leave), {1}}, leave);
    BOOST_CHECK(later.Verify() != SCRIPT_ERR_OK);

    // A payment through others: Bob needs the secret, or Alice gets it back after a certain block.
    const valtype secret(32, 0x5a);
    uint256 hash;
    CSHA256().Write(secret.data(), secret.size()).Finalize(hash.begin());
    const int64_t end{5000};
    const CScript payment{CScript{} << OP_IF << OP_SHA256 << ToByteVector(hash) << OP_EQUALVERIFY << bob.PublicKey()
                                    << OP_ELSE << end << OP_CHECKLOCKTIMEVERIFY << OP_DROP << alice.PublicKey() << OP_ENDIF << OP_CHECKSIG};
    Spend pay{{PayTo(payment)}};
    pay.SetWitness({pay.Sign(bob, payment), secret, {1}}, payment);
    BOOST_CHECK_EQUAL(pay.Verify(), SCRIPT_ERR_OK);
    pay.SetWitness({pay.Sign(bob, payment), valtype(32, 0x5b), {1}}, payment);
    BOOST_CHECK_EQUAL(pay.Verify(), SCRIPT_ERR_EQUALVERIFY);
    pay.tx.vin[0].nSequence = 0;
    pay.tx.nLockTime = end;
    pay.SetWitness({pay.Sign(alice, payment), {}}, payment);
    BOOST_CHECK_EQUAL(pay.Verify(), SCRIPT_ERR_OK);
    pay.tx.nLockTime = end - 1;
    pay.SetWitness({pay.Sign(alice, payment), {}}, payment);
    BOOST_CHECK_EQUAL(pay.Verify(), SCRIPT_ERR_UNSATISFIED_LOCKTIME);

    // The same locks work for tokens.
    Spend tokens{{Consensus::MakeTokenScript({uint256{7}, 1000}, PayTo(both))}};
    tokens.SetWitness({tokens.Sign(bob, both), tokens.Sign(alice, both)}, both);
    BOOST_CHECK_EQUAL(tokens.Verify(), SCRIPT_ERR_OK);
    // A signature is only good for this amount of tokens.
    tokens.spent[0].scriptPubKey = Consensus::MakeTokenScript({uint256{7}, 1001}, PayTo(both));
    BOOST_CHECK(tokens.Verify() != SCRIPT_ERR_OK);
}

BOOST_AUTO_TEST_CASE(sizes_and_weight)
{
    const MLDSAKey key{Key(0)};
    Spend spend{{PayTo(GetMLDSAScript(key.PublicKey()))}};
    BOOST_REQUIRE(SignMLDSAInput(spend.tx, 0, key, spend.Data()));
    const CTransaction tx{spend.tx};
    // One input and two outputs. The size is the same for every signature.
    BOOST_CHECK_EQUAL(::GetSerializeSize(TX_WITH_WITNESS(tx)), 3882U);
    BOOST_CHECK_EQUAL(GetTransactionWeight(tx), 4 * 3882);
    BOOST_CHECK_EQUAL(GetVirtualTransactionSize(tx), 3882);
    BOOST_CHECK_EQUAL(GetTransactionInputWeight(tx.vin[0]), 4 * (41 + int64_t(GetMLDSAWitnessSize())));
    BOOST_CHECK_EQUAL(Consensus::MaxBlockWeight(), 5'333'332U);
    BOOST_CHECK_EQUAL(Consensus::GetMinimumFee(tx, {.minimum_per_vbyte = 10, .claim = std::nullopt}), 38'820);
    std::string reason;
    BOOST_CHECK(IsStandardTx(tx, std::nullopt, true, CFeeRate{DUST_RELAY_TX_FEE}, reason));
    BOOST_CHECK_EQUAL(GetDustThreshold(tx.vout[0], CFeeRate{1000}), 43 + 41 + int64_t(GetMLDSAWitnessSize()));
}

BOOST_AUTO_TEST_CASE(signature_cache)
{
    const MLDSAKey key{Key(0)};
    Spend spend{{PayTo(GetMLDSAScript(key.PublicKey()))}};
    BOOST_REQUIRE(SignMLDSAInput(spend.tx, 0, key, spend.Data()));
    SignatureCache cache{1 << 20};
    const auto verify{[&](const CMutableTransaction& mtx, bool store) {
        const CTransaction tx{mtx};
        PrecomputedTransactionData data{spend.Data()};
        return VerifyScript({}, spend.spent[0].scriptPubKey, &tx.vin[0].scriptWitness, StandardScriptVerifyFlags(), CachingTransactionSignatureChecker{&tx, 0, COIN, store, cache, data});
    }};
    CMutableTransaction bad{spend.tx};
    bad.vin[0].scriptWitness.stack[0][100] ^= 1;
    for (int i{0}; i < 2; ++i) {
        BOOST_CHECK(!verify(bad, true));
        BOOST_CHECK(verify(spend.tx, true));
    }
}

BOOST_AUTO_TEST_CASE(recovery_words)
{
    // Official BIP39 vectors for 256 bits
    const auto check{[](const char* seed, const std::string& words) {
        const SecureString secure{words.begin(), words.end()};
        BOOST_CHECK(MLDSASeedToWords(ParseHex(seed)) == secure);
        const auto parsed{MLDSASeedFromWords(secure)};
        BOOST_REQUIRE(parsed);
        BOOST_CHECK_EQUAL(HexStr(*parsed), seed);
    }};
    std::string zeros;
    for (int i{0}; i < 23; ++i) zeros += "abandon ";
    check("0000000000000000000000000000000000000000000000000000000000000000", zeros + "art");
    check("7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f", "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title");
    check("f585c11aec520db57dd353c69554b21a89b20fb0650966fa0a9d6f74fd989d8f", "void come effort suffer camp survey warrior heavy shoot primary clutch crush open amazing screen patrol group space point ten exist slush involve unfold");

    const auto parse{[](const std::string& words) { return MLDSASeedFromWords(SecureString{words.begin(), words.end()}); }};
    BOOST_CHECK(parse("  " + ToUpper(zeros) + "\n art "));
    BOOST_CHECK(!parse(zeros + "abandon"));      // checksum
    BOOST_CHECK(!parse(zeros));                  // 23 words
    BOOST_CHECK(!parse(zeros + "art art"));      // 25 words
    BOOST_CHECK(!parse(zeros + "vigilum"));      // not in the list
    BOOST_CHECK(!parse(zeros + "zzz"));
    BOOST_CHECK(!parse(""));
    for (int i{0}; i < 100; ++i) {
        const valtype seed{m_rng.randbytes(32)};
        const auto parsed{MLDSASeedFromWords(MLDSASeedToWords(seed))};
        BOOST_REQUIRE(parsed);
        BOOST_CHECK(std::ranges::equal(*parsed, seed));
    }
}

BOOST_AUTO_TEST_CASE(wallet_keys)
{
    // These values may never change: otherwise recovery words would no longer give the same addresses.
    const valtype master(32, 0);
    const auto address{[&](bool change, uint32_t index) { return EncodeDestination(WitnessV0ScriptHash{GetMLDSAScript(MLDSAKey::FromSeed(DeriveMLDSASeed(master, change, index))->PublicKey())}); }};
    BOOST_CHECK_EQUAL(HexStr(DeriveMLDSASeed(master, false, 0)), "a05d8be75e9af0ddd48fd683cc5ce4a74970d739194e7fd6c0a97a39ebc131cd");
    BOOST_CHECK_EQUAL(address(false, 0), "vglm1qykmufsvyfxyl89uv8ty0kv5g38483qgyyvt2s6r7hkfewhekfw6q6uy4l9");
    BOOST_CHECK_EQUAL(address(false, 1), "vglm1qy6eq49zmwldfw7lekeyddxruwymdj0swt3swl7r44nqmgxcgvyksfct073");
    BOOST_CHECK_EQUAL(address(true, 0), "vglm1q5kea2ujrsda9uv9a7khx7staaga2xh8fpw9m732xyxav5cd6fmnqsgs62z");
}

BOOST_AUTO_TEST_SUITE_END()
