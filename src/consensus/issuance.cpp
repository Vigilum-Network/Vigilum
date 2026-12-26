// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <consensus/issuance.h>

#include <consensus/pool.h>
#include <consensus/token.h>
#include <consensus/params.h>

#include <arith_uint256.h>
#include <coins.h>
#include <consensus/consensus.h>
#include <consensus/validation.h>
#include <primitives/transaction.h>
#include <util/check.h>

#include <algorithm>

namespace Consensus {
namespace {
CAmount NextYear(CAmount reward) { return reward * 96 / 100; }

//! Sum over years 1-54, without the remainder.
CAmount Total(CAmount reward, int blocks_per_year)
{
    CAmount total{0};
    for (int year{1}; year <= ISSUANCE_YEARS; ++year) {
        total += reward * blocks_per_year;
        reward = NextYear(reward);
    }
    return total;
}
} // namespace

Issuance Issuance::Create(int blocks_per_year)
{
    Assert(blocks_per_year > 0 && blocks_per_year <= BLOCKS_PER_YEAR);
    // `low` always fits, `high` never does: year 1 alone would issue more than everything.
    CAmount low{0}, high{MAX_MONEY / blocks_per_year + 1};
    while (high - low > 1) {
        const CAmount middle{low + (high - low) / 2};
        (Total(middle, blocks_per_year) <= MAX_MONEY ? low : high) = middle;
    }
    return {.blocks_per_year = blocks_per_year, .initial_reward = low, .final_extra = MAX_MONEY - Total(low, blocks_per_year)};
}

CAmount Issuance::Reward(int height) const
{
    if (height <= 0 || height > LastHeight(ISSUANCE_YEARS)) return 0;
    CAmount reward{initial_reward};
    for (int year{Year(height)}; year > 1; --year) reward = NextYear(reward);
    if (height == LastHeight(ISSUANCE_YEARS)) reward += final_extra;
    return reward;
}

CAmount Issuance::IssuedUntil(int height) const
{
    if (height >= LastHeight(ISSUANCE_YEARS)) return MAX_MONEY;
    CAmount total{0}, reward{initial_reward};
    for (int left{std::max(height, 0)}; left > 0; left -= blocks_per_year) {
        total += reward * std::min(left, blocks_per_year);
        reward = NextYear(reward);
    }
    return total;
}

FeeRules GetFeeRules(const Params& params, int height, const FeePot& previous, const VoteState& votes)
{
    FeeRules rules{GetFeeRules(params.issuance, height, previous)};
    rules.coinbase_maturity = params.coinbase_maturity;
    rules.token_launch_fee = votes.fee;
    return rules;
}

FeeRules GetFeeRules(const Issuance& issuance, int height, const FeePot& previous)
{
    FeeRules rules;
    if (!issuance.Enabled()) return rules;
    rules.minimum_per_vbyte = MINIMUM_FEE_PER_VBYTE;
    const int snapshot_height{issuance.LastHeight(ISSUANCE_YEARS)};
    rules.minimum_to_pot = height <= snapshot_height;
    if (height > snapshot_height && height <= issuance.LastHeight(CLAIM_END_YEAR)) {
        rules.claim = {.snapshot_height = snapshot_height,
                       .airdrop = previous.snapshot * AIRDROP_PERCENT / 100,
                       .circulating = MAX_MONEY - previous.snapshot};
    }
    return rules;
}

CAmount GetMinimumFee(const CTransaction& tx, const FeeRules& rules)
{
    // The room that a settlement takes is paid by the orders in it.
    if (rules.minimum_per_vbyte == 0 || IsSettlement(tx)) return 0;
    const int64_t settlement_vbytes{GetOrder(tx) ? ORDER_SETTLEMENT_VBYTES : 0};
    const CAmount fee{rules.minimum_per_vbyte * ((GetTransactionWeight(tx) + WITNESS_SCALE_FACTOR - 1) / WITNESS_SCALE_FACTOR + settlement_vbytes)};
    return GetTokenLaunch(tx) ? fee + rules.token_launch_fee : fee;
}

CAmount GetAirdropBonus(CAmount value, int coin_height, const FeeRules::Claim& claim)
{
    if (coin_height > claim.snapshot_height || claim.circulating <= 0) return 0;
    // The product does not fit in 64 bits.
    const arith_uint256 bonus{arith_uint256(value) * arith_uint256(claim.airdrop) / arith_uint256(claim.circulating)};
    return bonus.GetLow64();
}

CAmount GetAirdropBonus(const CTransaction& tx, const CCoinsViewCache& inputs, const FeeRules& rules)
{
    if (!rules.claim || tx.version != CLAIM_TX_VERSION) return 0;
    CAmount bonus{0};
    for (const CTxIn& in : tx.vin) {
        const Coin& coin{inputs.AccessCoin(in.prevout)};
        // Coins in the mempool have a height far above the snapshot, so they get nothing.
        bonus += GetAirdropBonus(coin.out.nValue, coin.nHeight, *rules.claim);
    }
    return bonus;
}

std::optional<FeePotUpdate> UpdateFeePot(const Issuance& issuance, int height, const FeePot& previous, CAmount locked_fees, CAmount claimed)
{
    FeePotUpdate update{.pot = previous};
    if (!issuance.Enabled() || height <= 0) return update;
    FeePot& pot{update.pot};
    const int snapshot_height{issuance.LastHeight(ISSUANCE_YEARS)};

    if (height <= snapshot_height) {
        if (claimed != 0) return std::nullopt;
        pot.miners += locked_fees;
        if (height == snapshot_height) {
            pot.snapshot = pot.miners;
            pot.airdrop = pot.snapshot * AIRDROP_PERCENT / 100;
            pot.miners -= pot.airdrop;
        }
        return update;
    }

    if (claimed < 0 || claimed > pot.airdrop) return std::nullopt;
    pot.airdrop -= claimed;

    // Dividing what is left by the blocks that are left gives equal parts (at most one unit apart)
    // and empties the pot in the last block, so rounding never leaves anything behind.
    const int blocks_left{issuance.LastHeight(PAYOUT_END_YEAR) - height + 1};
    if (blocks_left > 0) {
        update.payout = pot.miners / blocks_left;
        pot.miners -= update.payout;
    }

    if (height == issuance.LastHeight(CLAIM_END_YEAR)) {
        pot.miners += pot.airdrop;
        pot.airdrop = 0;
    }
    return update;
}

} // namespace Consensus
