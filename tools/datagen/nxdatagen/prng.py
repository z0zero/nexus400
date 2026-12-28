"""Random numbers that are the same on every machine and Python version.

Only random.Random.random() is used. The Python documentation guarantees its sequence for a given integer seed. Everything else is
built here from that one method, because the other methods of random.Random have changed between versions before.
"""
import hashlib
import random
from bisect import bisect_right
from itertools import accumulate


class Stream:
    """A stream of its own for one purpose, so that a change in one part of the bank does not shift the numbers of another."""

    __slots__ = ("unit",)

    def __init__(self, seed, *purpose):
        digest = hashlib.sha256("/".join(map(str, (seed, *purpose))).encode("ascii")).digest()
        self.unit = random.Random(int.from_bytes(digest, "big")).random

    def below(self, bound):
        return int(self.unit() * bound)

    def between(self, low, high):
        """An integer from low to high, both included."""
        return low + int(self.unit() * (high - low + 1))

    def pick(self, items):
        return items[int(self.unit() * len(items))]

    def chance(self, per_mille):
        return self.unit() * 1000 < per_mille

    def shuffled(self, items):
        result = list(items)
        for last in range(len(result) - 1, 0, -1):
            other = int(self.unit() * (last + 1))
            result[last], result[other] = result[other], result[last]
        return result


class Weighted:
    """Draws items with integer weights."""

    __slots__ = ("items", "bounds", "total")

    def __init__(self, pairs):
        pairs = [(item, weight) for item, weight in pairs if weight > 0]
        self.items = [item for item, _ in pairs]
        self.bounds = list(accumulate(weight for _, weight in pairs))
        self.total = self.bounds[-1] if pairs else 0

    def __bool__(self):
        return bool(self.items)

    def draw(self, stream):
        return self.items[bisect_right(self.bounds, int(stream.unit() * self.total))]


class Ranges:
    """Draws an amount: first a range by weight, then a multiple of the step inside it."""

    __slots__ = ("choice",)

    def __init__(self, *ranges):
        """ranges are (weight, low, high, step)."""
        self.choice = Weighted(((low // step, high // step, step), weight) for weight, low, high, step in ranges)

    def draw(self, stream):
        low, high, step = self.choice.draw(stream)
        return stream.between(low, high) * step
