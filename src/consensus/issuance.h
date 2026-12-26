// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#ifndef BITCOIN_CONSENSUS_ISSUANCE_H
#define BITCOIN_CONSENSUS_ISSUANCE_H

#include <consensus/amount.h>
#include <consensus/consensus.h>
#include <consensus/vote.h>
#include <serialize.h>

#include <cstdint>
#include <optional>

class CCoinsViewCache;
class CTransaction;

/**
 * Vigilum's money rules. All arithmetic is in integers.
 *
 * Years 1-54:   new coins, 4% less each year, exactly MAX_MONEY in total. The
 *               mandatory minimum fee of every transaction is locked in the fee
 *               pot; anything paid on top of it goes to the miner.
 * End of 54:    the pot is split: 5% for the airdrop, 95% for miners.
 * Years 55-108: miners receive their part of the pot in equal parts per block,
 *               plus all new fees.
 * Years 55-59:  coins that existed at the end of year 54 can claim their share
 *               of the airdrop. What is left moves to the miners' part.
 *
 * The pot is not an address and has no key. It is a number that every node
 * computes for every block. After every block:
 *     coins in circulation + pot = coins issued so far
 */
namespace Consensus {

inline constexpr int ISSUANCE_YEARS{54};
inline constexpr int CLAIM_END_YEAR{59};
inline constexpr int PAYOUT_END_YEAR{108};
inline constexpr int AIRDROP_PERCENT{5};
//! 365.25 days of blocks of 20 seconds.
inline constexpr int BLOCKS_PER_YEAR{1'577'880};
//! Mandatory fee per virtual byte, in the smallest unit.
inline constexpr CAmount MINIMUM_FEE_PER_VBYTE{10};
//! A transaction with this version claims the airdrop for its inputs.
inline constexpr uint32_t CLAIM_TX_VERSION{55};

struct Issuance {
    //! 0 means that Vigilum's rules are off and Bitcoin's schedule applies. That is only so on
    //! regtest by default, and on the inherited chains that refuse to start.
    int blocks_per_year{0};
    //! Reward per block in year 1.
    CAmount initial_reward{0};
    //! Rounding remainder, paid by the last block of year 54.
    CAmount final_extra{0};

    //! Find the largest first-year reward that stays within MAX_MONEY, and the remainder.
    static Issuance Create(int blocks_per_year);

    bool Enabled() const { return blocks_per_year > 0; }
    //! Last block of the given year. Year 1 starts at height 1: the genesis block has no reward.
    int LastHeight(int year) const { return year * blocks_per_year; }
    //! Year of a block, starting at 1. The genesis block is counted as year 1.
    int Year(int height) const { return height <= 0 ? 1 : (height - 1) / blocks_per_year + 1; }
    //! New coins in the block at this height.
    CAmount Reward(int height) const;
    //! All new coins up to and including the block at this height.
    CAmount IssuedUntil(int height) const;
};

/** The fee pot after a block. */
struct FeePot {
    //! Locked for miners.
    CAmount miners{0};
    //! Locked for the airdrop and not claimed yet.
    CAmount airdrop{0};
    //! The whole pot at the end of year 54; 0 before that.
    CAmount snapshot{0};

    CAmount Total() const { return miners + airdrop; }
    friend bool operator==(const FeePot&, const FeePot&) = default;

    SERIALIZE_METHODS(FeePot, obj)
    {
        READWRITE(VARINT_MODE(obj.miners, VarIntMode::NONNEGATIVE_SIGNED),
                  VARINT_MODE(obj.airdrop, VarIntMode::NONNEGATIVE_SIGNED),
                  VARINT_MODE(obj.snapshot, VarIntMode::NONNEGATIVE_SIGNED));
    }
};

/** What the money rules demand from the transactions in one block. */
struct Params;

struct FeeRules {
    //! Mandatory fee per virtual byte.
    CAmount minimum_per_vbyte{0};
    //! Whether the mandatory fee goes to the pot. If not, miners receive it.
    bool minimum_to_pot{false};
    //! Only set while the airdrop can be claimed.
    struct Claim {
        int snapshot_height;
        CAmount airdrop;     //!< Total amount of the airdrop.
        CAmount circulating; //!< All coins outside the pot at the snapshot.
    };
    std::optional<Claim> claim;
    int coinbase_maturity{COINBASE_MATURITY};
    //! Mandatory fee for the launch of a token, on top of the one for its size.
    CAmount token_launch_fee{TOKEN_LAUNCH_FEE};
};

/** Rules for a block at `height`, given the pot and the votes after the block before it. */
FeeRules GetFeeRules(const Issuance& issuance, int height, const FeePot& previous);
FeeRules GetFeeRules(const Params& params, int height, const FeePot& previous, const VoteState& votes);

CAmount GetMinimumFee(const CTransaction& tx, const FeeRules& rules);

/** Airdrop bonus for one coin, rounded down. */
CAmount GetAirdropBonus(CAmount value, int coin_height, const FeeRules::Claim& claim);

/** Airdrop bonus for all inputs of a transaction. 0 unless it is a claim within the claim period.
 *  Precondition: all inputs are available and their values are in range. */
CAmount GetAirdropBonus(const CTransaction& tx, const CCoinsViewCache& inputs, const FeeRules& rules);

struct FeePotUpdate {
    //! What the miner takes out of the pot in this block.
    CAmount payout{0};
    FeePot pot;
};

/**
 * Compute the pot after a block.
 * @param[in] locked_fees  mandatory fees in this block that go to the pot
 * @param[in] claimed      airdrop bonuses in this block
 * @return nullopt if more is claimed than the airdrop holds
 */
std::optional<FeePotUpdate> UpdateFeePot(const Issuance& issuance, int height, const FeePot& previous, CAmount locked_fees, CAmount claimed);

} // namespace Consensus

#endif // BITCOIN_CONSENSUS_ISSUANCE_H
