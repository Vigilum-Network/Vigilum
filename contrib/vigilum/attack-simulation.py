#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Simulate dishonest miners under Vigilum's difficulty rule (ASERT, 20 seconds, half-life 3 hours).

This is a model with chance, not a test of the node. It shows what such miners could gain.
"""
import math
import random
import statistics

SPACING = 20
HALF_LIFE = 3 * 3600
MAX_FUTURE = 600


def selfish(share, gamma, blocks, rng):
    """Withhold blocks (Eyal and Sirer, 2013). Gamma: part of the others that mines on the attacker's block in a tie."""
    attacker = honest = lead = 0
    tie = False
    while attacker + honest < blocks:
        mine = rng.random() < share
        if tie:
            if mine:
                attacker += 2
            elif rng.random() < gamma:
                attacker += 1
                honest += 1
            else:
                honest += 2
            tie = False
        elif mine:
            lead += 1
        elif lead == 0:
            honest += 1
        elif lead == 1:
            tie, lead = True, 0
        elif lead == 2:
            attacker += 2
            lead = 0
        else:
            attacker += 1
            lead -= 1
    return attacker / (attacker + honest)


def chain(seconds, rng, hashrate=lambda t, d: 1.0, liar=0.0, offset=0):
    """Mine with a certain hashrate. A part of the blocks (liar) has a false time. Returns (time, difficulty, by liar)."""
    now, height, stamp = 0.0, 0, 0
    recent = [0] * 11
    result = []
    while now < seconds:
        difficulty = 2 ** (-(stamp - SPACING * height) / HALF_LIFE)
        # Steps of ten seconds, because the hashrate can change while waiting for a block.
        while True:
            rate = hashrate(now, difficulty) / (SPACING * difficulty)
            wait = rng.expovariate(rate)
            if wait < 10:
                now += wait
                break
            now += 10
        lie = rng.random() < liar
        median = sorted(recent)[5]
        stamp = max(median + 1, int(now) + (offset if lie else 0))
        recent = recent[1:] + [stamp]
        height += 1
        result.append((now, difficulty, lie))
    return result


def main():
    rng = random.Random(1)
    print("1. Withholding blocks: part of the rewards for a miner with this part of the computing power")
    print("   power   no head start   half of the others follow")
    for share in (0.10, 0.20, 0.25, 0.30, 1 / 3, 0.40, 0.45):
        print(f"   {share:5.0%}   {selfish(share, 0, 400_000, rng):13.1%}   {selfish(share, 0.5, 400_000, rng):25.1%}")

    day = 24 * 3600
    print("2. False times: average time between blocks over 20 days (should be 20 s)")
    for liar in (0, 0.3, 0.6, 1):
        for name, offset in (("10 minutes ahead", MAX_FUTURE), ("as early as allowed", -10 * day)):
            blocks = chain(20 * day, rng, liar=liar, offset=offset)
            late = [b for b in blocks if b[0] > 5 * day]
            print(f"   {liar:4.0%} of the blocks {name:20}: {15 * day / len(late):6.2f} s, difficulty {statistics.mean(b[1] for b in late):.3f}")

    print("3. Much computing power arrives, and leaves after 12 hours")
    for power in (3, 10, 50):
        blocks = chain(4 * day, rng, hashrate=lambda t, d: 1 + power if day < t < 1.5 * day else 1)
        during = [b for b in blocks if day < b[0] < 1.5 * day]
        after = [b[0] for b in blocks if b[0] >= 1.5 * day]
        longest = max(b - a for a, b in zip([1.5 * day] + after, after))
        normal = next(t for t, d, _ in blocks if t > 1.5 * day and d < 1.5)
        print(f"   {power:2}x extra: {len(during)} blocks in 12 hours (normally 2160), then a longest wait of {longest / 60:.0f} minutes, almost normal after {(normal - 1.5 * day) / 3600:.1f} hours")

    print("4. Mining only while the difficulty is low, with as much power as all others together")
    blocks = chain(60 * day, rng, hashrate=lambda t, d: 2 if d < 1.3 else 1)
    waits = [b[0] - a[0] for a, b in zip(blocks, blocks[1:])]
    print(f"   average time between blocks {statistics.mean(waits):.1f} s, longest wait {max(waits) / 60:.0f} minutes")


if __name__ == "__main__":
    main()
