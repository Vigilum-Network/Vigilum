// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <arith_uint256.h>
#include <consensus/token.h>

#include <addresstype.h>
#include <coins.h>
#include <consensus/issuance.h>
#include <consensus/tx_verify.h>
#include <consensus/validation.h>
#include <policy/policy.h>
#include <primitives/transaction.h>
#include <script/interpreter.h>
#include <test/util/random.h>
#include <test/util/setup_common.h>

#include <boost/test/unit_test.hpp>

#include <map>

using namespace Consensus;

namespace {
struct TokenSetup : public BasicTestingSetup {
    TokenSetup() : BasicTestingSetup{ChainType::MAIN, {.mldsa = true}} {}
};

const CScript OWNER{GetScriptForDestination(WitnessV0ScriptHash{CScript{} << OP_1})};
const uint256 A{1}, B{2};

CScript Holds(const uint256& id, int64_t amount) { return MakeTokenScript({id, amount}, OWNER); }
COutPoint Point(uint32_t n) { return {Txid::FromUint256(uint256{9}), n}; }

/** Whether a transaction that spends these scripts and makes these outputs keeps the rules for tokens. */
bool Check(const std::vector<CScript>& in, const std::vector<CScript>& out)
{
    CMutableTransaction tx;
    TokenTally tally;
    bool ok{true};
    for (const CScript& script : in) {
        tx.vin.emplace_back(Point(tx.vin.size()));
        ok = ok && tally.Spend(script);
    }
    for (const CScript& script : out) tx.vout.emplace_back(0, script);
    return ok && tally.Check(CTransaction{tx});
}
} // namespace

BOOST_FIXTURE_TEST_SUITE(vigilum_token_tests, TokenSetup)

BOOST_AUTO_TEST_CASE(token_scripts)
{
    const CScript script{Holds(A, 1234567890123)};
    BOOST_CHECK_EQUAL(script.size(), 76U);
    BOOST_CHECK(IsTokenScript(script));
    BOOST_CHECK(GetToken(script) == (TokenAmount{A, 1234567890123}));
    BOOST_CHECK(WithoutToken(script) == OWNER);
    BOOST_CHECK(WithoutToken(OWNER) == OWNER);
    BOOST_CHECK(!IsTokenScript(OWNER) && !GetToken(OWNER));
    BOOST_CHECK(!script.IsUnspendable());

    // Old software must not take it for an ordinary address.
    CTxDestination dest;
    BOOST_CHECK(!ExtractDestination(script, dest));

    const auto allowed{[](const CScript& script, bool coinbase = false) {
        CMutableTransaction tx;
        tx.vin.emplace_back(coinbase ? COutPoint{} : Point(0));
        tx.vout.emplace_back(0, script);
        return CheckOutputTypes(CTransaction{tx});
    }};
    BOOST_CHECK(allowed(script));
    BOOST_CHECK(!allowed(script, /*coinbase=*/true));
    BOOST_CHECK(allowed(Holds(A, 1)) && allowed(Holds(A, MAX_TOKEN_SUPPLY)));
    for (const int64_t amount : {int64_t{0}, int64_t{-1}, MAX_TOKEN_SUPPLY + 1, std::numeric_limits<int64_t>::max(), std::numeric_limits<int64_t>::min()}) {
        BOOST_CHECK(!GetToken(Holds(A, amount)));
        BOOST_CHECK(!allowed(Holds(A, amount)));
    }
    // Any other form is not allowed as an output at all.
    for (size_t i{0}; i < script.size(); ++i) {
        CScript other{script};
        other[i] ^= 1;
        const bool data{(i >= 1 && i <= 40) || i >= 44};
        if (!data) BOOST_CHECK(!allowed(other));
        BOOST_CHECK(!allowed(CScript(script.begin(), script.begin() + i)));
    }
    CScript longer{script};
    longer.push_back(OP_NOP);
    BOOST_CHECK(!allowed(longer));
    // A script with tokens twice.
    CScript twice(script.begin(), script.begin() + 42);
    twice.insert(twice.end(), script.begin(), script.end());
    BOOST_CHECK(!allowed(twice));
}

BOOST_AUTO_TEST_CASE(launch_description)
{
    const TokenLaunch good{.symbol = "ICE", .name = "Ice token", .decimals = 8, .supply = 21'000'000};
    BOOST_CHECK(GetTokenLaunch(MakeTokenLaunchScript(good)) == good);
    const TokenLaunch longest{.symbol = std::string(10, 'Z'), .name = std::string(40, '~'), .decimals = 0, .supply = MAX_TOKEN_SUPPLY};
    BOOST_CHECK(GetTokenLaunch(MakeTokenLaunchScript(longest)) == longest);
    BOOST_CHECK(MakeTokenLaunchScript(longest).size() <= MAX_OP_RETURN_RELAY);

    const auto refused{[&](auto change) {
        TokenLaunch launch{good};
        change(launch);
        return !launch.IsValid() && !GetTokenLaunch(MakeTokenLaunchScript(launch));
    }};
    BOOST_CHECK(refused([](auto& l) { l.symbol = ""; }));
    BOOST_CHECK(refused([](auto& l) { l.symbol = "ice"; }));
    BOOST_CHECK(refused([](auto& l) { l.symbol = "I E"; }));
    BOOST_CHECK(refused([](auto& l) { l.symbol = std::string(11, 'A'); }));
    BOOST_CHECK(refused([](auto& l) { l.name = ""; }));
    BOOST_CHECK(refused([](auto& l) { l.name = " Ice"; }));
    BOOST_CHECK(refused([](auto& l) { l.name = "Ice "; }));
    BOOST_CHECK(refused([](auto& l) { l.name = "I\xd1\x81" "e"; })); // a Cyrillic letter that looks like a c
    BOOST_CHECK(refused([](auto& l) { l.name = "Ice\n"; }));
    BOOST_CHECK(refused([](auto& l) { l.name = std::string(41, 'a'); }));
    BOOST_CHECK(refused([](auto& l) { l.decimals = 9; }));
    BOOST_CHECK(refused([](auto& l) { l.supply = 0; }));
    BOOST_CHECK(refused([](auto& l) { l.supply = -1; }));
    BOOST_CHECK(refused([](auto& l) { l.supply = MAX_TOKEN_SUPPLY + 1; }));

    // There is one way to write it: no other push, nothing behind it, nothing left out.
    const CScript script{MakeTokenLaunchScript(good)};
    const std::vector<unsigned char> data(script.begin() + 2, script.end());
    CScript other_push;
    other_push << OP_RETURN;
    other_push.push_back(OP_PUSHDATA1);
    other_push.push_back(data.size());
    other_push.insert(other_push.end(), data.begin(), data.end());
    BOOST_CHECK(!GetTokenLaunch(other_push));
    BOOST_CHECK(!GetTokenLaunch(CScript{script} << OP_1));
    for (size_t i{0}; i < 17; ++i) BOOST_CHECK(!GetTokenLaunch(CScript{} << OP_RETURN << std::vector<unsigned char>(data.begin(), data.begin() + i)));
    std::vector<unsigned char> long_symbol{data};
    long_symbol[15] = 255;
    BOOST_CHECK(!GetTokenLaunch(CScript{} << OP_RETURN << long_symbol));
    BOOST_CHECK(!GetTokenLaunch(CScript{}));
    BOOST_CHECK(!GetTokenLaunch(OWNER));
}

BOOST_AUTO_TEST_CASE(nothing_is_made_or_lost)
{
    BOOST_CHECK(Check({OWNER}, {OWNER}));
    BOOST_CHECK(Check({Holds(A, 10)}, {Holds(A, 10)}));
    BOOST_CHECK(Check({Holds(A, 10), Holds(A, 5)}, {Holds(A, 14), OWNER, Holds(A, 1)}));
    BOOST_CHECK(Check({Holds(A, 10), Holds(B, 5)}, {Holds(B, 5), Holds(A, 10)}));

    BOOST_CHECK(!Check({Holds(A, 10)}, {Holds(A, 11)}));
    BOOST_CHECK(!Check({Holds(A, 10)}, {Holds(A, 10), Holds(A, 1)}));
    BOOST_CHECK(!Check({Holds(A, 10)}, {Holds(A, 9)})); // lost
    BOOST_CHECK(!Check({Holds(A, 10)}, {OWNER}));
    BOOST_CHECK(!Check({Holds(A, 10)}, {Holds(B, 10)}));
    BOOST_CHECK(!Check({Holds(A, 10), Holds(B, 5)}, {Holds(A, 5), Holds(B, 10)}));
    BOOST_CHECK(!Check({OWNER}, {Holds(A, 1)}));
    // Sums that would overflow
    BOOST_CHECK(!Check({Holds(A, 1)}, std::vector<CScript>(20, Holds(A, MAX_TOKEN_SUPPLY))));
    BOOST_CHECK(!Check(std::vector<CScript>(20, Holds(A, MAX_TOKEN_SUPPLY)), {Holds(A, 1)}));
}

BOOST_AUTO_TEST_CASE(launches)
{
    const uint256 id{GetNewTokenId(Point(0))};
    const CScript launch{MakeTokenLaunchScript({.symbol = "ICE", .name = "Ice", .decimals = 0, .supply = 100})};
    BOOST_CHECK(id != GetNewTokenId(Point(1)));
    BOOST_CHECK(Check({OWNER}, {launch, Holds(id, 100)}));
    BOOST_CHECK(Check({OWNER, OWNER}, {Holds(id, 99), launch, Holds(id, 1)}));
    BOOST_CHECK(Check({Holds(A, 5)}, {launch, Holds(id, 100), Holds(A, 5)}));

    BOOST_CHECK(!Check({OWNER}, {launch, Holds(id, 101)}));
    BOOST_CHECK(!Check({OWNER}, {launch, Holds(id, 99)}));
    BOOST_CHECK(!Check({OWNER}, {launch}));
    BOOST_CHECK(!Check({OWNER}, {Holds(id, 100)}));
    BOOST_CHECK(!Check({OWNER}, {launch, launch, Holds(id, 100)}));
    BOOST_CHECK(!Check({OWNER}, {launch, launch, Holds(id, 100), Holds(id, 100)}));
    BOOST_CHECK(!Check({OWNER}, {launch, Holds(A, 100)}));
    BOOST_CHECK(!Check({OWNER, OWNER}, {launch, Holds(GetNewTokenId(Point(1)), 100)})); // the id of the second input
    BOOST_CHECK(!Check({Holds(id, 5)}, {launch, Holds(id, 105)}));
}

BOOST_AUTO_TEST_CASE(launch_fee)
{
    FeeRules rules;
    rules.minimum_per_vbyte = 10;
    CMutableTransaction tx;
    tx.vin.emplace_back(Point(0));
    tx.vout.emplace_back(0, CScript{} << OP_RETURN << std::vector<unsigned char>(26));
    const CAmount normal{GetMinimumFee(CTransaction{tx}, rules)};
    const CScript launch{MakeTokenLaunchScript({.symbol = "ICE", .name = "Ice token", .decimals = 0, .supply = 1})};
    // Keep the size the same.
    tx.vout[0].scriptPubKey = CScript{} << OP_RETURN << std::vector<unsigned char>(launch.size() - 2);
    const CAmount same_size{GetMinimumFee(CTransaction{tx}, rules)};
    tx.vout[0].scriptPubKey = launch;
    BOOST_CHECK_EQUAL(GetMinimumFee(CTransaction{tx}, rules), same_size + TOKEN_LAUNCH_FEE);
    BOOST_CHECK(same_size >= normal || launch.size() < 28);
    BOOST_CHECK_EQUAL(GetMinimumFee(CTransaction{tx}, FeeRules{}), 0);
}

BOOST_AUTO_TEST_CASE(check_inputs_uses_the_rules)
{
    CCoinsViewCache coins{&CoinsViewEmpty::Get()};
    coins.AddCoin(Point(0), Coin{CTxOut{COIN, Holds(A, 10)}, 1, false}, false);
    CMutableTransaction tx;
    tx.vin.emplace_back(Point(0));
    tx.vout.emplace_back(COIN, Holds(A, 10));
    CAmount fee;
    TxValidationState good, bad;
    BOOST_CHECK(CheckTxInputs(CTransaction{tx}, good, coins, 1000, fee));
    tx.vout[0].scriptPubKey = Holds(A, 11);
    BOOST_CHECK(!CheckTxInputs(CTransaction{tx}, bad, coins, 1000, fee));
    BOOST_CHECK_EQUAL(bad.GetRejectReason(), "bad-txns-tokens");
}

//! A token output must count and weigh the signatures of its owner, or a miner could make an invalid block.
BOOST_AUTO_TEST_CASE(owner_script_decides)
{
    const CScript owner_script{CScript{} << OP_1};
    CScriptWitness witness;
    witness.stack = {{owner_script.begin(), owner_script.end()}};
    ScriptError error;
    BOOST_CHECK(VerifyScript({}, Holds(A, 10), &witness, StandardScriptVerifyFlags(), BaseSignatureChecker{}, &error));
    witness.stack = {{OP_2}};
    BOOST_CHECK(!VerifyScript({}, Holds(A, 10), &witness, StandardScriptVerifyFlags(), BaseSignatureChecker{}, &error));
    BOOST_CHECK(!VerifyScript({}, Holds(A, 10), nullptr, StandardScriptVerifyFlags(), BaseSignatureChecker{}, &error));

    const CScript sigops{CScript{} << OP_CHECKSIG << OP_CHECKSIGVERIFY};
    witness.stack = {{sigops.begin(), sigops.end()}};
    BOOST_CHECK_EQUAL(CountWitnessSigOps({}, OWNER, witness, StandardScriptVerifyFlags()), 2U);
    BOOST_CHECK_EQUAL(CountWitnessSigOps({}, Holds(A, 10), witness, StandardScriptVerifyFlags()), 2U);
}

//! Random transactions against a second, much simpler way to count.
BOOST_AUTO_TEST_CASE(random_transactions)
{
    int valid{0};
    for (int round{0}; round < 20000; ++round) {
        const auto some{[&] {
            std::vector<CScript> scripts;
            for (int i{0}, n{int(m_rng.randrange(4)) + 1}; i < n; ++i) {
                const auto kind{m_rng.randrange(3)};
                scripts.push_back(kind == 0 ? OWNER : Holds(kind == 1 ? A : B, m_rng.randrange(3) + 1));
            }
            return scripts;
        }};
        const auto in{some()}, out{some()};
        const auto count{[](const std::vector<CScript>& scripts) {
            std::map<uint256, arith_uint256> sums;
            for (const CScript& script : scripts) {
                if (const auto token{GetToken(script)}) sums[token->id] += token->amount;
            }
            return sums;
        }};
        const bool expected{count(in) == count(out)};
        BOOST_REQUIRE_EQUAL(Check(in, out), expected);
        valid += expected;
    }
    BOOST_CHECK(valid > 500);
}

BOOST_AUTO_TEST_SUITE_END()
