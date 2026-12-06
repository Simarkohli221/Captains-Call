"""Batter-versus-bowler matchup statistics."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

from .rules import ratio


@dataclass
class MatchupCounts:
    deliveries: int = 0     # every delivery between the pair, wides included
    balls_faced: int = 0    # wides excluded
    legal_balls: int = 0    # wides and no-balls excluded
    runs: int = 0           # batter runs
    runs_conceded: int = 0  # charged to the bowler
    dismissals: int = 0     # bowler-credited dismissals of this batter
    dot_balls: int = 0
    fours: int = 0
    sixes: int = 0


@dataclass(frozen=True)
class MatchupMetrics:
    strike_rate: Decimal | None  # runs / balls faced * 100
    economy: Decimal | None      # runs conceded / legal balls * 6


def matchup_metrics(c: MatchupCounts) -> MatchupMetrics:
    return MatchupMetrics(
        strike_rate=ratio(c.runs, c.balls_faced, 100),
        economy=ratio(c.runs_conceded, c.legal_balls, 6),
    )
