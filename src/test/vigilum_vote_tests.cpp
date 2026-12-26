// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <consensus/vote.h>

#include <addresstype.h>
#include <chain.h>
#include <chainparams.h>
#include <coins.h>
#include <consensus/issuance.h>
#include <consensus/token.h>
#include <consensus/tx_verify.h>
#include <policy/policy.h>
#include <primitives/transaction.h>
#include <script/interpreter.h>
#include <streams.h>
#include <test/util/random.h>
#include <test/util/setup_common.h>

#include <boost/test/unit_test.hpp>

#include <limits>
#include <map>

using namespace Consensus;

namespace {
struct VoteSetup : public BasicTestingSetup {
    VoteSetup() : BasicTestingSetup{ChainType::MAIN, {.mldsa = true}} {}
};

constexpr auto HALVE{VoteAnswer::HALVE}, KEEP{VoteAnswer::KEEP}, DOUBLE{VoteAnswer::DOUBLE};
const CScript WITNESS{CScript{} << OP_1};
const CScript OWNER{GetScriptForDestination(WitnessV0ScriptHash{WITNESS})};
//! The first vote is in blocks 101-114, the count after block 121, and the change from block 129.
const VoteSchedule SMALL{VoteSchedule::Create(101, 1, 40)};

CScript Votes(int32_t vote, VoteAnswer answer) { return MakeBallotScript({vote, answer}, OWNER); }

CTransaction Pays(const std::vector<std::pair<CAmount, CScript>>& outs, uint32_t n = 0)
{
    CMutableTransaction tx;
    tx.vin.emplace_back(Txid::FromUint256(uint256{9}), n);
    for (const auto& [value, script] : outs) tx.vout.emplace_back(value, script);
    return CTransaction{tx};
}

VoteState State(CAmount halve, CAmount keep, CAmount twice, CAmount fee = TOKEN_LAUNCH_FEE)
{
    VoteState state;
    state.fee = state.next_fee = fee;
    state.votes = {halve, keep, twice};
    return state;
}

//! The state after an empty block.
VoteState Empty(int height, const VoteState& previous, CAmount circulating = 1000)
{
    return VoteCounter{SMALL, height, previous}.Finish(circulating);
}
} // namespace

BOOST_FIXTURE_TEST_SUITE(vigilum_vote_tests, VoteSetup)

BOOST_AUTO_TEST_CASE(script)
{
    for (const auto answer : {HALVE, KEEP, DOUBLE}) {
        for (const int32_t vote : {0, 1, 255, 256, std::numeric_limits<int32_t>::max()}) {
            const CScript script{Votes(vote, answer)};
            BOOST_CHECK(IsBallotScript(script) && !IsTokenScript(script) && !script.IsUnspendable());
            BOOST_CHECK((GetBallot(script) == Ballot{vote, answer}));
            BOOST_CHECK(WithoutBallot(script) == OWNER && WithoutToken(script) == OWNER);
            BOOST_CHECK(CheckOutputTypes(Pays({{5, script}, {0, script}})));
            TxoutType type;
            BOOST_CHECK(IsStandard(script, type));
        }
    }
    BOOST_CHECK(!IsBallotScript(OWNER) && !GetBallot(OWNER) && WithoutBallot(OWNER) == OWNER);

    // Any other byte in the form or the numbers makes it something that no block can hold, or another valid ballot.
    const CScript good{Votes(3, KEEP)};
    for (size_t i{0}; i < good.size(); ++i) {
        for (int byte{0}; byte < 256; ++byte) {
            if (good[i] == byte) continue;
            CScript changed{good};
            changed[i] = static_cast<unsigned char>(byte);
            const bool number{(i >= 1 && i <= 3) || (i == 4 && byte < 128) || (i == 5 && byte >= 1 && byte <= 3)};
            const bool owner{i >= 9};
            const bool data{i == 0 && byte == OP_RETURN}; // OP_RETURN with what follows is only data, so it can have no value
            BOOST_CHECK_EQUAL(CheckOutputTypes(Pays({{5, changed}})), number || owner);
            BOOST_CHECK_EQUAL(CheckOutputTypes(Pays({{0, changed}})), number || owner || data);
        }
    }
    CScript longer{good};
    longer << OP_1;
    BOOST_CHECK(!CheckOutputTypes(Pays({{5, longer}})));
    BOOST_CHECK(!CheckOutputTypes(Pays({{5, CScript(good.begin(), good.end() - 1)}})));

    // The signature checks in a ballot count for the limit of a block, just like those of an ordinary output.
    CScriptWitness witness;
    const CScript checks{CScript{} << OP_CHECKSIG << OP_CHECKSIG};
    witness.stack.emplace_back(checks.begin(), checks.end());
    const auto flags{SCRIPT_VERIFY_P2SH | SCRIPT_VERIFY_WITNESS | SCRIPT_VERIFY_MLDSA};
    BOOST_CHECK_EQUAL(CountWitnessSigOps(CScript{}, good, witness, flags), CountWitnessSigOps(CScript{}, OWNER, witness, flags));
    BOOST_CHECK_GT(CountWitnessSigOps(CScript{}, good, witness, flags), 0U);
}

BOOST_AUTO_TEST_CASE(schedule)
{
    for (const auto chain : {ChainType::MAIN, ChainType::TESTNET4}) {
        const VoteSchedule votes{CreateChainParams(ArgsManager{}, chain)->GetConsensus().votes};
        BOOST_CHECK_EQUAL(votes.first, 1'577'881);
        BOOST_CHECK_EQUAL(votes.interval, 394'470);
        BOOST_CHECK_EQUAL(votes.voting, 14 * 24 * 180);
        BOOST_CHECK_EQUAL(votes.count, 21 * 24 * 180);
        BOOST_CHECK_EQUAL(votes.change, 28 * 24 * 180);
        BOOST_CHECK_EQUAL(votes.Vote(1'577'880), -1);
        BOOST_CHECK_EQUAL(votes.Vote(1'577'881), 0);
        BOOST_CHECK_EQUAL(votes.Vote(1'577'880 + 394'470), 0);
        BOOST_CHECK_EQUAL(votes.Vote(1'577'881 + 394'470), 1);
        BOOST_CHECK_EQUAL(votes.Start(4), 2 * 1'577'880 + 1); // always at the start of a year
    }
    BOOST_CHECK_EQUAL(CreateChainParams(ArgsManager{}, ChainType::REGTEST)->GetConsensus().votes.first, 0);
    // Without votes nothing ever changes.
    VoteCounter counter{VoteSchedule{}, 1000, VoteState{}};
    counter.Add(Pays({{100, Votes(0, HALVE)}}));
    counter.Spend(Coin{CTxOut{100, Votes(0, HALVE)}, 999, false});
    BOOST_CHECK(counter.Finish(0) == VoteState{});
}

BOOST_AUTO_TEST_CASE(what_takes_a_vote_back)
{
    // Holds() says exactly when spending a ballot changes the count.
    for (int height{95}; height < 190; ++height) {
        for (const int vote : {0, 1, 2}) {
            const int created{SMALL.Start(vote)};
            if (created >= height) {
                BOOST_CHECK(!SMALL.Holds(vote, height) || created == height);
                continue;
            }
            VoteState before;
            before.votes = {7, 7, 7};
            VoteCounter counter{SMALL, height, before};
            counter.Spend(Coin{CTxOut{7, Votes(vote, KEEP)}, created, /*fCoinBaseIn=*/false});
            const bool new_vote{SMALL.Position(height) == 0};
            if (!new_vote) BOOST_CHECK_EQUAL(counter.Finish(1000).votes[1] == 0, SMALL.Holds(vote, height));
        }
    }
    BOOST_CHECK(!VoteSchedule{}.Holds(0, 1000));
}

BOOST_AUTO_TEST_CASE(result)
{
    // A tenth of all coins must vote.
    BOOST_CHECK(GetResult(State(100, 0, 0), 1000) == HALVE);
    BOOST_CHECK(!GetResult(State(99, 0, 0), 1000));
    BOOST_CHECK(!GetResult(State(100, 0, 0), 1001));
    BOOST_CHECK(!GetResult(State(0, 0, 0), 0) && !GetResult(State(0, 0, 0), 1000));
    BOOST_CHECK(GetResult(State(MAX_MONEY, 0, 0), MAX_MONEY) == HALVE);
    BOOST_CHECK(GetResult(State(MAX_MONEY / 10, 0, 0), MAX_MONEY) == HALVE);
    BOOST_CHECK(!GetResult(State(MAX_MONEY / 10 - 1, 0, 0), MAX_MONEY));
    // And two thirds must want the same.
    BOOST_CHECK(GetResult(State(200, 100, 0), 1000) == HALVE && GetResult(State(0, 100, 200), 1000) == DOUBLE);
    BOOST_CHECK(GetResult(State(0, 200, 100), 1000) == KEEP && GetResult(State(200, 50, 50), 1000) == HALVE);
    BOOST_CHECK(!GetResult(State(199, 100, 0), 1000) && !GetResult(State(200, 101, 0), 1000) && !GetResult(State(200, 50, 51), 1000));
    BOOST_CHECK(!GetResult(State(100, 100, 100), 1000));
}

BOOST_AUTO_TEST_CASE(what_counts)
{
    // The first and the last block of the vote
    for (const auto& [height, counts] : std::map<int, bool>{{100, false}, {101, true}, {114, true}, {115, false}, {121, false}, {140, false}}) {
        VoteCounter counter{SMALL, height, VoteState{}};
        counter.Add(Pays({{100, Votes(0, HALVE)}, {20, Votes(0, DOUBLE)}, {7, Votes(1, KEEP)}, {1000, OWNER}, {3, Votes(0, HALVE)}}));
        BOOST_CHECK(counter.Finish(1'000'000).votes == (counts ? State(103, 0, 20) : State(0, 0, 0)).votes);
    }
    // A coin counts until it is spent, up to and including the block of the count.
    for (const auto& [height, counts] : std::map<int, bool>{{101, true}, {120, true}, {121, true}, {122, false}, {140, false}}) {
        VoteCounter counter{SMALL, height, State(103, 0, 20)};
        if (height == 101) counter.Add(Pays({{103, Votes(0, HALVE)}, {20, Votes(0, DOUBLE)}})); // a new vote starts from nothing
        counter.Spend(Coin{CTxOut{100, Votes(0, HALVE)}, 101, false});
        BOOST_CHECK(counter.Finish(1'000'000).votes == (counts ? State(3, 0, 20) : State(103, 0, 20)).votes);
    }
    // Spending something that was never counted takes nothing back.
    VoteCounter counter{SMALL, 118, State(103, 0, 20)};
    counter.Spend(Coin{CTxOut{50, Votes(0, HALVE)}, 100, false}); // before the vote
    counter.Spend(Coin{CTxOut{50, Votes(0, HALVE)}, 115, false}); // after it
    counter.Spend(Coin{CTxOut{50, Votes(1, HALVE)}, 110, false}); // another vote
    counter.Spend(Coin{CTxOut{50, OWNER}, 110, false});
    BOOST_CHECK(counter.Finish(1'000'000).votes == State(103, 0, 20).votes);
    // A ballot of an earlier vote with the same position does not count later.
    VoteCounter later{SMALL, 145, State(9, 0, 0)};
    later.Spend(Coin{CTxOut{5, Votes(0, HALVE)}, 105, false});
    later.Spend(Coin{CTxOut{5, Votes(1, HALVE)}, 105, false});
    BOOST_CHECK(later.Finish(1'000'000).votes == State(9, 0, 0).votes);
}

BOOST_AUTO_TEST_CASE(when_the_cost_changes)
{
    VoteState state{State(200, 0, 0)};
    for (int height{102}; height <= 140; ++height) {
        state = Empty(height, state);
        BOOST_CHECK_EQUAL(state.next_fee, height < 121 ? 10 * COIN : 5 * COIN);
        BOOST_CHECK_EQUAL(state.fee, height < 128 ? 10 * COIN : 5 * COIN); // so block 129 is the first with the new cost
        BOOST_CHECK_EQUAL(state.votes[0], 200);
    }
    BOOST_CHECK_EQUAL(Empty(141, state).votes[0], 0);

    // The steps from the highest to the lowest cost, and back
    const auto step{[](CAmount fee, VoteAnswer answer) {
        VoteState state;
        state.fee = state.next_fee = fee;
        state.votes[int(answer) - 1] = 500;
        return Empty(121, state).next_fee;
    }};
    CAmount fee{TOKEN_LAUNCH_FEE};
    for (const CAmount next : {500'000'000, 250'000'000, 125'000'000, 62'500'000, 31'250'000, 15'625'000, 7'812'500, 3'906'250, 1'953'125, 1'000'000, 1'000'000}) {
        BOOST_CHECK_EQUAL(step(fee, KEEP), fee);
        BOOST_CHECK_EQUAL(fee = step(fee, HALVE), next);
    }
    for (const CAmount next : {2, 4, 8, 16, 32, 64, 128, 256, 512, 1000, 1000}) BOOST_CHECK_EQUAL(fee = step(fee, DOUBLE), next * COIN / 100);
}

BOOST_AUTO_TEST_CASE(random_votes_against_a_recount)
{
    // The state follows the votes block by block. A second way looks at all coins at the moment of the count.
    for (int round{0}; round < 200; ++round) {
        VoteState state;
        CAmount expected_fee{TOKEN_LAUNCH_FEE}, coming{TOKEN_LAUNCH_FEE};
        std::vector<Coin> coins;
        for (int height{95}; height <= 101 + 5 * 40; ++height) {
            const CAmount circulating{m_rng.randrange(20'000) + 1};
            VoteCounter counter{SMALL, height, state};
            for (int i{0}, n(m_rng.randrange(5)); i < n; ++i) {
                if (!coins.empty() && m_rng.randrange(3) == 0) {
                    const size_t which{m_rng.randrange(coins.size())};
                    counter.Spend(coins[which]);
                    coins.erase(coins.begin() + which);
                }
                const int about{std::max(0, SMALL.Vote(height) + int(m_rng.randrange(8) == 0) - int(m_rng.randrange(8) == 0))};
                const CTxOut out(m_rng.randrange(1000), Votes(about, VoteAnswer(1 + (m_rng.randrange(4) ? round % 3 : m_rng.randrange(3)))));
                counter.Add(Pays({{out.nValue, out.scriptPubKey}}));
                coins.emplace_back(out, height, false);
            }
            state = counter.Finish(circulating);

            const int vote{SMALL.Vote(height)}, start{SMALL.Start(std::max(vote, 0))};
            if (vote >= 0 && height <= start + 20) {
                std::array<CAmount, 3> sums{};
                for (const Coin& coin : coins) {
                    const Ballot ballot{*GetBallot(coin.out.scriptPubKey)};
                    if (ballot.vote == vote && int(coin.nHeight) >= start && int(coin.nHeight) < start + 14) sums[int(ballot.answer) - 1] += coin.out.nValue;
                }
                BOOST_REQUIRE(sums == state.votes);
                const CAmount total{sums[0] + sums[1] + sums[2]};
                if (height == start + 20 && total > 0 && total * 10 >= circulating) {
                    if (sums[0] * 3 >= total * 2) coming = std::max<CAmount>(expected_fee / 2, 1'000'000);
                    if (sums[2] * 3 >= total * 2) coming = std::min<CAmount>(expected_fee * 2, 1'000'000'000);
                }
            }
            if (vote >= 0 && height == start + 27) expected_fee = coming;
            BOOST_REQUIRE_EQUAL(state.fee, expected_fee);
            BOOST_REQUIRE_EQUAL(state.next_fee, coming);
        }
    }
}

BOOST_AUTO_TEST_CASE(mandatory_fee)
{
    const Consensus::Params params{CreateChainParams(ArgsManager{}, ChainType::MAIN)->GetConsensus()};
    const CTransaction launch{Pays({{0, MakeTokenLaunchScript({.symbol = "ICE", .name = "Ice", .decimals = 0, .supply = 1})}})};
    const auto minimum{[&](const VoteState& votes) { return GetMinimumFee(launch, GetFeeRules(params, 2'000'000, FeePot{}, votes)); }};
    BOOST_CHECK_EQUAL(minimum(VoteState{}) - minimum(State(0, 0, 0, 1'000'000)), 10 * COIN - 1'000'000);
    // Votes change nothing for other transactions.
    const CTransaction plain{Pays({{5, OWNER}})};
    BOOST_CHECK_EQUAL(GetMinimumFee(plain, GetFeeRules(params, 2'000'000, FeePot{}, VoteState{})), GetMinimumFee(plain, GetFeeRules(params, 2'000'000, FeePot{}, State(0, 0, 0, 1'000'000))));
}

BOOST_AUTO_TEST_CASE(block_index_on_disk)
{
    LOCK(::cs_main);
    CBlockIndex index;
    index.nHeight = 7;
    index.nTime = 1234;
    index.m_fee_pot.miners = 55;
    index.m_votes = State(1, 2, MAX_MONEY, 1'000'000);
    index.m_votes.next_fee = 2'000'000;
    DataStream stream;
    stream << CDiskBlockIndex{&index};
    const std::vector<std::byte> bytes(stream.begin(), stream.end());
    CDiskBlockIndex again;
    stream >> again;
    BOOST_CHECK(stream.empty() && again.m_votes == index.m_votes && again.m_fee_pot == index.m_fee_pot && again.nTime == 1234);

    // A file from before there were votes: the older version, and nothing after the fee pot.
    DataStream votes, version, old_version;
    votes << index.m_votes;
    int now{259901}, before{259900};
    version << VARINT_MODE(now, VarIntMode::NONNEGATIVE_SIGNED);
    old_version << VARINT_MODE(before, VarIntMode::NONNEGATIVE_SIGNED);
    BOOST_REQUIRE(std::equal(version.begin(), version.end(), bytes.begin()));
    DataStream old;
    old.write(std::span{old_version});
    old.write(std::span{bytes}.subspan(version.size(), bytes.size() - version.size() - votes.size()));
    CDiskBlockIndex from_old;
    old >> from_old;
    BOOST_CHECK(old.empty() && from_old.m_votes == VoteState{} && from_old.m_fee_pot == index.m_fee_pot && from_old.nTime == 1234 && from_old.nHeight == 7);
}

BOOST_AUTO_TEST_SUITE_END()
