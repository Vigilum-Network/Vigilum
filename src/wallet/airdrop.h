// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#ifndef BITCOIN_WALLET_AIRDROP_H
#define BITCOIN_WALLET_AIRDROP_H

#include <consensus/amount.h>
#include <consensus/issuance.h>
#include <primitives/transaction.h>
#include <util/result.h>

#include <vector>

namespace wallet {
class CWallet;
class CWalletTx;

struct ClaimableCoin {
    COutPoint outpoint;
    CTxOut out;
    CAmount bonus;
};

/** Airdrop bonus of a coin in the wallet that is worth more than the fee to claim it. Otherwise 0. */
CAmount GetClaimableBonus(const CWalletTx& wtx, const CTxOut& out, const Consensus::FeeRules& rules);

/** All unspent coins in the wallet with a bonus that is worth claiming. */
std::vector<ClaimableCoin> ListClaimableCoins(const CWallet& wallet);

/** Send a coin to a new address of the wallet, with its bonus. Every coin gets its own transaction, so that
 *  claiming does not show which coins belong together. */
util::Result<CTransactionRef> ClaimAirdrop(CWallet& wallet, const ClaimableCoin& coin);

} // namespace wallet

#endif // BITCOIN_WALLET_AIRDROP_H
