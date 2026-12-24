#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Model of the proposed DEX: how fast blocks can be, and what an attacker can earn from a pool. Not consensus code."""
import math
import random
from concurrent.futures import ProcessPoolExecutor

FEE = 30 # 0.30% for the liquidity providers, in units of 1/10000
LOCKED = 1000 # shares of the first provider that nobody can take out


# --- block time ---

def chain(args):
    """Miners who hear of a block only after `delay` seconds. Returns lost blocks and the gain of a 30% miner."""
    spacing, delay, seed = args
    rng = random.Random(seed)
    shares = [0.30] + [0.70 / 35] * 35
    miners = rng.choices(range(len(shares)), shares, k=60_000)
    now, blocks = 0.0, [(-1e9, -1, 0, -1)] # time, miner, height, parent
    for miner in miners:
        now += rng.expovariate(1 / spacing)
        best = 0
        for i in range(len(blocks) - 1, max(-1, len(blocks) - 60), -1):
            time, who, height, _ = blocks[i]
            if (time + delay <= now or who == miner) and (height, -i) > (blocks[best][2], -best):
                best = i
        blocks.append((now, miner, blocks[best][2] + 1, best))
    tip = max(range(len(blocks)), key=lambda i: blocks[i][2])
    length = blocks[tip][2]
    big = 0
    while tip > 0:
        big += blocks[tip][1] == 0
        tip = blocks[tip][3]
    return spacing, delay, 1 - length / len(miners), big / length


def reverse_chance(q, confirmations):
    """Chance that an attacker with share q ever catches up (Rosenfeld 2014)."""
    p = 1 - q
    if q >= p:
        return 1.0
    return 1 - sum(math.comb(m + confirmations - 1, m) * (p**confirmations * q**m - q**confirmations * p**m) for m in range(confirmations + 1))


# --- pool ---

class Pool:
    def __init__(self, vglm, token):
        self.x, self.y = vglm, token
        self.shares = math.isqrt(vglm * token)

    def batch(self, orders):
        """All swaps of a block at one price. An order is (buys_token, amount, minimum). Returns what each order gets, None if refused.

        With a VGLM and b tokens put in, the price is (x + a) / (y + b). Then x * y does not change, whatever the orders are."""
        active = set(range(len(orders)))
        while True:
            net = {i: orders[i][1] * (10_000 - FEE) // 10_000 for i in active}
            a = sum(net[i] for i in active if orders[i][0])
            b = sum(net[i] for i in active if not orders[i][0])
            top, bottom = self.x + a, self.y + b
            got = {i: net[i] * bottom // top if orders[i][0] else net[i] * top // bottom for i in active}
            refused = {i for i in active if got[i] < max(1, orders[i][2])}
            if not refused:
                break
            active -= refused # fewer orders each time, so this ends
        self.x += sum(orders[i][1] for i in active if orders[i][0]) - sum(got[i] for i in active if not orders[i][0])
        self.y += sum(orders[i][1] for i in active if not orders[i][0]) - sum(got[i] for i in active if orders[i][0])
        return [got.get(i) for i in range(len(orders))]

    def add(self, vglm, token):
        new = min(vglm * self.shares // self.x, token * self.shares // self.y)
        self.x += -(-new * self.x // self.shares)
        self.y += -(-new * self.y // self.shares)
        self.shares += new
        return new

    def remove(self, shares):
        out = self.x * shares // self.shares, self.y * shares // self.shares
        self.x, self.y, self.shares = self.x - out[0], self.y - out[1], self.shares - shares
        return out


def sandwich(kind, victim, slippage):
    """Best result of an attacker around one buyer of `victim` VGLM, in a pool of 100 000 VGLM."""
    unit = 10**8
    size, best = 100_000 * unit, (0, 0, 0)
    honest = Pool(size, size).batch([(True, victim * unit, 0)])[0]
    minimum = honest * (10_000 - slippage) // 10_000
    for front in range(50, 6001, 50):
        pool, a = Pool(size, size), front * unit
        if kind == "one by one": # as on most exchanges: the order within the block counts
            tokens = pool.batch([(True, a, 0)])[0]
            got = pool.batch([(True, victim * unit, minimum)])[0]
            back = pool.batch([(False, tokens, 0)])[0]
        elif kind == "same block": # buys and sells in the block of the victim; the tokens are bought before
            _, got, back = pool.batch([(True, a, 0), (True, victim * unit, minimum), (False, a, 0)])
        else: # a miner keeps the victim out of his own block
            tokens = pool.batch([(True, a, 0)])[0]
            got, back = pool.batch([(True, victim * unit, minimum), (False, tokens, 0)])
        if got is None:
            continue
        gain = (back or 0) - a if kind != "same block" else (back or 0) - a + (_ or 0) - a
        best = max(best, (gain, front, honest - got))
    return best[0] / unit, best[1], best[2] / unit


def random_batches(args):
    count, seed = args
    rng = random.Random(seed)
    refused = 0
    for _ in range(count):
        x, y = (int(10 ** rng.uniform(4, 17)) for _ in range(2))
        pool = Pool(x, y)
        orders = []
        for _ in range(rng.randint(1, 12)):
            buys = rng.random() < 0.5
            amount = int((x if buys else y) * 10 ** rng.uniform(-6, 0.5)) + 1
            fair = amount * y // x if buys else amount * x // y
            orders.append((buys, amount, int(fair * rng.uniform(0, 1.1))))
        got = pool.batch(orders)
        refused += got.count(None)
        assert pool.x > 0 and pool.y > 0 and pool.x * pool.y >= x * y, "the pool lost value"
        assert pool.x == x + sum(o[1] for o, g in zip(orders, got) if o[0] and g is not None) - sum(g for o, g in zip(orders, got) if not o[0] and g is not None)
        assert all(g is None or g >= o[2] for o, g in zip(orders, got)), "less than the minimum"
        order = list(range(len(orders)))
        rng.shuffle(order)
        other = Pool(x, y).batch([orders[i] for i in order])
        assert [other[order.index(i)] for i in range(len(orders))] == got, "the order within the block counts"
        # Splitting one order into parts never gives more.
        first = orders[0]
        whole = Pool(x, y).batch([(first[0], first[1], 0)])[0] or 0
        half = first[1] // 2
        parts = Pool(x, y).batch([(first[0], half, 0), (first[0], first[1] - half, 0)]) if half else [whole]
        assert sum(p or 0 for p in parts) <= whole + 1, "splitting pays"
        # Adding and taking out again never gives more.
        given = rng.randint(1, x), rng.randint(1, y)
        before = pool.x, pool.y
        shares = pool.add(*given)
        out = pool.remove(shares)
        assert out[0] <= pool.x + out[0] - before[0] and out[1] <= pool.y + out[1] - before[1], "free coins"
    return count, refused


def main():
    with ProcessPoolExecutor(6) as run:
        print("Blocks: lost, share of a 30% miner, share needed for a 51% attack")
        for spacing, delay, lost, big in run.map(chain, [(s, d, 1) for s in (60, 30, 20, 15, 10, 5) for d in (1, 2, 4)]):
            print(f"  {spacing:2} s, spread in {delay} s: lost {lost:6.1%}, 30% miner gets {big:5.1%}, attack from {(1 - lost) / (2 - lost):5.1%}")
        print("Waiting for a 0.1% risk against an attacker with 20% of the power")
        need = next(n for n in range(1, 200) if reverse_chance(0.2, n) < 0.001)
        for spacing in (60, 30, 20, 15, 10):
            print(f"  {spacing:2} s: first block {spacing} s on average, {-math.log(0.05) * spacing:.0f} s in 95% of cases; {need} blocks = {need * spacing / 60:.1f} min")
        print("Sandwich attack, pool of 100 000 VGLM, limit of the buyer 1%")
        for victim in (500, 1000, 5000):
            for kind in ("one by one", "same block", "miner waits"):
                gain, front, loss = sandwich(kind, victim, 100)
                print(f"  buy of {victim:4}, {kind:11}: attacker earns {gain:7.2f} VGLM (with {front}), buyer loses {loss:6.2f}")
        done = list(run.map(random_batches, [(40_000, seed) for seed in range(6)]))
        print(f"Random blocks: {sum(d[0] for d in done)} without a fault, {sum(d[1] for d in done)} orders refused on their minimum")


if __name__ == "__main__":
    main()
