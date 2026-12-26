// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <consensus/vote.h>

#include <coins.h>
#include <crypto/common.h>
#include <primitives/transaction.h>
#include <util/check.h>

#include <algorithm>
#include <limits>
#include <vector>

namespace Consensus {
namespace {
constexpr size_t DATA_SIZE{4 + 1};
constexpr size_t PREFIX_SIZE{1 + DATA_SIZE + 1};
constexpr size_t BALLOT_SCRIPT_SIZE{PREFIX_SIZE + 2 + 32};
} // namespace

bool IsBallotScript(const CScript& script)
{
    return script.size() == BALLOT_SCRIPT_SIZE && script[0] == DATA_SIZE && script[PREFIX_SIZE - 1] == OP_DROP &&
           script[PREFIX_SIZE] == OP_0 && script[PREFIX_SIZE + 1] == 32;
}

std::optional<Ballot> GetBallot(const CScript& script)
{
    if (!IsBallotScript(script)) return std::nullopt;
    const uint32_t vote{ReadLE32(script.data() + 1)};
    const uint8_t answer{script[1 + 4]};
    // CheckOutputTypes() refuses these outputs, so they never exist on the chain.
    if (vote > uint32_t{std::numeric_limits<int32_t>::max()} || answer < 1 || answer > 3) return std::nullopt;
    return Ballot{.vote = static_cast<int32_t>(vote), .answer = VoteAnswer{answer}};
}

CScript MakeBallotScript(const Ballot& ballot, const CScript& owner)
{
    Assert(owner.IsPayToWitnessScriptHash());
    std::vector<unsigned char> data(DATA_SIZE);
    WriteLE32(data.data(), static_cast<uint32_t>(ballot.vote));
    data[4] = static_cast<uint8_t>(ballot.answer);
    CScript script;
    script << data << OP_DROP;
    script.insert(script.end(), owner.begin(), owner.end());
    return script;
}

CScript WithoutBallot(const CScript& script)
{
    return IsBallotScript(script) ? CScript(script.begin() + PREFIX_SIZE, script.end()) : script;
}

VoteSchedule VoteSchedule::Create(int first, int blocks_per_day, int interval)
{
    Assert(first > 0 && blocks_per_day > 0 && interval > 28 * blocks_per_day);
    return {.first = first, .interval = interval, .voting = 14 * blocks_per_day, .count = 21 * blocks_per_day, .change = 28 * blocks_per_day};
}

bool HasQuorum(const VoteState& state, CAmount circulating)
{
    static_assert(MAX_MONEY <= std::numeric_limits<CAmount>::max() / 100);
    return state.Total() > 0 && state.Total() * 100 >= circulating * VOTE_QUORUM_PERCENT;
}

std::optional<VoteAnswer> GetResult(const VoteState& state, CAmount circulating)
{
    if (!HasQuorum(state, circulating)) return std::nullopt;
    for (const VoteAnswer answer : {VoteAnswer::HALVE, VoteAnswer::KEEP, VoteAnswer::DOUBLE}) {
        if (state.votes[static_cast<size_t>(answer) - 1] * 3 >= state.Total() * 2) return answer;
    }
    return std::nullopt;
}

VoteCounter::VoteCounter(const VoteSchedule& schedule, int height, const VoteState& previous)
    : m_schedule{schedule}, m_height{height}, m_vote{schedule.Vote(height)}, m_state{previous}
{
    if (m_vote >= 0 && m_schedule.Position(height) == 0) m_state.votes = {};
}

void VoteCounter::Spend(const Coin& coin)
{
    // After the count, nothing changes any more.
    if (m_vote < 0 || m_schedule.Position(m_height) >= m_schedule.count) return;
    // Only take back what Add() has counted.
    const int created{static_cast<int>(coin.nHeight)};
    if (m_schedule.Vote(created) != m_vote || m_schedule.Position(created) >= m_schedule.voting) return;
    if (const auto ballot{GetBallot(coin.out.scriptPubKey)}; ballot && ballot->vote == m_vote) {
        CAmount& votes{m_state.votes[static_cast<size_t>(ballot->answer) - 1]};
        votes -= coin.out.nValue;
        Assert(votes >= 0);
    }
}

void VoteCounter::Add(const CTransaction& tx)
{
    if (m_vote < 0 || m_schedule.Position(m_height) >= m_schedule.voting) return;
    for (const CTxOut& out : tx.vout) {
        if (const auto ballot{GetBallot(out.scriptPubKey)}; ballot && ballot->vote == m_vote) {
            m_state.votes[static_cast<size_t>(ballot->answer) - 1] += out.nValue;
        }
    }
}

VoteState VoteCounter::Finish(CAmount circulating)
{
    if (m_vote < 0) return m_state;
    if (m_schedule.Position(m_height) == m_schedule.count - 1) {
        const auto result{GetResult(m_state, circulating)};
        if (result == VoteAnswer::HALVE) m_state.next_fee = std::max(m_state.fee / 2, MIN_TOKEN_LAUNCH_FEE);
        if (result == VoteAnswer::DOUBLE) m_state.next_fee = std::min(m_state.fee * 2, TOKEN_LAUNCH_FEE);
    }
    // The state after a block holds the rules for the next one.
    if (m_schedule.Position(m_height) == m_schedule.change - 1) m_state.fee = m_state.next_fee;
    return m_state;
}

} // namespace Consensus
