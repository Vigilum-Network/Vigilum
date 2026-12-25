// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <chainparams.h>
#include <coins.h>
#include <common/args.h>
#include <consensus/issuance.h>
#include <consensus/tx_verify.h>
#include <consensus/validation.h>
#include <primitives/transaction.h>
#include <streams.h>
#include <test/util/setup_common.h>
#include <util/chaintype.h>
#include <validation.h>

#include <boost/test/unit_test.hpp>

#include <vector>

using namespace Consensus;

BOOST_FIXTURE_TEST_SUITE(issuance_tests, BasicTestingSetup)

static constexpr CAmount TOTAL{5'400'000'000'000'000};

BOOST_AUTO_TEST_CASE(parameters)
{
    for (const ChainType chain : {ChainType::MAIN, ChainType::TESTNET4}) {
        const auto params{CreateChainParams(ArgsManager{}, chain)};
        const auto& issuance{params->GetConsensus().issuance};
        BOOST_CHECK_EQUAL(issuance.blocks_per_year, 1'577'880);
        BOOST_CHECK_EQUAL(issuance.initial_reward, 153'866'842);
        BOOST_CHECK_EQUAL(issuance.final_extra, 15'644'880);
    }
    BOOST_CHECK_EQUAL(MAX_MONEY, TOTAL);
    BOOST_CHECK(!CreateChainParams(ArgsManager{}, ChainType::REGTEST)->GetConsensus().issuance.Enabled());
}

//! Add up the reward of every single block.
BOOST_AUTO_TEST_CASE(every_block_adds_up_to_54_million)
{
    const auto params{CreateChainParams(ArgsManager{}, ChainType::MAIN)};
    const auto& consensus{params->GetConsensus()};
    const Issuance& issuance{consensus.issuance};
    const int last{54 * 1'577'880};

    BOOST_CHECK_EQUAL(GetBlockSubsidy(0, consensus), 0);
    CAmount sum{0}, previous{0};
    int wrong{0};
    for (int height{1}; height <= last + 1000; ++height) {
        const CAmount reward{GetBlockSubsidy(height, consensus)};
        sum += reward;
        if (sum > TOTAL) ++wrong;
        // The reward only changes at the start of a year, to 96% rounded down.
        if (height > 1 && height < last) {
            const bool new_year{(height - 1) % 1'577'880 == 0};
            if (reward != (new_year ? previous * 96 / 100 : previous)) ++wrong;
        }
        if (height % 100'003 == 0 || height % 1'577'880 <= 1) {
            if (issuance.IssuedUntil(height) != sum) ++wrong;
        }
        previous = reward;
    }
    BOOST_CHECK_EQUAL(wrong, 0);
    BOOST_CHECK_EQUAL(sum, TOTAL);

    // The table in doc/vigilum/00-ontwerp.md.
    const auto in_year{[&](int year) { return issuance.Reward((year - 1) * 1'577'880 + 1); }};
    BOOST_CHECK_EQUAL(in_year(1), 153'866'842);
    BOOST_CHECK_EQUAL(in_year(2), 147'712'168);
    BOOST_CHECK_EQUAL(in_year(5), 130'686'271);
    BOOST_CHECK_EQUAL(in_year(10), 106'558'016);
    BOOST_CHECK_EQUAL(in_year(20), 70'843'244);
    BOOST_CHECK_EQUAL(in_year(30), 47'098'897);
    BOOST_CHECK_EQUAL(in_year(40), 31'312'880);
    BOOST_CHECK_EQUAL(in_year(54), 17'681'542);
    BOOST_CHECK_EQUAL(issuance.Reward(last), 33'326'422);
    BOOST_CHECK_EQUAL(in_year(55), 0);
    BOOST_CHECK_EQUAL(issuance.Reward(108 * 1'577'880), 0);
}

BOOST_AUTO_TEST_CASE(short_years_also_add_up)
{
    for (const int blocks : {1, 2, 3, 10, 144, 9'999}) {
        const Issuance issuance{Issuance::Create(blocks)};
        CAmount sum{0};
        for (int height{0}; height <= 55 * blocks; ++height) {
            sum += issuance.Reward(height);
            BOOST_REQUIRE_EQUAL(issuance.IssuedUntil(height), sum);
        }
        BOOST_CHECK_EQUAL(sum, TOTAL);
    }
}

//! Run the real rules over every block of 108 years and count every coin.
static void Simulate(FastRandomContext& rng, CAmount max_locked_per_block, int claim_percent)
{
    const Issuance issuance{Issuance::Create(BLOCKS_PER_YEAR)};
    const int snapshot_height{54 * BLOCKS_PER_YEAR}, claim_end{59 * BLOCKS_PER_YEAR}, end{108 * BLOCKS_PER_YEAR};
    FeePot pot;
    CAmount issued{0}, outside{0}, airdrop{0}, claimed_total{0};
    CAmount low{MAX_MONEY}, high{0};
    int wrong{0};
    for (int height{1}; height <= end + 10; ++height) {
        const CAmount reward{height <= snapshot_height + 1 ? issuance.Reward(height) : 0};
        issued += reward;
        CAmount locked{0}, claimed{0};
        const bool can_claim{height > snapshot_height && height <= claim_end};
        if (height <= snapshot_height) {
            locked = std::min<CAmount>(max_locked_per_block ? rng.randrange(max_locked_per_block + 1) : 0, outside);
        } else if (can_claim && height % 1000 == 0) {
            claimed = airdrop * claim_percent / 100 / (5 * BLOCKS_PER_YEAR / 1000 + 1);
        }
        const auto update{UpdateFeePot(issuance, height, pot, locked, claimed)};
        if (!update) BOOST_FAIL("more claimed than the airdrop holds");
        pot = update->pot;
        outside += reward + update->payout + claimed - locked;
        claimed_total += claimed;

        if (height == snapshot_height) {
            airdrop = pot.airdrop;
            if (issued != TOTAL || pot.airdrop != pot.snapshot * 5 / 100 || pot.Total() != pot.snapshot) ++wrong;
        }
        if (height <= snapshot_height && update->payout != 0) ++wrong;
        if (height == claim_end && pot.airdrop != 0) ++wrong;
        // Equal parts in years 60-108.
        if (height > claim_end && height <= end) {
            low = std::min(low, update->payout);
            high = std::max(high, update->payout);
        }
        if (pot.miners < 0 || pot.airdrop < 0 || outside < 0 || outside > TOTAL) ++wrong;
        if (outside + pot.Total() != issued) ++wrong;
        if (height >= end && pot.Total() != 0) ++wrong;
        if (height > end && update->payout != 0) ++wrong;
    }
    BOOST_CHECK_EQUAL(wrong, 0);
    BOOST_CHECK(high - low <= 1);
    BOOST_CHECK_EQUAL(outside, TOTAL);
    BOOST_CHECK(claimed_total <= airdrop);
}

BOOST_AUTO_TEST_CASE(pot_over_108_years_empty) { Simulate(m_rng, 0, 0); }
BOOST_AUTO_TEST_CASE(pot_over_108_years_normal) { Simulate(m_rng, 1'333'333, 60); }
// Every block of 54 years filled, and nobody claims.
BOOST_AUTO_TEST_CASE(pot_over_108_years_full_blocks) { Simulate(m_rng, 26'666'660, 0); }
BOOST_AUTO_TEST_CASE(pot_over_108_years_all_claimed) { Simulate(m_rng, 1'333'333, 100); }

BOOST_AUTO_TEST_CASE(airdrop_shares)
{
    for (int round{0}; round < 200; ++round) {
        const CAmount snapshot{m_rng.randrange(TOTAL / 2)};
        const FeeRules::Claim claim{.snapshot_height = 100, .airdrop = snapshot * 5 / 100, .circulating = TOTAL - snapshot};
        // Divide all circulating coins at random and claim everything.
        CAmount left{claim.circulating}, paid{0};
        int coins{0};
        while (left > 0) {
            const CAmount coin{coins == 500 ? left : m_rng.randrange(left) + 1};
            left -= coin;
            ++coins;
            const CAmount bonus{GetAirdropBonus(coin, 100, claim)};
            paid += bonus;
            BOOST_CHECK_EQUAL(GetAirdropBonus(coin, 101, claim), 0);
        }
        BOOST_CHECK(paid <= claim.airdrop);
        BOOST_CHECK(claim.airdrop - paid <= coins); // at most one unit of rounding per coin
        BOOST_CHECK_EQUAL(GetAirdropBonus(claim.circulating, 1, claim), claim.airdrop);
    }
}

BOOST_AUTO_TEST_CASE(rules_per_period)
{
    const Issuance issuance{Issuance::Create(10)};
    const FeePot pot{.miners = 950, .airdrop = 50, .snapshot = 1000};
    for (const auto& [height, to_pot, claim] : std::vector<std::tuple<int, bool, bool>>{
             {1, true, false}, {540, true, false}, {541, false, true}, {590, false, true}, {591, false, false}, {1080, false, false}, {1081, false, false}}) {
        const FeeRules rules{GetFeeRules(issuance, height, pot)};
        BOOST_CHECK_EQUAL(rules.minimum_per_vbyte, 10);
        BOOST_CHECK_EQUAL(rules.minimum_to_pot, to_pot);
        BOOST_CHECK_EQUAL(rules.claim.has_value(), claim);
    }
    BOOST_CHECK(!UpdateFeePot(issuance, 541, pot, 0, 51));
    BOOST_CHECK(UpdateFeePot(issuance, 541, pot, 0, 50));
    BOOST_CHECK(!UpdateFeePot(issuance, 540, pot, 0, 1));
    BOOST_CHECK(!UpdateFeePot(issuance, 591, FeePot{.miners = 1000, .airdrop = 0, .snapshot = 1000}, 0, 1));
}

BOOST_AUTO_TEST_CASE(transaction_checks)
{
    CCoinsViewCache view{&CoinsViewEmpty::Get()};
    CMutableTransaction mtx;
    for (uint32_t n{0}; n < 2; ++n) {
        const COutPoint prevout{Txid::FromUint256(uint256::ONE), n};
        // Coin 0 is in the snapshot, coin 1 is one block too late.
        view.AddCoin(prevout, Coin{CTxOut{TOTAL / 4, CScript{} << OP_TRUE}, /*nHeightIn=*/540 + int(n), /*fCoinBaseIn=*/false}, false);
        mtx.vin.emplace_back(prevout);
    }
    mtx.vout.emplace_back(0, CScript{} << OP_TRUE);
    const Issuance issuance{Issuance::Create(10)};
    const FeePot pot{.miners = 950'000'000, .airdrop = 50'000'000, .snapshot = 1'000'000'000};
    const CAmount in{TOTAL / 4 * 2};
    const CAmount minimum{10 * CAmount((GetTransactionWeight(CTransaction{mtx}) + 3) / 4)};
    const CAmount bonus{12'500'002}; // floor(1.35e15 * 5e7 / (5.4e15 - 1e9))

    const auto check{[&](uint32_t version, int height, CAmount out, CAmount expected_fee, const std::string& reason) {
        mtx.version = version;
        mtx.vout[0].nValue = out;
        TxValidationState state;
        CAmount fee{-1};
        const bool ok{CheckTxInputs(CTransaction{mtx}, state, view, height, fee, GetFeeRules(issuance, height, pot))};
        BOOST_CHECK_EQUAL(ok, reason.empty());
        BOOST_CHECK_EQUAL(state.GetRejectReason(), reason);
        if (ok) BOOST_CHECK_EQUAL(fee, expected_fee);
    }};
    // The minimum fee applies in every year.
    for (const int height : {541, 591, 1080, 2000}) {
        check(2, height, in - minimum, minimum, "");
        check(2, height, in - minimum + 1, 0, "bad-txns-fee-below-minimum");
        check(2, height, in + 1, 0, "bad-txns-in-belowout");
    }
    // Claims: only with the claim version, only in years 55-59, only for the coin in the snapshot.
    for (const int height : {541, 590}) {
        check(55, height, in + bonus - minimum, minimum, "");
        check(55, height, in + bonus - minimum + 1, 0, "bad-txns-fee-below-minimum");
        check(55, height, in + bonus + 1, 0, "bad-txns-in-belowout");
        check(2, height, in + bonus - minimum, 0, "bad-txns-in-belowout");
    }
    check(55, 591, in + bonus - minimum, 0, "bad-txns-in-belowout");
    check(55, 591, in - minimum, minimum, "");
}

BOOST_AUTO_TEST_CASE(pot_is_stored)
{
    DataStream stream;
    const FeePot pot{.miners = TOTAL, .airdrop = 127, .snapshot = 128};
    stream << pot;
    FeePot copy;
    stream >> copy;
    BOOST_CHECK(copy == pot);
    BOOST_CHECK(stream.empty());
}

BOOST_AUTO_TEST_SUITE_END()
