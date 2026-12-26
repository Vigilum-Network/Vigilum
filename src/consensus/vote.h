// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#ifndef BITCOIN_CONSENSUS_VOTE_H
#define BITCOIN_CONSENSUS_VOTE_H

#include <consensus/amount.h>
#include <consensus/token.h>
#include <script/script.h>
#include <serialize.h>

#include <array>
#include <cstdint>
#include <optional>

class Coin;
class CTransaction;

/**
 * Votes about the cost of launching a token. This is the only thing that a vote can change, and only between
 * MIN_TOKEN_LAUNCH_FEE and TOKEN_LAUNCH_FEE.
 *
 * There is a vote every three months, with three answers: halve the cost, keep it, or double it. Whoever has VGLM votes by
 * paying it to themselves in an output with the script
 *     <5 bytes: number of the vote (4, little endian), answer (1)> OP_DROP OP_0 <32 bytes: hash of the script of the owner>
 * The coins stay with their owner, who can spend them at any time. They count if
 *  - the output is in a block of the first part of the vote with that number, and
 *  - it is still unspent when the votes are counted.
 * A coin is in one place only, so it cannot count twice.
 *
 * Every node keeps the count in a number for each block (VoteState), in the same way as the fee pot. So blocks that are
 * replaced take their votes with them, and nobody has to look through all coins to count.
 */
namespace Consensus {

//! Votes can never bring the cost of a token below this.
inline constexpr CAmount MIN_TOKEN_LAUNCH_FEE{COIN / 100};
//! A result counts only if this part of all coins outside the fee pot votes.
inline constexpr int VOTE_QUORUM_PERCENT{10};

enum class VoteAnswer : uint8_t {
    HALVE = 1,
    KEEP = 2,
    DOUBLE = 3,
};

struct Ballot {
    int32_t vote{0}; //!< The number of the vote. The first one is 0.
    VoteAnswer answer{VoteAnswer::KEEP};
    friend bool operator==(const Ballot&, const Ballot&) = default;
};

/** Whether a script has the form of a ballot. Its numbers can still be invalid. */
bool IsBallotScript(const CScript& script);
/** The ballot in an output, or nullopt if there is no valid one. */
std::optional<Ballot> GetBallot(const CScript& script);
CScript MakeBallotScript(const Ballot& ballot, const CScript& owner);
/** The script of a ballot without the part about the vote. */
CScript WithoutBallot(const CScript& script);

/** When votes are. All lengths are in blocks, counted from the first block of a vote. */
struct VoteSchedule {
    int first{0};    //!< Height of the first block of the first vote. 0 means that there are no votes.
    int interval{0}; //!< From one vote to the next
    int voting{0};   //!< In these blocks people can vote
    int count{0};    //!< After this many blocks the votes are counted. Until then, the coins must stay where they are.
    int change{0};   //!< After this many blocks the new cost starts

    static VoteSchedule Create(int first, int blocks_per_day, int interval);

    //! The number of the vote that a block belongs to, or -1 before the first one.
    int Vote(int height) const { return first == 0 || height < first ? -1 : (height - first) / interval; }
    //! How many blocks of the vote there are before this one. Only valid if there is a vote.
    int Position(int height) const { return (height - first) % interval; }
    int Start(int vote) const { return first + vote * interval; }
    //! Whether spending a ballot for this vote in a block at this height takes the vote back.
    bool Holds(int vote, int height) const { return Vote(height) == vote && Position(height) < count; }
};

/** The cost of a token and the count of the votes, after a block. */
struct VoteState {
    CAmount fee{TOKEN_LAUNCH_FEE};      //!< What the launch of a token costs in the next block
    CAmount next_fee{TOKEN_LAUNCH_FEE}; //!< The result of the last vote. Different from `fee` only until the new cost starts.
    //! Coins for every answer. They stay as they are from the count until the next vote.
    std::array<CAmount, 3> votes{};

    CAmount Total() const { return votes[0] + votes[1] + votes[2]; }
    friend bool operator==(const VoteState&, const VoteState&) = default;

    SERIALIZE_METHODS(VoteState, obj)
    {
        READWRITE(VARINT_MODE(obj.fee, VarIntMode::NONNEGATIVE_SIGNED), VARINT_MODE(obj.next_fee, VarIntMode::NONNEGATIVE_SIGNED));
        for (auto& votes : obj.votes) READWRITE(VARINT_MODE(votes, VarIntMode::NONNEGATIVE_SIGNED));
    }
};

/** Whether enough coins voted, with `circulating` coins outside the fee pot. */
bool HasQuorum(const VoteState& state, CAmount circulating);
/** The answer that at least two thirds of the votes want, or nullopt if there is none or too few coins voted. */
std::optional<VoteAnswer> GetResult(const VoteState& state, CAmount circulating);

/** Follows the votes in one block. */
class VoteCounter
{
    const VoteSchedule& m_schedule;
    const int m_height;
    const int m_vote;
    VoteState m_state;

public:
    VoteCounter(const VoteSchedule& schedule, int height, const VoteState& previous);
    /** Take back the vote of a coin that is spent in this block. */
    void Spend(const Coin& coin);
    /** Add the votes in the outputs of a transaction. */
    void Add(const CTransaction& tx);
    /** Call after all transactions. `circulating` is the number of coins outside the fee pot after this block. */
    VoteState Finish(CAmount circulating);
};

} // namespace Consensus

#endif // BITCOIN_CONSENSUS_VOTE_H
