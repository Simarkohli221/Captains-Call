"""Batting statistics: raw counts and the ratios derived from them."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

from .rules import ratio


@dataclass
class BattingCounts:
    innings: int = 0
    runs: int = 0
    balls_faced: int = 0
    dismissals: int = 0
    fours: int = 0
    sixes: int = 0


@dataclass(frozen=True)
class BattingMetrics:
    average: Decimal | None              # runs / dismissals
    strike_rate: Decimal | None          # runs / balls faced * 100
    boundary_percentage: Decimal | None  # (4s + 6s) / balls faced * 100


def batting_metrics(c: BattingCounts) -> BattingMetrics:
    return BattingMetrics(
        average=ratio(c.runs, c.dismissals),
        strike_rate=ratio(c.runs, c.balls_faced, 100),
        boundary_percentage=ratio(c.fours + c.sixes, c.balls_faced, 100),
    )
