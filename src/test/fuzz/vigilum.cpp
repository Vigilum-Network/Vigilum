// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// Fuzz tests for the parts of Vigilum that Bitcoin Core does not have.

#include <addresstype.h>
#include <arith_uint256.h>
#include <coins.h>
#include <consensus/issuance.h>
#include <consensus/mldsa_rules.h>
#include <consensus/pool.h>
#include <consensus/token.h>
#include <consensus/tx_verify.h>
#include <mldsa.h>
#include <mldsakey.h>
#include <pow.h>
#include <primitives/transaction.h>
#include <script/interpreter.h>
#include <script/script_error.h>
#include <streams.h>
#include <undo.h>
#include <test/fuzz/FuzzedDataProvider.h>
#include <test/fuzz/fuzz.h>
#include <test/fuzz/util.h>
#include <test/util/random.h>

#include <algorithm>
#include <cassert>
#include <map>
#include <vector>

namespace {
using valtype = std::vector<unsigned char>;
constexpr script_verify_flags FLAGS{SCRIPT_VERIFY_P2SH | SCRIPT_VERIFY_WITNESS | SCRIPT_VERIFY_TAPROOT | SCRIPT_VERIFY_CHECKLOCKTIMEVERIFY | SCRIPT_VERIFY_CHECKSEQUENCEVERIFY | SCRIPT_VERIFY_MLDSA};

const MLDSAKey& Key(size_t index)
{
    static const std::vector<MLDSAKey> keys{[] {
        std::vector<MLDSAKey> result;
        for (uint32_t i{0}; i < 3; ++i) result.push_back(*MLDSAKey::FromSeed(DeriveMLDSASeed(valtype(32, 1), false, i)));
        return result;
    }()};
    return keys.at(index);
}
} // namespace

/** Walk through all 108 years with random fees and claims, and check that no coin is made or lost. */
FUZZ_TARGET(vigilum_issuance)
{
    FuzzedDataProvider provider{buffer.data(), buffer.size()};
    const int year{provider.ConsumeIntegralInRange<int>(1, 40)};
    const auto issuance{Consensus::Issuance::Create(year)};
    const int snapshot_height{issuance.LastHeight(Consensus::ISSUANCE_YEARS)};
    const int claim_end{issuance.LastHeight(Consensus::CLAIM_END_YEAR)};
    const int end{issuance.LastHeight(Consensus::PAYOUT_END_YEAR)};
    Consensus::FeePot pot;
    CAmount issued{0}, circulating{0};
    for (int height{1}; height <= end + 3; ++height) {
        const CAmount reward{issuance.Reward(height)};
        assert(reward >= 0 && MoneyRange(reward));
        issued += reward;
        assert(issued <= MAX_MONEY && issued == issuance.IssuedUntil(height));

        const auto rules{Consensus::GetFeeRules(issuance, height, pot)};
        assert(rules.minimum_to_pot == (height <= snapshot_height));
        CAmount locked{0}, claimed{0};
        if (rules.minimum_to_pot && provider.remaining_bytes() > 0) locked = provider.ConsumeIntegralInRange<CAmount>(0, circulating);
        if (rules.claim) {
            assert(height > snapshot_height && height <= claim_end);
            // Coins claim their share; together they can never claim more than there is.
            if (provider.remaining_bytes() > 0) claimed = provider.ConsumeIntegralInRange<CAmount>(0, pot.airdrop);
            const CAmount value{provider.ConsumeIntegralInRange<CAmount>(0, rules.claim->circulating)};
            const CAmount bonus{Consensus::GetAirdropBonus(value, snapshot_height, *rules.claim)};
            const CAmount rest{Consensus::GetAirdropBonus(rules.claim->circulating - value, snapshot_height, *rules.claim)};
            assert(bonus >= 0 && rest >= 0 && bonus + rest <= rules.claim->airdrop);
            assert(Consensus::GetAirdropBonus(value, snapshot_height + 1, *rules.claim) == 0);
            assert(!Consensus::UpdateFeePot(issuance, height, pot, 0, pot.airdrop + 1));
        }
        const auto update{Consensus::UpdateFeePot(issuance, height, pot, locked, claimed)};
        assert(update);
        assert(update->payout >= 0 && update->pot.miners >= 0 && update->pot.airdrop >= 0);
        if (height <= snapshot_height) assert(update->payout == 0);
        // Everything that leaves the pot arrives somewhere.
        assert(update->pot.Total() == pot.Total() + locked - claimed - update->payout);
        circulating += reward + claimed + update->payout - locked;
        pot = update->pot;
        assert(circulating >= 0 && circulating + pot.Total() == issued);
        if (height > claim_end) assert(pot.airdrop == 0);
        if (height >= end) assert(pot.Total() == 0);
    }
    assert(issued == MAX_MONEY);
}

/** Any bytes as signature, key and message. AddressSanitizer checks the library. */
FUZZ_TARGET(vigilum_mldsa_verify)
{
    FuzzedDataProvider provider{buffer.data(), buffer.size()};
    const MLDSAKey& key{Key(0)};
    static const valtype message(32, 5);
    static const valtype good{key.Sign(message, mldsa::TX_CONTEXT)};
    valtype sig{good}, pub{key.PublicKey()}, msg{message}, context(std::begin(mldsa::TX_CONTEXT), std::end(mldsa::TX_CONTEXT));
    LIMITED_WHILE(provider.remaining_bytes() > 0, 200)
    {
        CallOneOf(
            provider,
            [&] { sig[provider.ConsumeIntegralInRange<size_t>(0, sig.size() - 1)] = provider.ConsumeIntegral<uint8_t>(); },
            [&] {
                // The hints at the end have the strictest format.
                sig[provider.ConsumeIntegralInRange<size_t>(sig.size() - 84, sig.size() - 1)] = provider.ConsumeIntegral<uint8_t>();
            },
            [&] { pub[provider.ConsumeIntegralInRange<size_t>(0, pub.size() - 1)] = provider.ConsumeIntegral<uint8_t>(); },
            [&] { msg = ConsumeRandomLengthByteVector(provider, 300); },
            [&] { context = ConsumeRandomLengthByteVector(provider, 300); },
            [&] { sig = ConsumeFixedLengthByteVector(provider, sig.size()); },
            [&] { pub = ConsumeFixedLengthByteVector(provider, pub.size()); });
    }
    const bool valid{mldsa::Verify(std::span{sig}.first<mldsa::SIGNATURE_SIZE>(), msg, context, std::span{pub}.first<mldsa::PUBLIC_KEY_SIZE>())};
    const bool unchanged{sig == good && pub == key.PublicKey() && msg == message && std::ranges::equal(context, mldsa::TX_CONTEXT)};
    assert(valid == unchanged);
}

/** Any transaction, output and script under Vigilum's rules. */
FUZZ_TARGET(vigilum_script)
{
    FuzzedDataProvider provider{buffer.data(), buffer.size()};
    CMutableTransaction tx;
    tx.version = provider.ConsumeIntegral<uint32_t>();
    tx.nLockTime = provider.ConsumeIntegral<uint32_t>();
    const CScript script{[&] {
        CScript result;
        LIMITED_WHILE(provider.ConsumeBool(), 60)
        {
            CallOneOf(
                provider,
                [&] { result << static_cast<opcodetype>(provider.ConsumeIntegral<uint8_t>()); },
                [&] { result << Key(provider.ConsumeIntegralInRange<size_t>(0, 2)).PublicKey(); },
                [&] { result << provider.PickValueInArray({OP_CHECKSIG, OP_CHECKSIGADD, OP_CHECKSIGVERIFY, OP_CODESEPARATOR, OP_CHECKMULTISIG, OP_DUP, OP_IF, OP_ELSE, OP_ENDIF}); },
                [&] { result << provider.ConsumeIntegralInRange<int64_t>(-1, 1000); },
                [&] { result << ConsumeRandomLengthByteVector(provider, 100); },
                [&] {
                    const auto raw{ConsumeRandomLengthByteVector(provider, 100)};
                    result.insert(result.end(), raw.begin(), raw.end());
                });
        }
        return result;
    }()};
    const bool hashed{provider.ConsumeIntegralInRange<int>(0, 9) > 0};
    const CScript output{hashed ? GetScriptForDestination(WitnessV0ScriptHash{script}) : ConsumeScript(provider)};
    std::vector<CTxOut> spent;
    LIMITED_WHILE(tx.vin.empty() || provider.ConsumeBool(), 4)
    {
        tx.vin.emplace_back(COutPoint{Txid{}, provider.ConsumeIntegral<uint32_t>()}, CScript{}, provider.ConsumeIntegral<uint32_t>());
        spent.emplace_back(ConsumeMoney(provider), tx.vin.size() == 1 ? output : ConsumeScript(provider));
        if (provider.ConsumeBool()) tx.vout.emplace_back(ConsumeMoney(provider), ConsumeScript(provider));
    }
    if (provider.ConsumeIntegralInRange<int>(0, 9) == 0) tx.vin[0].scriptSig = ConsumeScript(provider);
    PrecomputedTransactionData txdata;
    txdata.Init(tx, std::vector<CTxOut>{spent}, /*force=*/true);

    // Signatures by the right keys, as a wallet makes them for this script.
    auto& stack{tx.vin[0].scriptWitness.stack};
    LIMITED_WHILE(provider.ConsumeBool(), 20)
    {
        CallOneOf(
            provider,
            [&] { stack.push_back(ConsumeRandomLengthByteVector(provider, 3000)); },
            [&] { stack.emplace_back(); },
            [&] {
                CMutableTransaction copy{tx};
                if (SignMLDSAInput(copy, 0, Key(provider.ConsumeIntegralInRange<size_t>(0, 2)), txdata, provider.PickValueInArray({0, 1, 2, 3, 0x81, 0x82, 0x83}))) {
                    stack.push_back(copy.vin[0].scriptWitness.stack.at(0));
                }
            });
    }
    if (provider.ConsumeIntegralInRange<int>(0, 9) > 0) stack.emplace_back(script.begin(), script.end());

    const MutableTransactionSignatureChecker checker{&tx, 0, spent[0].nValue, txdata, MissingDataBehavior::FAIL};
    ScriptError error;
    const bool valid{VerifyScript(tx.vin[0].scriptSig, output, &tx.vin[0].scriptWitness, FLAGS, checker, &error)};
    assert(valid == (error == SCRIPT_ERR_OK));
    if (valid) {
        // Nothing but the hash of a script can ever be spent, and that script has to be shown.
        assert(output.IsPayToWitnessScriptHash() && tx.vin[0].scriptSig.empty() && !stack.empty());
        assert(GetScriptForDestination(WitnessV0ScriptHash{CScript{stack.back().begin(), stack.back().end()}}) == output);
        // An output of this type can also be made.
        CMutableTransaction pay;
        pay.vout.emplace_back(1, output);
        assert(Consensus::CheckOutputTypes(CTransaction{pay}));
    }
    // The stricter rules for relay never accept more.
    if (VerifyScript(tx.vin[0].scriptSig, output, &tx.vin[0].scriptWitness, FLAGS | SCRIPT_VERIFY_MINIMALDATA | SCRIPT_VERIFY_DISCOURAGE_UPGRADABLE_NOPS, checker)) assert(valid);
}

/** A wallet that signs always makes a valid input, and any change to what it signed breaks it. */
FUZZ_TARGET(vigilum_sign)
{
    FuzzedDataProvider provider{buffer.data(), buffer.size()};
    const auto maybe_tx{ConsumeDeserializable<CMutableTransaction>(provider, TX_WITH_WITNESS)};
    if (!maybe_tx || maybe_tx->vin.empty() || maybe_tx->vin.size() > 20) return;
    CMutableTransaction tx{*maybe_tx};
    const unsigned int input{provider.ConsumeIntegralInRange<unsigned int>(0, tx.vin.size() - 1)};
    const MLDSAKey& key{Key(0)};
    const CScript output{GetScriptForDestination(WitnessV0ScriptHash{GetMLDSAScript(key.PublicKey())})};
    std::vector<CTxOut> spent;
    for (size_t i{0}; i < tx.vin.size(); ++i) spent.emplace_back(ConsumeMoney(provider), output);
    tx.vin[input].scriptSig.clear();
    const int hash_type{provider.PickValueInArray({0, 1, 2, 3, 0x81, 0x82, 0x83})};
    const auto verify{[&](const CMutableTransaction& t, const std::vector<CTxOut>& s) {
        PrecomputedTransactionData data;
        data.Init(t, std::vector<CTxOut>{s}, /*force=*/true);
        return VerifyScript(t.vin[input].scriptSig, s[input].scriptPubKey, &t.vin[input].scriptWitness, FLAGS, MutableTransactionSignatureChecker{&t, input, s[input].nValue, data, MissingDataBehavior::FAIL});
    }};
    PrecomputedTransactionData txdata;
    txdata.Init(tx, std::vector<CTxOut>{spent}, /*force=*/true);
    const bool made{SignMLDSAInput(tx, input, key, txdata, hash_type)};
    // SIGHASH_SINGLE needs an output with the same number.
    assert(made == ((hash_type & 3) != SIGHASH_SINGLE || input < tx.vout.size()));
    if (!made) return;
    assert(verify(tx, spent));
    CMutableTransaction changed{tx};
    ++changed.nLockTime;
    assert(!verify(changed, spent));
    std::vector<CTxOut> other{spent};
    other[input].nValue ^= 1;
    assert(!verify(tx, other));
    if ((hash_type & 3) < 2) {
        changed = tx;
        changed.vout.emplace_back(1, output);
        assert(!verify(changed, spent));
    }
}

FUZZ_TARGET(vigilum_words)
{
    FuzzedDataProvider provider{buffer.data(), buffer.size()};
    const valtype seed{ConsumeFixedLengthByteVector(provider, mldsa::SEED_SIZE)};
    SecureString words{MLDSASeedToWords(seed)};
    const auto back{MLDSASeedFromWords(words)};
    assert(back && std::ranges::equal(*back, seed));
    if (provider.ConsumeBool()) {
        LIMITED_WHILE(provider.remaining_bytes() > 0, 20) words[provider.ConsumeIntegralInRange<size_t>(0, words.size() - 1)] = provider.ConsumeIntegral<char>();
    } else {
        const std::string text{provider.ConsumeRemainingBytesAsString()};
        words.assign(text.begin(), text.end());
    }
    if (const auto other{MLDSASeedFromWords(words)}) {
        // What is accepted has one meaning only.
        assert(other->size() == mldsa::SEED_SIZE);
        const auto again{MLDSASeedFromWords(MLDSASeedToWords(*other))};
        assert(again && std::ranges::equal(*again, *other));
    }
}

/** The difficulty is always within its limits, and never rises because a block came later. */
FUZZ_TARGET(vigilum_asert)
{
    FuzzedDataProvider provider{buffer.data(), buffer.size()};
    const arith_uint256 limit{UintToArith256(uint256{"00ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"})};
    arith_uint256 reference{UintToArith256(ConsumeUInt256(provider))};
    if (reference == 0 || reference > limit) return;
    reference.SetCompact(reference.GetCompact());
    if (reference == 0) return;
    const int64_t half_life{provider.ConsumeIntegralInRange<int64_t>(600, 1'000'000)};
    const int64_t height{provider.ConsumeIntegralInRange<int64_t>(0, 100'000'000)};
    const int64_t time{provider.ConsumeIntegralInRange<int64_t>(-1'000'000, 10'000'000'000)};
    const int64_t later{time + provider.ConsumeIntegralInRange<int64_t>(0, 1'000'000)};
    const auto target{[&](int64_t t, int64_t h) {
        bool negative, overflow;
        arith_uint256 result;
        result.SetCompact(CalculateASERT(reference, 20, t, h, limit, half_life), &negative, &overflow);
        assert(!negative && !overflow && result > 0 && result <= limit);
        return result;
    }};
    const arith_uint256 now{target(time, height)};
    assert(target(later, height) >= now);
    assert(target(time, height + 1) <= now);
}

/** Random outputs with tokens. A second way to count, with much larger numbers, must agree with the rules. */
FUZZ_TARGET(vigilum_tokens)
{
    FuzzedDataProvider provider{buffer.data(), buffer.size()};
    const CScript owner{GetScriptForDestination(WitnessV0ScriptHash{CScript{} << OP_1})};
    CMutableTransaction mtx;
    mtx.vin.resize(provider.ConsumeIntegralInRange<size_t>(1, 6));
    for (size_t i{0}; i < mtx.vin.size(); ++i) mtx.vin[i].prevout = COutPoint{Txid::FromUint256(uint256{1}), uint32_t(i)};
    std::vector<uint256> ids{uint256{1}, uint256{2}, Consensus::GetNewTokenId(mtx.vin[0].prevout), Consensus::GetNewTokenId(COutPoint{Txid::FromUint256(uint256{1}), 1})};
    const auto some_script{[&]() -> CScript {
        switch (provider.ConsumeIntegralInRange<int>(0, 5)) {
        case 0: return owner;
        case 1: { // any bytes, or a good script with some changed
            CScript script{ConsumeScript(provider)};
            if (provider.ConsumeBool()) {
                script = Consensus::MakeTokenScript({ids[0], 5}, owner);
                script[provider.ConsumeIntegralInRange<size_t>(0, script.size() - 1)] ^= provider.ConsumeIntegral<uint8_t>();
            }
            return script;
        }
        case 2: {
            const Consensus::TokenLaunch launch{.symbol = provider.ConsumeRandomLengthString(12), .name = provider.ConsumeRandomLengthString(45),
                                                .decimals = provider.ConsumeIntegral<uint8_t>(), .supply = provider.ConsumeIntegral<int64_t>()};
            const CScript script{Consensus::MakeTokenLaunchScript(launch)};
            const auto parsed{Consensus::GetTokenLaunch(script)};
            assert(parsed.has_value() == launch.IsValid());
            if (parsed) assert(*parsed == launch);
            return script;
        }
        case 3: return Consensus::MakeTokenLaunchScript({.symbol = "A", .name = "a", .decimals = 0, .supply = provider.ConsumeIntegralInRange<int64_t>(1, 3)});
        case 4: return Consensus::MakeTokenScript({PickValue(provider, ids), provider.ConsumeIntegral<int64_t>()}, owner);
        default: return Consensus::MakeTokenScript({PickValue(provider, ids), provider.ConsumeIntegralInRange<int64_t>(1, 3)}, owner);
        }
    }};

    Consensus::TokenTally tally;
    bool ok{true};
    std::map<uint256, __int128> in, out;
    for (size_t i{0}; i < mtx.vin.size(); ++i) {
        const CScript script{some_script()};
        const auto token{Consensus::GetToken(script)};
        if (token) {
            assert(token->amount > 0 && token->amount <= Consensus::MAX_TOKEN_SUPPLY);
            assert(Consensus::MakeTokenScript(*token, Consensus::WithoutToken(script)) == script);
            in[token->id] += token->amount;
        }
        ok = tally.Spend(script) && ok;
    }
    int launches{0};
    for (int n{provider.ConsumeIntegralInRange<int>(0, 8)}; n > 0; --n) mtx.vout.emplace_back(0, some_script());
    const CTransaction tx{mtx};
    bool forms_ok{true};
    for (const CTxOut& txout : tx.vout) {
        const CScript& script{txout.scriptPubKey};
        if (const auto token{Consensus::GetToken(script)}) out[token->id] += token->amount;
        if (const auto launch{Consensus::GetTokenLaunch(script)}) {
            ++launches;
            forms_ok = forms_ok && !in.contains(ids[2]);
            in[ids[2]] += launch->supply;
        }
        // An output that has the form but not a good amount is refused before the tokens are counted.
        CMutableTransaction single;
        single.vin.emplace_back(mtx.vin[0].prevout);
        single.vout.push_back(txout);
        assert(Consensus::CheckOutputTypes(CTransaction{single}) ==
               (script.IsPayToWitnessScriptHash() || Consensus::GetToken(script).has_value() || Consensus::GetBallot(script).has_value() || (!script.empty() && script[0] == OP_RETURN)));
    }
    const bool accepted{tally.Check(tx)};
    if (ok) assert(accepted == (forms_ok && launches <= 1 && in == out));
}

namespace {
//! An amount that is often small, often near the limit, and sometimes anything.
int64_t SomeAmount(FuzzedDataProvider& provider, int64_t max)
{
    switch (provider.ConsumeIntegralInRange<int>(0, 3)) {
    case 0: return provider.ConsumeIntegralInRange<int64_t>(1, std::min<int64_t>(max, 20'000));
    case 1: return max - provider.ConsumeIntegralInRange<int64_t>(0, std::min<int64_t>(max - 1, 1000));
    default: return provider.ConsumeIntegralInRange<int64_t>(1, std::max<int64_t>(1, max >> provider.ConsumeIntegralInRange<int>(0, 50)));
    }
}

//! A second, simple way to calculate what a swap counts for: the fee is 0.30%, rounded up.
int64_t ModelNet(int64_t amount)
{
    const __int128 fee{(__int128(amount) * 3 + 999) / 1000};
    return int64_t(amount - fee);
}
} // namespace

FUZZ_TARGET(vigilum_swaps)
{
    using namespace Consensus;
    FuzzedDataProvider provider{buffer.data(), buffer.size()};
    Pool pool{};
    if (!AddLiquidity(pool, SomeAmount(provider, MAX_MONEY / 2), SomeAmount(provider, MAX_TOKEN_SUPPLY / 2), 0)) return;
    const Pool start{pool};
    std::vector<Swap> swaps(provider.ConsumeIntegralInRange<size_t>(1, 12));
    for (Swap& swap : swaps) {
        swap.buys = provider.ConsumeBool();
        swap.amount = SomeAmount(provider, (swap.buys ? MAX_MONEY : MAX_TOKEN_SUPPLY) / 2);
        switch (provider.ConsumeIntegralInRange<int>(0, 3)) {
        case 0: break;
        case 1: swap.minimum = provider.ConsumeIntegralInRange<int64_t>(0, std::numeric_limits<int64_t>::max()); break;
        default: { // near the price of the pool
            const __int128 fair{__int128(ModelNet(swap.amount)) * (swap.buys ? pool.tokens : pool.vglm) / (swap.buys ? pool.vglm : pool.tokens)};
            const __int128 least{fair * provider.ConsumeIntegralInRange<int>(500, 1100) / 1000};
            swap.minimum = int64_t(std::min<__int128>(least, std::numeric_limits<int64_t>::max()));
        }
        }
    }
    const auto got{SwapAll(pool, swaps)};

    // One price for everybody: (x + a) / (y + b)
    __int128 top{start.vglm}, bottom{start.tokens};
    CAmount vglm{start.vglm};
    int64_t tokens{start.tokens};
    for (size_t i{0}; i < swaps.size(); ++i) {
        if (got[i]) (swaps[i].buys ? top : bottom) += ModelNet(swaps[i].amount);
    }
    const auto gets{[](const Swap& swap, __int128 top, __int128 bottom) {
        return arith_uint256{uint64_t(ModelNet(swap.amount))} * arith_uint256{uint64_t(swap.buys ? bottom : top)} / arith_uint256{uint64_t(swap.buys ? top : bottom)};
    }};
    const auto enough{[&](const Swap& swap, __int128 top, __int128 bottom) {
        return gets(swap, top, bottom) >= arith_uint256{uint64_t(std::max<int64_t>(1, swap.minimum))};
    }};
    for (size_t i{0}; i < swaps.size(); ++i) {
        if (!got[i]) continue;
        assert(gets(swaps[i], top, bottom) == arith_uint256{uint64_t(*got[i])});
        assert(*got[i] >= std::max<int64_t>(1, swaps[i].minimum));
        vglm += swaps[i].buys ? swaps[i].amount : -*got[i];
        tokens += swaps[i].buys ? -*got[i] : swaps[i].amount;
    }
    assert(pool.vglm == vglm && pool.tokens == tokens && pool.shares == start.shares);
    assert(vglm > 0 && tokens > 0);
    // Swaps never take value out of the pool.
    assert(arith_uint256{uint64_t(vglm)} * arith_uint256{uint64_t(tokens)} >= arith_uint256{uint64_t(start.vglm)} * arith_uint256{uint64_t(start.tokens)});

    // Nobody is refused without need: with a refused swap added, somebody would get too little.
    for (size_t i{0}; i < swaps.size(); ++i) {
        const int64_t net{ModelNet(swaps[i].amount)};
        if (got[i] || net < 1) continue;
        const __int128 new_top{top + (swaps[i].buys ? net : 0)}, new_bottom{bottom + (swaps[i].buys ? 0 : net)};
        bool all{enough(swaps[i], new_top, new_bottom)};
        for (size_t j{0}; j < swaps.size(); ++j) {
            if (got[j]) all = all && enough(swaps[j], new_top, new_bottom);
        }
        assert(!all);
    }
    // The sequence in the block does not matter.
    Pool other{start};
    std::vector<Swap> turned{swaps.rbegin(), swaps.rend()};
    SwapAll(other, turned);
    assert(other == pool);
}

FUZZ_TARGET(vigilum_pools)
{
    SeedRandomStateForTest(SeedRand::ZEROS);
    using namespace Consensus;
    g_mldsa_rules = true;
    FuzzedDataProvider provider{buffer.data(), buffer.size()};
    CCoinsViewCache coins{&CoinsViewEmpty::Get()};
    const std::vector<uint256> ids{uint256{1}, uint256{2}};
    uint32_t salt{0};
    // All that is outside a pool, for every token, and how many shares people have. Independent of the code for settlements.
    const auto count{[&](const CTxOut& out, std::map<uint256, __int128>& totals) {
        totals[uint256{}] += out.nValue;
        if (const auto token{GetToken(out.scriptPubKey)}) totals[token->id] += token->amount;
        if (const auto order{GetOrder(out)}) {
            assert(MakeOrderScript(*order) == out.scriptPubKey);
            if (order->kind == OrderKind::SELL || order->kind == OrderKind::ADD) totals[order->token] += order->amount;
            if (order->kind == OrderKind::REMOVE) totals[GetShareId(order->token)] += order->amount;
        }
        if (const auto pool{GetPool(out)}) {
            assert(pool->second.vglm > 0 && pool->second.tokens > 0 && pool->second.shares >= LOCKED_SHARES);
            totals[pool->first] += pool->second.tokens;
            totals[GetShareId(pool->first)] -= pool->second.shares - LOCKED_SHARES;
        }
    }};
    LIMITED_WHILE(provider.remaining_bytes() > 0, 12)
    {
        std::vector<CTransactionRef> txs;
        std::map<uint256, Pool> before;
        for (const uint256& id : ids) {
            if (const auto pool{FindPool(coins, id)}) before[id] = *pool;
        }
        for (int n{provider.ConsumeIntegralInRange<int>(1, 7)}; n > 0; --n) {
            Order order;
            order.kind = provider.PickValueInArray({OrderKind::BUY, OrderKind::SELL, OrderKind::ADD, OrderKind::REMOVE});
            order.token = PickValue(provider, ids);
            const bool shares{order.kind == OrderKind::REMOVE};
            const auto old{before.find(order.token)};
            // Amounts that can exist together
            order.amount = SomeAmount(provider, order.kind == OrderKind::BUY ? MAX_MONEY / 200 : shares && old != before.end() ? old->second.shares : MAX_TOKEN_SUPPLY / 200);
            if (order.kind == OrderKind::ADD) order.second = SomeAmount(provider, MAX_MONEY / 200);
            if (shares && provider.ConsumeBool()) order.second = SomeAmount(provider, MAX_MONEY / 200);
            if (provider.ConsumeBool()) order.minimum = SomeAmount(provider, MAX_TOKEN_SUPPLY);
            order.owner = GetScriptForDestination(WitnessV0ScriptHash{CScript{} << n});
            if ((order.kind == OrderKind::BUY || order.kind == OrderKind::SELL) && provider.ConsumeBool()) {
                order.site = GetScriptForDestination(WitnessV0ScriptHash{CScript{} << provider.ConsumeIntegralInRange<int>(100, 102)});
                order.site_rate = provider.ConsumeIntegralInRange<int64_t>(1, MAX_SITE_RATE);
            }
            CMutableTransaction tx;
            tx.vin.emplace_back(Txid::FromUint256(uint256{9}), ++salt);
            tx.vout.emplace_back(order.Vglm() + provider.ConsumeIntegralInRange<CAmount>(0, 1000), MakeOrderScript(order));
            assert(GetOrder(tx.vout[0]) == order);
            assert(CheckOutputTypes(CTransaction{tx}));
            txs.push_back(MakeTransactionRef(std::move(tx)));
        }
        const auto settlement{MakeSettlement(txs, coins)};
        assert(settlement && CheckOutputTypes(*settlement));
        assert(GetTransactionWeight(*settlement) <= int64_t(txs.size()) * ORDER_SETTLEMENT_VBYTES * WITNESS_SCALE_FACTOR);
        // What every site and every owner that swaps must get, counted apart from the settlement.
        std::map<CScript, CAmount> sites, coins_for;
        for (const uint256& id : ids) {
            std::vector<Swap> swaps;
            std::vector<std::pair<Order, CAmount>> orders;
            for (const auto& tx : txs) {
                const Order order{*GetOrder(*tx)};
                if (order.token != id || (order.kind != OrderKind::BUY && order.kind != OrderKind::SELL)) continue;
                swaps.push_back({order.kind == OrderKind::BUY, order.amount, order.minimum});
                orders.emplace_back(order, tx->vout[0].nValue);
            }
            Pool pool{before.contains(id) ? before[id] : Pool{}};
            const auto got{SwapAll(pool, swaps)};
            for (size_t i{0}; i < swaps.size(); ++i) {
                const auto& [order, value]{orders[i]};
                __int128 fee{got[i] ? __int128(swaps[i].buys ? order.amount : *got[i]) * order.site_rate / 10'000 : 0};
                if (fee < 40'000) fee = 0;
                if (fee > 0) sites[order.site] += CAmount(fee);
                coins_for[order.owner] = value - CAmount(fee) + (!got[i] ? 0 : swaps[i].buys ? -order.amount : *got[i]);
            }
        }
        std::map<uint256, __int128> in, out;
        std::map<CScript, CAmount> paid;
        std::map<CScript, int> payments;
        for (const auto& tx : txs) AddCoins(coins, *tx, 1);
        CTxUndo undo;
        for (const CTxIn& txin : settlement->vin) {
            undo.vprevout.emplace_back();
            assert(coins.SpendCoin(txin.prevout, &undo.vprevout.back()));
            count(undo.vprevout.back().out, in);
        }
        for (const CTxOut& txout : settlement->vout) {
            count(txout, out);
            if (IsPoolScript(txout.scriptPubKey)) continue;
            paid[WithoutToken(txout.scriptPubKey)] += txout.nValue;
            ++payments[WithoutToken(txout.scriptPubKey)];
        }
        for (const auto& [site, fee] : sites) assert(paid[site] == fee && payments[site] == 1);
        for (const auto& [owner, value] : coins_for) assert(paid[owner] == value);
        std::erase_if(in, [](const auto& t) { return t.second == 0; });
        std::erase_if(out, [](const auto& t) { return t.second == 0; });
        assert(in == out);
        assert(paid.size() == txs.size() + sites.size()); // everybody gets something back, at once, and nobody else
        AddCoins(coins, *settlement, 1);
        for (const auto& tx : txs) assert(!coins.HaveCoin({tx->GetHash(), 0}));

        for (const auto& [id, pool] : before) {
            const Pool now{*FindPool(coins, id)};
            // The value of a share never goes down: x * y / shares^2
            const auto worth{[](const Pool& p, const Pool& shares) {
                return arith_uint256{uint64_t(p.vglm)} * arith_uint256{uint64_t(p.tokens)} * arith_uint256{uint64_t(shares.shares)} * arith_uint256{uint64_t(shares.shares)};
            }};
            assert(worth(now, pool) >= worth(pool, now));
        }
        if (provider.ConsumeBool()) {
            // Take the block back, like DisconnectBlock(): the pools are what they were.
            for (uint32_t n{0}; n < settlement->vout.size(); ++n) assert(coins.SpendCoin(GetCoinOutPoint(*settlement, n)));
            for (size_t i{0}; i < settlement->vin.size(); ++i) {
                coins.AddCoin(settlement->vin[i].prevout, Coin{undo.vprevout[i]}, false);
            }
            for (const auto& tx : txs) assert(coins.SpendCoin({tx->GetHash(), 0}));
            for (const uint256& id : ids) {
                const auto pool{FindPool(coins, id)};
                assert(pool.has_value() == before.contains(id));
                if (pool) assert(*pool == before[id]);
            }
        }
    }
}
