// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <consensus/pool.h>

#include <addresstype.h>
#include <blockencodings.h>
#include <coins.h>
#include <consensus/issuance.h>
#include <consensus/tx_verify.h>
#include <consensus/validation.h>
#include <policy/policy.h>
#include <primitives/block.h>
#include <primitives/transaction.h>
#include <test/util/random.h>
#include <test/util/setup_common.h>
#include <undo.h>

#include <boost/test/unit_test.hpp>

#include <chrono>
#include <map>

using namespace Consensus;

namespace {
struct PoolSetup : public BasicTestingSetup {
    PoolSetup() : BasicTestingSetup{ChainType::MAIN, {.mldsa = true}} {}
};

const uint256 A{1}, B{2};
CScript Owner(int n) { return GetScriptForDestination(WitnessV0ScriptHash{CScript{} << n}); }

CTransactionRef OrderTx(const Order& order, CAmount value, uint32_t salt = 0)
{
    CMutableTransaction tx;
    tx.vin.emplace_back(Txid::FromUint256(uint256{9}), salt);
    tx.vout.emplace_back(value, MakeOrderScript(order));
    return MakeTransactionRef(std::move(tx));
}
Order Buy(CAmount vglm, int64_t minimum = 0, int owner = 1, const uint256& id = A) { return {OrderKind::BUY, id, vglm, 0, minimum, Owner(owner)}; }
Order Sell(int64_t units, CAmount minimum = 0, int owner = 1, const uint256& id = A) { return {OrderKind::SELL, id, units, 0, minimum, Owner(owner)}; }
Order Add(int64_t units, CAmount vglm, int64_t minimum = 0, int owner = 1, const uint256& id = A) { return {OrderKind::ADD, id, units, vglm, minimum, Owner(owner)}; }
Order Remove(int64_t shares, CAmount min_vglm = 0, int64_t min_units = 0, int owner = 1, const uint256& id = A) { return {OrderKind::REMOVE, id, shares, min_vglm, min_units, Owner(owner)}; }

//! All coins and tokens in some outputs, with pools and orders. Shares count as tokens; those that nobody has are left out.
struct Totals {
    CAmount vglm{0};
    std::map<uint256, __int128> tokens;
    void Count(const CTxOut& out)
    {
        vglm += out.nValue;
        if (const auto token{GetToken(out.scriptPubKey)}) tokens[token->id] += token->amount;
        if (const auto order{GetOrder(out)}) {
            if (const auto token{order->Tokens()}) tokens[token->id] += token->amount;
        }
        if (const auto pool{GetPool(out)}) {
            tokens[pool->first] += pool->second.tokens;
            tokens[GetShareId(pool->first)] -= pool->second.shares - LOCKED_SHARES;
        }
    }
    bool operator==(const Totals& o) const { return vglm == o.vglm && tokens == o.tokens; }
};

//! Carry out a settlement in the coins, and check that nothing was made or lost.
CTransactionRef Settle(CCoinsViewCache& coins, const std::vector<CTransactionRef>& txs)
{
    const auto settlement{MakeSettlement(txs, coins)};
    BOOST_REQUIRE(settlement);
    Totals before, after;
    for (const auto& tx : txs) AddCoins(coins, *tx, 1);
    for (const CTxIn& in : settlement->vin) {
        BOOST_REQUIRE(coins.HaveCoin(in.prevout));
        before.Count(coins.AccessCoin(in.prevout).out);
        BOOST_REQUIRE(coins.SpendCoin(in.prevout));
    }
    for (const CTxOut& out : settlement->vout) after.Count(out);
    // A pool that starts makes 1000 shares that nobody has.
    std::erase_if(before.tokens, [](const auto& t) { return t.second == 0; });
    std::erase_if(after.tokens, [](const auto& t) { return t.second == 0; });
    BOOST_CHECK(before == after);
    AddCoins(coins, *settlement, 1);
    BOOST_CHECK(CheckOutputTypes(*settlement));
    BOOST_CHECK_LE(GetTransactionWeight(*settlement), int64_t(txs.size()) * ORDER_SETTLEMENT_VBYTES * WITNESS_SCALE_FACTOR);
    return settlement;
}
} // namespace

BOOST_FIXTURE_TEST_SUITE(vigilum_pool_tests, PoolSetup)

BOOST_AUTO_TEST_CASE(order_scripts)
{
    const auto allowed{[](const CTxOut& out, bool coinbase = false, uint32_t version = 2, int copies = 1) {
        CMutableTransaction tx;
        tx.version = version;
        if (coinbase) tx.vin.emplace_back(); else tx.vin.emplace_back(Txid::FromUint256(uint256{9}), 0);
        for (int i{0}; i < copies; ++i) tx.vout.push_back(out);
        return CheckOutputTypes(CTransaction{tx});
    }};
    for (const Order& order : {Buy(5, 7), Sell(5, 7), Add(5, 6, 7), Remove(5, 6, 7)}) {
        const CScript script{MakeOrderScript(order)};
        BOOST_CHECK_EQUAL(script.size(), 93U);
        const CTxOut out{100, script};
        BOOST_CHECK(IsOrderScript(script) && !IsTokenScript(script) && !IsPoolScript(script) && !script.IsUnspendable());
        BOOST_CHECK(GetOrder(out) == order);
        BOOST_CHECK(allowed(out));
        BOOST_CHECK(!allowed(out, /*coinbase=*/true));
        BOOST_CHECK(!allowed(out, false, SETTLEMENT_TX_VERSION));
        BOOST_CHECK(!allowed(out, false, 2, 2)); // one order for each transaction
        // The output must hold the coins of the order.
        BOOST_CHECK_EQUAL(allowed(CTxOut{order.Vglm() - 1, script}), false);
        BOOST_CHECK_EQUAL(allowed(CTxOut{order.Vglm(), script}), true);
        TxoutType type;
        BOOST_CHECK(IsStandard(script, type));
        CTxDestination dest;
        BOOST_CHECK(!ExtractDestination(script, dest)); // old software does not see an ordinary address
        for (size_t i{0}; i < script.size(); ++i) {
            CScript other{script};
            other[i] ^= 0x80;
            const bool data{(i >= 2 && i < 34) || i >= 61};
            const bool number{i >= 34 && i < 58};
            if (!data && !number) BOOST_CHECK(!allowed({MAX_MONEY, other}));
            BOOST_CHECK(!allowed({MAX_MONEY, CScript(script.begin(), script.begin() + i)}));
        }
    }
    const auto bad{[&](const Order& order) { return !allowed({MAX_MONEY, MakeOrderScript(order)}); }};
    BOOST_CHECK(bad(Buy(0)) && bad(Buy(-1)) && bad(Buy(MAX_MONEY + 1)) && bad(Buy(1, -1)));
    BOOST_CHECK(bad(Sell(0)) && bad(Sell(MAX_TOKEN_SUPPLY + 1)) && bad(Sell(1, -1)));
    BOOST_CHECK(bad(Add(0, 1)) && bad(Add(1, 0)) && bad(Add(1, 1, -1)) && bad(Add(1, -1)));
    BOOST_CHECK(bad(Remove(0)) && bad(Remove(1, -1)) && bad(Remove(1, 0, -1)));
    BOOST_CHECK(bad({OrderKind::BUY, A, 1, 1, 0, Owner(1)}) && bad({OrderKind::SELL, A, 1, 1, 0, Owner(1)}));
    BOOST_CHECK(bad({OrderKind(0), A, 1, 0, 0, Owner(1)}) && bad({OrderKind(5), A, 1, 0, 0, Owner(1)}));

    // Only a settlement makes a pool.
    const CTxOut pool{MakePoolOutput(A, {10, 20, 30})};
    BOOST_CHECK((GetPool(pool) == std::pair{A, Pool{10, 20, 30}}));
    BOOST_CHECK(!allowed(pool) && !allowed(pool, true) && allowed(pool, false, SETTLEMENT_TX_VERSION));
    TxoutType type;
    BOOST_CHECK(!IsStandard(pool.scriptPubKey, type));
}

BOOST_AUTO_TEST_CASE(orders_hold_tokens)
{
    // Tokens that go into an order count, so an order cannot promise tokens that are not there.
    const auto check{[](const std::vector<CScript>& in, const Order& order, const std::vector<CScript>& rest = {}) {
        CMutableTransaction tx;
        TokenTally tally;
        for (const CScript& script : in) {
            tx.vin.emplace_back(Txid::FromUint256(uint256{9}), tx.vin.size());
            BOOST_CHECK(tally.Spend(script));
        }
        if (in.empty()) tx.vin.emplace_back(Txid::FromUint256(uint256{9}), 0);
        tx.vout.emplace_back(MAX_MONEY, MakeOrderScript(order));
        for (const CScript& script : rest) tx.vout.emplace_back(0, script);
        return tally.Check(CTransaction{tx});
    }};
    const auto holds{[](const uint256& id, int64_t n) { return MakeTokenScript({id, n}, Owner(1)); }};
    BOOST_CHECK(check({}, Buy(5)));
    BOOST_CHECK(!check({holds(A, 5)}, Buy(5)));
    for (const Order& order : {Sell(5), Add(5, 1)}) {
        BOOST_CHECK(check({holds(A, 5)}, order));
        BOOST_CHECK(check({holds(A, 8)}, order, {holds(A, 3)}));
        BOOST_CHECK(!check({holds(A, 4)}, order) && !check({holds(A, 6)}, order) && !check({}, order) && !check({holds(B, 5)}, order));
    }
    BOOST_CHECK(check({holds(GetShareId(A), 5)}, Remove(5)));
    BOOST_CHECK(!check({holds(A, 5)}, Remove(5)) && !check({holds(GetShareId(B), 5)}, Remove(5)));
}

BOOST_AUTO_TEST_CASE(swaps_one_price)
{
    // 1000 in, 0.30% fee: 997 * 1000000 / 1000997 = 996.00
    Pool pool{1'000'000, 1'000'000, 1'000'000};
    const Swap one{true, 1000, 0};
    BOOST_CHECK_EQUAL(*SwapAll(pool, {&one, 1})[0], 996);
    BOOST_CHECK((pool == Pool{1'001'000, 999'004, 1'000'000}));

    // Everybody gets the same price, whatever the order in the block.
    std::vector<Swap> swaps{{true, 50'000, 0}, {false, 20'000, 0}, {true, 50'000, 0}, {true, 50'000, 0}};
    Pool first{1'000'000, 1'000'000, 1'000'000}, second{first};
    const auto a{SwapAll(first, swaps)};
    std::ranges::reverse(swaps);
    const auto b{SwapAll(second, swaps)};
    BOOST_CHECK(first == second);
    BOOST_CHECK(a[0] == a[2] && a[0] == a[3] && a[0] == b[0] && a[1] == b[2]);

    // Equal amounts in both directions do not move the price.
    Pool still{1'000'000, 2'000'000, 1'000'000};
    const std::vector<Swap> both{{true, 100'000, 199'400}, {false, 200'000, 0}};
    const auto got{SwapAll(still, both)};
    BOOST_CHECK(got[0] == 199'400 && got[1] == 99'700);
    BOOST_CHECK((still == Pool{1'000'300, 2'000'600, 1'000'000}));

    // But two swaps that need each other are both refused: each gets its turn alone.
    Pool strict{1'000'000, 2'000'000, 1'000'000};
    const std::vector<Swap> need{{true, 100'000, 199'400}, {false, 200'000, 99'700}};
    BOOST_CHECK(!SwapAll(strict, need)[0] && !SwapAll(strict, need)[1]);

    // Too small, and without a pool.
    const std::vector<Swap> tiny{{true, 1, 0}, {false, 1, 0}};
    Pool same{still};
    BOOST_CHECK(!SwapAll(same, tiny)[0] && !SwapAll(same, tiny)[1] && same == still);
    Pool empty;
    BOOST_CHECK(!SwapAll(empty, {&one, 1})[0]);
}

BOOST_AUTO_TEST_CASE(swaps_with_limits)
{
    const Pool start{1'000'000, 1'000'000, 1'000'000};
    const auto run{[&](std::vector<Swap> swaps, Pool pool) {
        const auto got{SwapAll(pool, swaps)};
        for (size_t i{0}; i < swaps.size(); ++i) BOOST_CHECK(!got[i] || *got[i] >= std::max<int64_t>(1, swaps[i].minimum));
        return got;
    }};
    BOOST_CHECK(run({{true, 1000, 996}}, start)[0]);
    BOOST_CHECK(!run({{true, 1000, 997}}, start)[0]);

    // An attacker sends a huge swap that can never be carried out, for the fee alone. It must not push out anybody.
    for (const int64_t impossible : {int64_t{900'000}, MAX_TOKEN_SUPPLY}) {
        const auto got{run({{true, 900'000, impossible}, {true, 1000, 990}, {false, 1000, 900}}, start)};
        BOOST_CHECK(!got[0] && got[1] && got[2]);
    }
    // A large real swap moves the price. It can push out a tight one, but pays for that, and the tight one gets everything back.
    const auto pushed{run({{true, 500'000, 0}, {true, 1000, 990}}, start)};
    BOOST_CHECK(pushed[0] && !pushed[1]);
    // A swap in the other direction can make room.
    const auto room{run({{true, 100'000, 99'000}, {false, 100'000, 90'000}}, start)};
    BOOST_CHECK(room[0] && room[1]);
}

BOOST_AUTO_TEST_CASE(largest_amounts)
{
    // Nothing overflows with the largest amounts, and with the smallest.
    for (const Pool& start : {Pool{MAX_MONEY / 2, MAX_TOKEN_SUPPLY / 2, 36'000'000'000'000'000}, Pool{1, MAX_TOKEN_SUPPLY / 2, 700'000'000}, Pool{MAX_MONEY / 2, 1, 50'000'000}, Pool{1000, 1000, 1000}}) {
        for (const int64_t minimum : {int64_t{0}, std::numeric_limits<int64_t>::max()}) {
            Pool pool{start};
            const std::vector<Swap> swaps{{true, MAX_MONEY / 2, minimum}, {false, MAX_TOKEN_SUPPLY / 2, minimum}, {true, 1, minimum}, {false, 1, minimum}};
            SwapAll(pool, swaps);
            BOOST_CHECK(pool.vglm > 0 && pool.tokens > 0 && pool.vglm <= MAX_MONEY && pool.tokens <= MAX_TOKEN_SUPPLY);
        }
        Pool pool{start};
        AddLiquidity(pool, MAX_MONEY / 2, MAX_TOKEN_SUPPLY / 2, 0);
        BOOST_CHECK(pool.vglm <= MAX_MONEY && pool.tokens <= MAX_TOKEN_SUPPLY && pool.shares >= start.shares && pool.shares <= MAX_TOKEN_SUPPLY);
        RemoveLiquidity(pool, pool.shares - LOCKED_SHARES, 0, 0);
        BOOST_CHECK(pool.vglm > 0 && pool.tokens > 0 && pool.shares >= LOCKED_SHARES);
    }
    Pool pool;
    BOOST_CHECK_EQUAL(AddLiquidity(pool, MAX_MONEY, MAX_TOKEN_SUPPLY, 0)->shares, 73'484'692'283'495'342 - LOCKED_SHARES);
}

BOOST_AUTO_TEST_CASE(liquidity)
{
    Pool pool;
    BOOST_CHECK(!AddLiquidity(pool, 1000, 1000, 0)); // all shares would be locked
    BOOST_CHECK(!RemoveLiquidity(pool, 1, 0, 0));
    BOOST_CHECK(!AddLiquidity(pool, 4000, 1000, 1001));
    BOOST_CHECK(pool == Pool{});
    const auto first{AddLiquidity(pool, 40'000, 10'000, 19'000)};
    BOOST_CHECK(first && first->vglm == 40'000 && first->tokens == 10'000 && first->shares == 19'000);
    BOOST_CHECK((pool == Pool{40'000, 10'000, 20'000}));

    // What does not fit the price is not used.
    BOOST_CHECK(!AddLiquidity(pool, 40'000, 1'000, 2'001));
    const auto second{AddLiquidity(pool, 40'000, 1'000, 2'000)};
    BOOST_CHECK(second && second->vglm == 4'000 && second->tokens == 1'000 && second->shares == 2'000);
    BOOST_CHECK(!RemoveLiquidity(pool, 2'000, 4'001, 0) && !RemoveLiquidity(pool, 2'000, 0, 1'001));
    const auto back{RemoveLiquidity(pool, 2'000, 4'000, 1'000)};
    BOOST_CHECK(back && back->vglm == 4'000 && back->tokens == 1'000);
    // Nobody can take out the locked shares.
    BOOST_CHECK(!RemoveLiquidity(pool, 19'001, 0, 0));
    BOOST_CHECK(RemoveLiquidity(pool, 19'000, 0, 0));
    BOOST_CHECK((pool == Pool{2'000, 500, 1'000}));
}

BOOST_AUTO_TEST_CASE(first_owner_cannot_rob_the_second)
{
    // Known attack: start a pool with almost nothing, make every share worth a lot, and let rounding eat what the second owner puts in.
    Pool pool;
    const auto mine{AddLiquidity(pool, 1'001, 1'001, 0)};
    BOOST_CHECK_EQUAL(mine->shares, 1);
    CAmount paid{1'001};
    std::vector<Swap> pump{{true, 10'000'000, 0}, {false, 10'000'000, 0}};
    SwapAll(pool, pump);
    paid += 10'000'000;
    const Pool before{pool};
    const auto victim{AddLiquidity(pool, 1'000'000, 1'000'000, 0)};
    if (victim) {
        const auto back{RemoveLiquidity(pool, victim->shares, 0, 0)};
        BOOST_CHECK_GE(back->vglm, victim->vglm - before.vglm / 1000 - 1);
    }
    // And the attacker has one of 1001 shares, so its own money is gone.
    BOOST_CHECK_LT(RemoveLiquidity(pool, mine->shares, 0, 0)->vglm, paid / 500);
}

BOOST_AUTO_TEST_CASE(pools_only_grow)
{
    // Random swaps and liquidity: the value of a share never goes down, and nobody wins by going back and forth.
    for (int round{0}; round < 300; ++round) {
        Pool pool;
        AddLiquidity(pool, 2'000 + m_rng.randrange<int64_t>(1'000'000'000), 2'000 + m_rng.randrange<int64_t>(1'000'000'000), 0);
        for (int step{0}; step < 20; ++step) {
            const Pool before{pool};
            const int64_t amount{1 + m_rng.randrange<int64_t>(int64_t{1} << m_rng.randrange(32))};
            switch (m_rng.randrange(4)) {
            case 0: {
                std::vector<Swap> swaps(1 + m_rng.randrange(6));
                for (Swap& s : swaps) s = {m_rng.randbool(), 1 + m_rng.randrange<int64_t>(amount), m_rng.randbool() ? 0 : m_rng.randrange<int64_t>(amount)};
                SwapAll(pool, swaps);
                break;
            }
            case 1: {
                const Swap there{true, amount, 0};
                if (const auto got{SwapAll(pool, {&there, 1})[0]}) {
                    const Swap back{false, *got, 0};
                    BOOST_CHECK_LT(SwapAll(pool, {&back, 1})[0].value_or(0), amount);
                }
                break;
            }
            case 2: AddLiquidity(pool, amount, 1 + m_rng.randrange<int64_t>(amount), 0); break;
            case 3: RemoveLiquidity(pool, 1 + m_rng.randrange<int64_t>(pool.shares), 0, 0); break;
            }
            // x * y / shares^2 does not go down
            const auto product{[](const Pool& p, const Pool& q) { return __int128(p.vglm) * p.tokens / q.shares / q.shares; }};
            BOOST_CHECK(product(pool, pool) >= product(before, before) - 1);
        }
    }
}

BOOST_AUTO_TEST_CASE(settlements)
{
    CCoinsViewCache coins{&CoinsViewEmpty::Get()};
    BOOST_CHECK(!MakeSettlement({}, coins));
    CMutableTransaction plain;
    plain.vin.emplace_back(Txid::FromUint256(uint256{9}), 77);
    plain.vout.emplace_back(5, Owner(1));
    const auto plain_tx{MakeTransactionRef(plain)};
    BOOST_CHECK(!MakeSettlement({&plain_tx, 1}, coins));

    // Everything comes back if there is no pool.
    auto s{Settle(coins, {OrderTx(Buy(500), 600, 1), OrderTx(Sell(50, 0, 2), 100, 2), OrderTx(Remove(7, 0, 0, 3), 100, 3)})};
    BOOST_CHECK(IsSettlement(*s));
    BOOST_REQUIRE_EQUAL(s->vout.size(), 3U);
    BOOST_CHECK(s->vout[0] == CTxOut(600, Owner(1)));
    BOOST_CHECK(s->vout[1] == CTxOut(100, MakeTokenScript({A, 50}, Owner(2))));
    BOOST_CHECK(s->vout[2] == CTxOut(100, MakeTokenScript({GetShareId(A), 7}, Owner(3))));
    BOOST_CHECK(!FindPool(coins, A));
    s = Settle(coins, {OrderTx(Add(1'000'000, 4'000'000, MAX_TOKEN_SUPPLY), 4'000'100, 11)});
    BOOST_CHECK(s->vout.size() == 2 && s->vout[0] == CTxOut(100, MakeTokenScript({A, 1'000'000}, Owner(1))) && s->vout[1] == CTxOut(4'000'000, Owner(1)));

    // Two pools start at once. The second one for A gets back what does not fit the price.
    s = Settle(coins, {plain_tx, OrderTx(Add(1'000'000, 4'000'000, 0, 1), 4'000'100, 4), OrderTx(Add(3'000, 9'000, 0, 5, B), 9'100, 5), OrderTx(Add(500'000, 1'000'000, 0, 2), 1'000'100, 6)});
    BOOST_CHECK((FindPool(coins, A) == Pool{5'000'000, 1'250'000, 2'500'000}));
    BOOST_CHECK((FindPool(coins, B) == Pool{9'000, 3'000, 5'196}));
    BOOST_CHECK_EQUAL(s->vin.size(), 3U);
    const auto has{[](const CTransactionRef& tx, const CTxOut& out) { return std::ranges::count(tx->vout, out) == 1; }};
    BOOST_CHECK(has(s, {100, MakeTokenScript({GetShareId(A), 1'999'000}, Owner(1))}));
    BOOST_CHECK(has(s, {50, MakeTokenScript({GetShareId(A), 500'000}, Owner(2))}));
    BOOST_CHECK(has(s, {50, MakeTokenScript({A, 250'000}, Owner(2))}));

    // Buy, sell and leave in one block.
    s = Settle(coins, {OrderTx(Remove(500'000, 0, 0, 2), 100, 7), OrderTx(Buy(10'000, 2'000, 3), 10'100, 8), OrderTx(Sell(1'000, 3'000, 4), 100, 9), OrderTx(Buy(10'000, 3'000, 6), 10'100, 10)});
    BOOST_CHECK_EQUAL(s->vin.size(), 5U);
    BOOST_CHECK(s->vin[0].prevout == GetPoolOutPoint(A));
    BOOST_CHECK_EQUAL(s->vout.size(), 6U);
    BOOST_CHECK(GetToken(s->vout[1].scriptPubKey) && s->vout[1].nValue == 100 && s->vout[2].scriptPubKey == Owner(2)); // the coins are apart from the tokens
    BOOST_CHECK(has(s, {10'100, Owner(6)})); // its limit was not reached
    BOOST_CHECK_GE(GetToken(s->vout[3].scriptPubKey)->amount, 2'000);
    BOOST_CHECK(s->vout[4].scriptPubKey == Owner(4) && s->vout[4].nValue > 3'000 + 100);
    BOOST_CHECK((FindPool(coins, B) == Pool{9'000, 3'000, 5'196})); // no orders, so untouched
}

BOOST_AUTO_TEST_CASE(random_settlements)
{
    CCoinsViewCache coins{&CoinsViewEmpty::Get()};
    uint32_t salt{0};
    for (int block{0}; block < 400; ++block) {
        std::vector<CTransactionRef> txs;
        for (int n{1 + int(m_rng.randrange(8))}; n > 0; --n) {
            const auto some{[&] { return 1 + m_rng.randrange<int64_t>(int64_t{1} << (1 + m_rng.randrange(30))); }};
            const auto least{[&] { return m_rng.randbool() ? 0 : some(); }};
            const uint256& id{m_rng.randbool() ? A : B};
            Order order;
            switch (m_rng.randrange(4)) {
            case 0: order = Buy(some(), least(), n, id); break;
            case 1: order = Sell(some(), least(), n, id); break;
            case 2: order = Add(some(), some(), least(), n, id); break;
            case 3: order = Remove(some(), least(), least(), n, id); break;
            }
            txs.push_back(OrderTx(order, order.Vglm() + m_rng.randrange(1000), ++salt));
        }
        Settle(coins, txs); // checks that nothing is made or lost
    }
    BOOST_CHECK(FindPool(coins, A) && FindPool(coins, B));
}

BOOST_AUTO_TEST_CASE(pool_coin_and_undo)
{
    CCoinsViewCache coins{&CoinsViewEmpty::Get()};
    Settle(coins, {OrderTx(Add(1'000'000, 4'000'000), 4'000'100, 1)});
    const COutPoint place{GetPoolOutPoint(A)};
    const CTransactionRef order{OrderTx(Buy(10'000), 10'100, 2)};
    const Coin old{coins.AccessCoin(place)};
    const auto s{Settle(coins, {order})};
    BOOST_CHECK(GetCoinOutPoint(*s, 0) == place && GetCoinOutPoint(*s, 1) == COutPoint(s->GetHash(), 1));
    BOOST_CHECK(!coins.HaveCoin({s->GetHash(), 0}));
    BOOST_CHECK(GetPool(coins.AccessCoin(place).out) != GetPool(old.out));
    BOOST_CHECK(GetPoolOutPoint(A) != GetPoolOutPoint(B));
    BOOST_CHECK(GetShareId(A) != GetShareId(B) && GetShareId(A) != A);
}

BOOST_AUTO_TEST_CASE(nobody_spends_a_pool)
{
    CCoinsViewCache coins{&CoinsViewEmpty::Get()};
    const auto order{OrderTx(Add(1'000'000, 4'000'000), 4'000'100, 1)};
    Settle(coins, {order});
    const auto waiting{OrderTx(Buy(500), 600, 2)};
    AddCoins(coins, *waiting, 1);
    const auto check{[&](const COutPoint& in, uint32_t version, const std::string& reason) {
        CMutableTransaction tx;
        tx.version = version;
        tx.vin.emplace_back(in);
        tx.vout.emplace_back(1, Owner(1));
        TxValidationState state;
        CAmount fee;
        BOOST_CHECK(!CheckTxInputs(CTransaction{tx}, state, coins, 1000, fee, FeeRules{}));
        BOOST_CHECK_EQUAL(state.GetRejectReason(), reason);
    }};
    check(GetPoolOutPoint(A), 2, "bad-txns-spends-pool");
    check({waiting->GetHash(), 0}, 2, "bad-txns-spends-pool");
    check({waiting->GetHash(), 0}, SETTLEMENT_TX_VERSION, "bad-txns-settlement");
}

BOOST_AUTO_TEST_CASE(order_fee)
{
    const FeeRules rules{.minimum_per_vbyte = MINIMUM_FEE_PER_VBYTE, .claim = std::nullopt};
    const auto order{OrderTx(Buy(500), 600)};
    CMutableTransaction plain{*order};
    plain.vout[0].scriptPubKey = CScript(order->vout[0].scriptPubKey.begin(), order->vout[0].scriptPubKey.end());
    plain.vout[0].scriptPubKey[0] = OP_RETURN;
    BOOST_CHECK_EQUAL(GetMinimumFee(*order, rules), GetMinimumFee(CTransaction{plain}, rules) + ORDER_SETTLEMENT_VBYTES * MINIMUM_FEE_PER_VBYTE);
    CMutableTransaction settlement;
    settlement.version = SETTLEMENT_TX_VERSION;
    BOOST_CHECK_EQUAL(GetMinimumFee(CTransaction{settlement}, rules), 0);
}

BOOST_AUTO_TEST_CASE(compact_block_holds_settlement)
{
    CCoinsViewCache coins{&CoinsViewEmpty::Get()};
    CBlock block;
    CMutableTransaction coinbase;
    coinbase.vin.emplace_back();
    coinbase.vin[0].scriptSig = CScript{} << 1 << 1;
    coinbase.vout.emplace_back(0, Owner(1));
    block.vtx = {MakeTransactionRef(coinbase)};
    for (const int orders : {0, 1, 20}) {
        block.vtx.resize(1);
        for (int i{0}; i < orders; ++i) block.vtx.push_back(OrderTx(Buy(500), 600, i));
        if (orders) block.vtx.push_back(MakeSettlement(block.vtx, coins));
        const CBlockHeaderAndShortTxIDs compact{block, 5};
        DataStream stream;
        stream << compact;
        BOOST_CHECK_EQUAL(compact.BlockTxCount(), block.vtx.size());
        // The coinbase and the settlement are inside, and the orders are not.
        size_t held{0};
        for (const auto& tx : block.vtx) {
            const auto raw{[&] { DataStream s; s << TX_WITH_WITNESS(*tx); return s.str(); }()};
            held += stream.str().find(raw) != std::string::npos;
        }
        BOOST_CHECK_EQUAL(held, orders ? 2U : 1U);
    }
}

BOOST_AUTO_TEST_CASE(largest_block_is_fast)
{
    // Far more orders than fit in a block, because every order needs a signature of 2420 bytes. Many limits are tight.
    static constexpr uint32_t MAX_BLOCK_ORDERS{1000};
    CCoinsViewCache coins{&CoinsViewEmpty::Get()};
    Settle(coins, {OrderTx(Add(1'000'000'000'000, 1'000'000'000'000), 1'000'000'000'100, 0)});
    std::vector<CTransactionRef> txs;
    for (uint32_t i{1}; i <= MAX_BLOCK_ORDERS; ++i) {
        const int64_t amount{1'000'000'000};
        const int64_t minimum{amount * 997 / 1000 - 1'000'000 - int64_t{i} * 1'000};
        txs.push_back(OrderTx(i % 2 ? Buy(amount, minimum) : Sell(amount, minimum), amount + 100, i));
    }
    const auto start{std::chrono::steady_clock::now()};
    const auto s{MakeSettlement(txs, coins)};
    const auto time{std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count()};
    BOOST_TEST_MESSAGE("Settlement of 1000 orders: " << time << " ms, " << std::ranges::count_if(s->vout, [](const CTxOut& o) { return o.nValue == 1'000'000'100; }) << " paid back");
    BOOST_CHECK_LT(time, 2000);
    BOOST_CHECK_LE(GetTransactionWeight(*s), int64_t(MAX_BLOCK_ORDERS) * ORDER_SETTLEMENT_VBYTES * WITNESS_SCALE_FACTOR);
}

BOOST_AUTO_TEST_SUITE_END()
