// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#ifndef BITCOIN_CONSENSUS_MLDSA_RULES_H
#define BITCOIN_CONSENSUS_MLDSA_RULES_H

#include <consensus/consensus.h>

#include <atomic>

namespace Consensus {

/**
 * Whether this process follows Vigilum's rules for transactions (Params::mldsa). They are on for every
 * Vigilum network. Only regtest keeps Bitcoin's rules by default, for the inherited tests.
 *
 * Script checks and the rules for blocks use Params. This copy exists for code without access to it, such
 * as the size of a transaction. It is set when the network is chosen and never changes after that.
 */
inline std::atomic<bool> g_mldsa_rules{false};

/** The largest block, in bytes: 4 MB per minute, with a block every 20 seconds. */
inline constexpr unsigned int VIGILUM_MAX_BLOCK_SIZE{1'333'333};
/** Bitcoin's limit on signature checks for every 4 MB, for a third of the size. */
inline constexpr int64_t VIGILUM_MAX_BLOCK_SIGOPS_COST{26'664};

inline unsigned int MaxBlockSize()
{
    return g_mldsa_rules ? VIGILUM_MAX_BLOCK_SIZE : MAX_BLOCK_SERIALIZED_SIZE;
}

inline int64_t MaxBlockSigOpsCost()
{
    return g_mldsa_rules ? VIGILUM_MAX_BLOCK_SIGOPS_COST : MAX_BLOCK_SIGOPS_COST;
}

/** Every byte weighs 4 units, so signatures get no discount. */
inline unsigned int MaxBlockWeight()
{
    return g_mldsa_rules ? VIGILUM_MAX_BLOCK_SIZE * WITNESS_SCALE_FACTOR : MAX_BLOCK_WEIGHT;
}

} // namespace Consensus

#endif // BITCOIN_CONSENSUS_MLDSA_RULES_H
