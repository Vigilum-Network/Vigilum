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

/** Every byte weighs 4 units, so signatures get no discount. A block is at most 4 MB. */
inline unsigned int MaxBlockWeight()
{
    return g_mldsa_rules ? MAX_BLOCK_SERIALIZED_SIZE * WITNESS_SCALE_FACTOR : MAX_BLOCK_WEIGHT;
}

} // namespace Consensus

#endif // BITCOIN_CONSENSUS_MLDSA_RULES_H
