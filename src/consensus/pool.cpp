// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <consensus/pool.h>

#include <arith_uint256.h>
#include <coins.h>
#include <consensus/mldsa_rules.h>
#include <crypto/common.h>
#include <hash.h>
#include <util/check.h>

#include <algorithm>
#include <map>
#include <numeric>

namespace Consensus {
namespace {
constexpr size_t ORDER_DATA_SIZE{1 + 32 + 3 * 8};
constexpr size_t ORDER_PREFIX_SIZE{1 + ORDER_DATA_SIZE + 1};
constexpr size_t OWNER_SIZE{2 + 32};
constexpr size_t ORDER_SCRIPT_SIZE{ORDER_PREFIX_SIZE + OWNER_SIZE};
// With a site. This is too long for a push with one byte in front.
constexpr size_t SITE_ORDER_DATA_SIZE{ORDER_DATA_SIZE + 32 + 2};
constexpr size_t SITE_ORDER_PREFIX_SIZE{2 + SITE_ORDER_DATA_SIZE + 1};
constexpr size_t SITE_ORDER_SCRIPT_SIZE{SITE_ORDER_PREFIX_SIZE + OWNER_SIZE};

constexpr size_t POOL_DATA_SIZE{32 + 2 * 8};
constexpr size_t POOL_SCRIPT_SIZE{1 + POOL_DATA_SIZE + 1};

// All amounts are below 2^63, so products of two of them fit easily. Nothing here rounds before the last step.
arith_uint256 Big(int64_t n) { return arith_uint256{static_cast<uint64_t>(n)}; }
arith_uint256 Mul(int64_t a, int64_t b) { return Big(a) * Big(b); }

int64_t Small(const arith_uint256& n)
{
    Assert(n.bits() < 64);
    return static_cast<int64_t>(n.GetLow64());
}
//! a * b / c, rounded down
int64_t Share(int64_t a, int64_t b, int64_t c) { return Small(Mul(a, b) / Big(c)); }
//! a * b / c, rounded up
int64_t ShareUp(int64_t a, int64_t b, int64_t c) { return Small((Mul(a, b) + Big(c - 1)) / Big(c)); }

//! Square root of a * b, rounded down
int64_t RootOfProduct(int64_t a, int64_t b)
{
    const arith_uint256 square{Mul(a, b)};
    int64_t root{0};
    for (int bit{62}; bit >= 0; --bit) {
        const int64_t next{root | (int64_t{1} << bit)};
        if (Mul(next, next) <= square) root = next;
    }
    return root;
}

//! The part of a swap that counts for the price
int64_t WithoutFee(int64_t amount)
{
    return amount - amount / 10'000 * SWAP_FEE - (amount % 10'000 * SWAP_FEE + 9'999) / 10'000;
}

bool HasSite(const CScript& script) { return script.size() == SITE_ORDER_SCRIPT_SIZE; }
} // namespace

CAmount Order::SiteFee(CAmount vglm) const
{
    const CAmount fee{vglm / 10'000 * site_rate + vglm % 10'000 * site_rate / 10'000};
    return fee < MIN_SITE_FEE ? 0 : fee;
}

std::optional<TokenAmount> Order::Tokens() const
{
    if (kind == OrderKind::BUY) return std::nullopt;
    return TokenAmount{kind == OrderKind::REMOVE ? GetShareId(token) : token, amount};
}

bool IsOrderScript(const CScript& script)
{
    const bool site{HasSite(script)};
    if (!site && script.size() != ORDER_SCRIPT_SIZE) return false;
    const size_t prefix{site ? SITE_ORDER_PREFIX_SIZE : ORDER_PREFIX_SIZE};
    return (site ? script[0] == OP_PUSHDATA1 && script[1] == SITE_ORDER_DATA_SIZE : script[0] == ORDER_DATA_SIZE) &&
           script[prefix - 1] == OP_DROP && script[prefix] == OP_0 && script[prefix + 1] == 32;
}

CScript MakeOrderScript(const Order& order)
{
    Assert(order.owner.IsPayToWitnessScriptHash());
    const bool site{!order.site.empty()};
    Assert(!site || order.site.IsPayToWitnessScriptHash());
    std::vector<unsigned char> data(ORDER_DATA_SIZE);
    data[0] = static_cast<unsigned char>(order.kind);
    std::copy(order.token.begin(), order.token.end(), data.begin() + 1);
    WriteLE64(data.data() + 33, static_cast<uint64_t>(order.amount));
    WriteLE64(data.data() + 41, static_cast<uint64_t>(order.second));
    WriteLE64(data.data() + 49, static_cast<uint64_t>(order.minimum));
    if (site) {
        data.insert(data.end(), order.site.begin() + 2, order.site.end());
        data.push_back(static_cast<unsigned char>(order.site_rate));
        data.push_back(static_cast<unsigned char>(order.site_rate >> 8));
    }
    CScript script;
    script << data << OP_DROP;
    script.insert(script.end(), order.owner.begin(), order.owner.end());
    return script;
}

std::optional<Order> GetOrder(const CTxOut& out)
{
    const CScript& script{out.scriptPubKey};
    if (!IsOrderScript(script)) return std::nullopt;
    const bool site{HasSite(script)};
    const unsigned char* data{script.data() + (site ? 2 : 1)};
    if (data[0] < uint8_t(OrderKind::BUY) || data[0] > uint8_t(OrderKind::REMOVE)) return std::nullopt;
    Order order;
    order.kind = static_cast<OrderKind>(data[0]);
    std::copy_n(data + 1, 32, order.token.begin());
    order.amount = static_cast<int64_t>(ReadLE64(data + 33));
    order.second = static_cast<int64_t>(ReadLE64(data + 41));
    order.minimum = static_cast<int64_t>(ReadLE64(data + 49));
    order.owner = CScript(script.end() - OWNER_SIZE, script.end());
    if (order.amount < 1 || order.second < 0 || order.minimum < 0) return std::nullopt;
    const bool is_swap{order.kind == OrderKind::BUY || order.kind == OrderKind::SELL};
    if (is_swap && order.second != 0) return std::nullopt;
    if (order.kind == OrderKind::ADD && order.second < 1) return std::nullopt;
    if (order.kind != OrderKind::BUY && order.amount > MAX_TOKEN_SUPPLY) return std::nullopt;
    if (site) {
        order.site = CScript{} << OP_0 << std::span{data + ORDER_DATA_SIZE, 32};
        order.site_rate = ReadLE16(data + ORDER_DATA_SIZE + 32);
        if (!is_swap || order.site_rate < 1 || order.site_rate > MAX_SITE_RATE) return std::nullopt;
    }
    // Before adding a fee to it
    if (order.kind == OrderKind::BUY && !MoneyRange(order.amount)) return std::nullopt;
    if (!MoneyRange(out.nValue) || order.Vglm() > out.nValue) return std::nullopt;
    return order;
}

std::optional<Order> GetOrder(const CTransaction& tx)
{
    if (tx.IsCoinBase()) return std::nullopt;
    for (const CTxOut& out : tx.vout) {
        if (auto order{GetOrder(out)}) return order;
    }
    return std::nullopt;
}

bool IsPoolScript(const CScript& script)
{
    return script.size() == POOL_SCRIPT_SIZE && script[0] == POOL_DATA_SIZE && script[POOL_SCRIPT_SIZE - 1] == OP_0;
}

CTxOut MakePoolOutput(const uint256& token, const Pool& pool)
{
    std::vector<unsigned char> data(POOL_DATA_SIZE);
    std::copy(token.begin(), token.end(), data.begin());
    WriteLE64(data.data() + 32, static_cast<uint64_t>(pool.tokens));
    WriteLE64(data.data() + 40, static_cast<uint64_t>(pool.shares));
    return {pool.vglm, CScript{} << data << OP_0};
}

std::optional<std::pair<uint256, Pool>> GetPool(const CTxOut& out)
{
    if (!IsPoolScript(out.scriptPubKey)) return std::nullopt;
    const unsigned char* data{out.scriptPubKey.data() + 1};
    std::pair<uint256, Pool> result;
    std::copy_n(data, 32, result.first.begin());
    result.second = {.vglm = out.nValue, .tokens = static_cast<int64_t>(ReadLE64(data + 32)), .shares = static_cast<int64_t>(ReadLE64(data + 40))};
    return result;
}

COutPoint GetPoolOutPoint(const uint256& token)
{
    // The id of a transaction is another kind of hash, so no transaction can have an output here.
    return {Txid::FromUint256((TaggedHash("Vigilum/pool") << token).GetSHA256()), 0};
}

COutPoint GetCoinOutPoint(const CTransaction& tx, uint32_t n)
{
    if (g_mldsa_rules && IsSettlement(tx)) {
        if (const auto pool{GetPool(tx.vout[n])}) return GetPoolOutPoint(pool->first);
    }
    return {tx.GetHash(), n};
}

std::optional<Pool> FindPool(const CCoinsViewCache& coins, const uint256& token)
{
    const Coin& coin{coins.AccessCoin(GetPoolOutPoint(token))};
    if (coin.IsSpent()) return std::nullopt;
    return Assert(GetPool(coin.out))->second;
}

uint256 GetShareId(const uint256& token)
{
    return (TaggedHash("Vigilum/share") << token).GetSHA256();
}

std::vector<std::optional<int64_t>> SwapAll(Pool& pool, std::span<const Swap> swaps)
{
    std::vector<std::optional<int64_t>> result(swaps.size());
    if (pool.shares == 0) return result;
    std::vector<int64_t> net(swaps.size()), least(swaps.size());
    std::vector<size_t> waiting;
    for (size_t i{0}; i < swaps.size(); ++i) {
        net[i] = WithoutFee(swaps[i].amount);
        least[i] = std::max<int64_t>(1, swaps[i].minimum);
        if (net[i] > 0) waiting.push_back(i);
    }

    // How much more than its minimum a swap would get at the price before this block, as a fraction.
    std::vector<arith_uint256> would_get(swaps.size());
    const arith_uint256 vglm2{Mul(pool.vglm, pool.vglm)}, tokens2{Mul(pool.tokens, pool.tokens)};
    for (const size_t i : waiting) would_get[i] = Big(net[i]) * (swaps[i].buys ? tokens2 : vglm2);
    std::ranges::sort(waiting, [&](size_t i, size_t j) {
        const arith_uint256 a{would_get[i] * Big(least[j])}, b{would_get[j] * Big(least[i])};
        if (a != b) return a > b;
        if (swaps[i].amount != swaps[j].amount) return swaps[i].amount > swaps[j].amount;
        if (swaps[i].buys != swaps[j].buys) return swaps[i].buys;
        return i < j;
    });

    // Of the accepted swaps in both directions, the one with the tightest limit decides for all of them.
    std::optional<size_t> tight_buy, tight_sell;
    int64_t top{pool.vglm}, bottom{pool.tokens};
    const auto tighter{[&](size_t i, std::optional<size_t> other) {
        return !other || Mul(least[i], net[*other]) > Mul(least[*other], net[i]);
    }};
    std::vector<size_t> accepted;
    for (bool again{true}; again;) {
        again = false;
        std::erase_if(waiting, [&](size_t i) {
            const bool buys{swaps[i].buys};
            const int64_t new_top{top + (buys ? net[i] : 0)}, new_bottom{bottom + (buys ? 0 : net[i])};
            const auto buy{buys && tighter(i, tight_buy) ? i : tight_buy};
            const auto sell{!buys && tighter(i, tight_sell) ? i : tight_sell};
            if (buy && Mul(net[*buy], new_bottom) < Mul(least[*buy], new_top)) return false;
            if (sell && Mul(net[*sell], new_top) < Mul(least[*sell], new_bottom)) return false;
            top = new_top;
            bottom = new_bottom;
            tight_buy = buy;
            tight_sell = sell;
            accepted.push_back(i);
            again = true; // this can make room for a swap in the other direction
            return true;
        });
    }

    for (const size_t i : accepted) {
        const bool buys{swaps[i].buys};
        const int64_t got{buys ? Share(net[i], bottom, top) : Share(net[i], top, bottom)};
        Assert(got >= least[i]);
        result[i] = got;
        (buys ? pool.vglm : pool.tokens) += swaps[i].amount;
    }
    for (const size_t i : accepted) (swaps[i].buys ? pool.tokens : pool.vglm) -= *result[i];
    Assert(pool.vglm > 0 && pool.tokens > 0);
    return result;
}

double GetPriceImpact(const Pool& pool, bool buys, int64_t amount)
{
    const double net(WithoutFee(amount));
    return 100 * net / (net + double(buys ? pool.vglm : pool.tokens));
}

CAmount GetMinimumBeforeSiteFee(const Order& order, CAmount result)
{
    if (order.site_rate == 0) return result;
    const auto after{[&](CAmount vglm) { return vglm - order.SiteFee(vglm); }};
    // From this amount there is a fee. So here the result goes down once, and after it only up.
    const CAmount charged{(MIN_SITE_FEE * 10'000 + order.site_rate - 1) / order.site_rate};
    if (result <= after(charged)) return result;
    // result / (1 - rate), rounded down. That is enough, because the fee is rounded down too.
    return std::max(charged, result + result * order.site_rate / (10'000 - order.site_rate));
}

std::optional<Added> AddLiquidity(Pool& pool, CAmount max_vglm, int64_t max_tokens, int64_t min_shares)
{
    if (pool.shares == 0) {
        const int64_t shares{RootOfProduct(max_vglm, max_tokens)};
        if (shares <= LOCKED_SHARES || shares - LOCKED_SHARES < min_shares) return std::nullopt;
        pool = {.vglm = max_vglm, .tokens = max_tokens, .shares = shares};
        return Added{max_vglm, max_tokens, shares - LOCKED_SHARES};
    }
    // The fraction that both amounts are enough for.
    const arith_uint256 by_vglm{Mul(max_vglm, pool.shares) / Big(pool.vglm)}, by_tokens{Mul(max_tokens, pool.shares) / Big(pool.tokens)};
    const int64_t shares{Small(std::min(by_vglm, by_tokens))};
    if (shares < std::max<int64_t>(1, min_shares)) return std::nullopt;
    const Added added{ShareUp(shares, pool.vglm, pool.shares), ShareUp(shares, pool.tokens, pool.shares), shares};
    pool.vglm += added.vglm;
    pool.tokens += added.tokens;
    pool.shares += added.shares;
    return added;
}

std::optional<Removed> RemoveLiquidity(Pool& pool, int64_t shares, CAmount min_vglm, int64_t min_tokens)
{
    if (pool.shares == 0 || shares > pool.shares - LOCKED_SHARES) return std::nullopt;
    const Removed removed{Share(shares, pool.vglm, pool.shares), Share(shares, pool.tokens, pool.shares)};
    if (removed.vglm < min_vglm || removed.tokens < std::max<int64_t>(1, min_tokens)) return std::nullopt;
    pool.vglm -= removed.vglm;
    pool.tokens -= removed.tokens;
    pool.shares -= shares;
    return removed;
}

CTransactionRef MakeSettlement(std::span<const CTransactionRef> txs, const CCoinsViewCache& coins)
{
    struct Entry {
        COutPoint outpoint;
        CAmount value;
        Order order;
    };
    std::map<uint256, std::vector<Entry>> by_token;
    for (const auto& tx : txs) {
        if (tx->IsCoinBase()) continue;
        for (uint32_t n{0}; n < tx->vout.size(); ++n) {
            if (auto order{GetOrder(tx->vout[n])}) by_token[order->token].push_back({{tx->GetHash(), n}, tx->vout[n].nValue, std::move(*order)});
        }
    }
    if (by_token.empty()) return nullptr;

    CMutableTransaction tx;
    tx.version = SETTLEMENT_TX_VERSION;
    std::map<CScript, CAmount> sites; // One payment for each, however many swaps it made
    for (const auto& [token, entries] : by_token) {
        const auto before{FindPool(coins, token)};
        Pool pool{before.value_or(Pool{})};
        if (before) tx.vin.emplace_back(GetPoolOutPoint(token));

        std::vector<Swap> swaps;
        for (const Entry& e : entries) {
            const bool buys{e.order.kind == OrderKind::BUY};
            if (buys || e.order.kind == OrderKind::SELL) swaps.push_back({buys, e.order.amount, e.order.minimum});
        }
        const auto swapped{SwapAll(pool, swaps)};

        std::vector<CTxOut> payments;
        // Pay tokens with a few coins beside them, and other coins. Large amounts of coins get an output of their own, so that
        // they are not hidden in one with tokens.
        const auto pay{[&](const Entry& e, const uint256& id, int64_t amount, CAmount beside, CAmount other) {
            if (amount == 0) {
                payments.emplace_back(beside + other, e.order.owner);
            } else {
                const bool own_output{other > beside};
                payments.emplace_back(own_output ? beside : beside + other, MakeTokenScript({id, amount}, e.order.owner));
                if (own_output) payments.emplace_back(other, e.order.owner);
            }
        }};
        size_t next_swap{0};
        for (const Entry& e : entries) {
            tx.vin.emplace_back(e.outpoint);
            const Order& order{e.order};
            // What is in the output on top of the order goes back with the result.
            const CAmount rest{e.value - order.Vglm()};
            if (order.kind == OrderKind::BUY || order.kind == OrderKind::SELL) {
                if (const auto got{swapped[next_swap++]}) {
                    const bool buys{order.kind == OrderKind::BUY};
                    const CAmount site_fee{order.SiteFee(buys ? order.amount : *got)};
                    if (site_fee > 0) sites[order.site] += site_fee;
                    pay(e, token, buys ? *got : 0, rest, buys ? 0 : *got - site_fee);
                    continue;
                }
            } else if (order.kind == OrderKind::ADD) {
                if (const auto added{AddLiquidity(pool, order.second, order.amount, order.minimum)}) {
                    const int64_t tokens_left{order.amount - added->tokens};
                    const CAmount beside{tokens_left > 0 ? rest / 2 : 0};
                    pay(e, GetShareId(token), added->shares, rest - beside, order.second - added->vglm);
                    if (tokens_left > 0) pay(e, token, tokens_left, beside, 0);
                    continue;
                }
            } else if (const auto removed{RemoveLiquidity(pool, order.amount, order.second, order.minimum)}) {
                pay(e, token, removed->tokens, rest, removed->vglm);
                continue;
            }
            // Not possible within its limits: everything goes back.
            const auto tokens{order.Tokens().value_or(TokenAmount{})};
            pay(e, tokens.id, tokens.amount, rest, order.Vglm());
        }
        if (pool.shares > 0) tx.vout.push_back(MakePoolOutput(token, pool));
        tx.vout.insert(tx.vout.end(), payments.begin(), payments.end());
    }
    for (const auto& [site, fee] : sites) tx.vout.emplace_back(fee, site);
    return MakeTransactionRef(std::move(tx));
}

} // namespace Consensus
