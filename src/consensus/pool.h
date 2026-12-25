// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#ifndef BITCOIN_CONSENSUS_POOL_H
#define BITCOIN_CONSENSUS_POOL_H

#include <consensus/amount.h>
#include <consensus/token.h>
#include <primitives/transaction.h>
#include <script/script.h>
#include <uint256.h>

#include <cstdint>
#include <optional>
#include <span>
#include <vector>

class CCoinsViewCache;

/**
 * Pools and swaps on Vigilum.
 *
 * For every token there is at most one pool. It holds VGLM and that token. Nobody has a key to it: only the rules below
 * can change it.
 *
 * To swap, or to put liquidity in or take it out, somebody pays into an order. That is an output with the script
 *     <57 bytes: kind (1), token (32), amount (8), second (8), minimum (8)> OP_DROP OP_0 <32 bytes: hash of the script of the owner>
 * A swap can also name the site that made it, and what that site asks:
 *     <91 bytes: the same 57, hash of the script of the site (32), rate in 1/10000 (2)> OP_DROP OP_0 <32 bytes: owner>
 * The settlement pays the site, always in VGLM, and only if the swap is carried out. Whoever buys pays this on top, and
 * for whoever sells it goes off the result. It does not change the price or the turn of a swap. The chain does not
 * know or prefer any site, and an order without one costs nothing extra.
 *
 * No signature can spend an order. A block with orders ends with one more transaction, the settlement. It has no
 * signatures. It spends the pools and all orders of the block, and pays the results to the owners. Every node calculates
 * the settlement itself and refuses a block if anything in it is different, so the miner has no choice about it. Orders
 * that cannot be carried out are paid back in the same settlement, so an order never stays behind.
 *
 * Price: all swaps with one pool in one block have the same price. With x VGLM and y tokens in the pool, and a VGLM and b
 * tokens that are swapped, it is (x + a) / (y + b). This leaves x * y as it was, so the order within a block does not count.
 *
 * Shares in a pool are tokens too, with an id of their own. They can be sent like any other token.
 *
 * The coin with a pool is not found at the id of a transaction, but always at the same place, GetPoolOutPoint(). So the
 * pools are part of the set of unspent coins, and blocks that are replaced restore them in the same way as all coins.
 */
namespace Consensus {

//! A transaction with this version is a settlement. It is valid only as the last one in a block with orders.
inline constexpr uint32_t SETTLEMENT_TX_VERSION{56};
//! A swap costs 0.30%, which stays in the pool for its owners. In units of 1/10000.
inline constexpr int64_t SWAP_FEE{30};
//! Shares of the first owner that nobody gets. So a pool is never empty, and rounding cannot cheat the second owner.
inline constexpr int64_t LOCKED_SHARES{1000};
//! Room in the settlement for one order, at most. Whoever makes the order also pays the mandatory fee for this.
inline constexpr int64_t ORDER_SETTLEMENT_VBYTES{380};

//! The most that a site can ask for a swap, 1%, in units of 1/10000. So a dishonest site cannot ask for everything.
inline constexpr int64_t MAX_SITE_RATE{100};
//! A smaller fee for a site is not charged, because it costs about this much to spend such a coin.
inline constexpr CAmount MIN_SITE_FEE{40'000};

enum class OrderKind : uint8_t {
    BUY = 1,    //!< Pay `amount` VGLM for at least `minimum` units of the token.
    SELL = 2,   //!< Pay `amount` units of the token for at least `minimum` VGLM.
    ADD = 3,    //!< Put at most `amount` units and at most `second` VGLM in the pool for at least `minimum` shares.
    REMOVE = 4, //!< Give back `amount` shares for at least `second` VGLM and at least `minimum` units.
};

struct Order {
    OrderKind kind{OrderKind::BUY};
    uint256 token;
    int64_t amount{0};
    int64_t second{0}; //!< 0 for swaps
    int64_t minimum{0};
    CScript owner; //!< Gets the result. An ordinary address.
    CScript site{}; //!< Gets the fee of the site. Empty if there is none. Only for swaps.
    int64_t site_rate{0}; //!< In units of 1/10000 of the VGLM in the swap. `minimum` does not include it.

    //! What the site gets for a swap with this much VGLM.
    CAmount SiteFee(CAmount vglm) const;

    //! VGLM that the order puts in. The output must hold at least this. What it holds on top goes back to the owner.
    CAmount Vglm() const { return kind == OrderKind::BUY ? amount + SiteFee(amount) : kind == OrderKind::ADD ? second : 0; }
    //! Tokens or shares that the order puts in.
    std::optional<TokenAmount> Tokens() const;
    friend bool operator==(const Order&, const Order&) = default;
};

struct Pool {
    CAmount vglm{0};
    int64_t tokens{0};
    int64_t shares{0}; //!< Including LOCKED_SHARES
    friend bool operator==(const Pool&, const Pool&) = default;
};

struct Swap {
    bool buys{true}; //!< Pays VGLM and gets tokens, or the other way around.
    int64_t amount{0};
    int64_t minimum{0};
};

/** Whether a script has the form of an order. Its numbers can still be invalid. */
bool IsOrderScript(const CScript& script);
CScript MakeOrderScript(const Order& order);
/** The order in an output, or nullopt if there is no valid one. */
std::optional<Order> GetOrder(const CTxOut& out);
/** The order in a transaction. A valid transaction has at most one. */
std::optional<Order> GetOrder(const CTransaction& tx);

bool IsPoolScript(const CScript& script);
CTxOut MakePoolOutput(const uint256& token, const Pool& pool);
/** The pool in an output, and the id of its token. */
std::optional<std::pair<uint256, Pool>> GetPool(const CTxOut& out);
/** Where the coin with the pool of this token is. */
COutPoint GetPoolOutPoint(const uint256& token);
/** The place of an output in the set of unspent coins. This is the ordinary one for everything but pools. */
COutPoint GetCoinOutPoint(const CTransaction& tx, uint32_t n);
/** The pool of a token after the last block, or nullopt if it has none. */
std::optional<Pool> FindPool(const CCoinsViewCache& coins, const uint256& token);
/** The id of the shares in the pool of this token. */
uint256 GetShareId(const uint256& token);

/**
 * Carry out all swaps of one block with one pool, at one price.
 *
 * Swaps whose minimum is not reached are refused. The swaps with the widest limit get their turn first. One is accepted
 * only if it and all that were accepted before it get their minimum. So an order that is refused in the end never takes
 * the place of another one.
 * @return what every swap gets, or nullopt if it is refused
 */
std::vector<std::optional<int64_t>> SwapAll(Pool& pool, std::span<const Swap> swaps);

/** How much worse the price of a swap is than that of the pool, in percent, without the fee. Only to show to people. */
double GetPriceImpact(const Pool& pool, bool buys, int64_t amount);

/** The `minimum` for an order that sells, so that its owner gets at least `result` after the fee of the site. Only for wallets. */
CAmount GetMinimumBeforeSiteFee(const Order& order, CAmount result);

struct Added {
    CAmount vglm;
    int64_t tokens;
    int64_t shares; //!< For the owner
};
/** Put liquidity in. An empty pool starts, with these amounts as its first price. Changes nothing if it is refused. */
std::optional<Added> AddLiquidity(Pool& pool, CAmount max_vglm, int64_t max_tokens, int64_t min_shares);

struct Removed {
    CAmount vglm;
    int64_t tokens;
};
std::optional<Removed> RemoveLiquidity(Pool& pool, int64_t shares, CAmount min_vglm, int64_t min_tokens);

inline bool IsSettlement(const CTransaction& tx) { return tx.version == SETTLEMENT_TX_VERSION; }

/**
 * Calculate the settlement of a block.
 * @param[in] txs    the transactions of the block, without a settlement. The coinbase does not matter.
 * @param[in] coins  must hold the pools after the block before this one
 * @return nullptr if there are no orders
 */
CTransactionRef MakeSettlement(std::span<const CTransactionRef> txs, const CCoinsViewCache& coins);

} // namespace Consensus

#endif // BITCOIN_CONSENSUS_POOL_H
