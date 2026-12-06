"""Bowling statistics (overall and death overs 16-20)."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

from .rules import ratio


@dataclass
class BowlingCounts:
    innings: int = 0
    balls: int = 0           # legal deliveries
    runs_conceded: int = 0   # batter runs + wides + no-balls
    wickets: int = 0         # bowler-credited dismissals
    dot_balls: int = 0
    death_balls: int = 0
    death_runs_conceded: int = 0
    death_wickets: int = 0
    death_dot_balls: int = 0


@dataclass(frozen=True)
class BowlingMetrics:
    average: Decimal | None              # runs conceded / wickets
    economy: Decimal | None              # runs conceded / balls * 6
    strike_rate: Decimal | None          # balls / wickets
    dot_ball_percentage: Decimal | None  # dot balls / balls * 100
    death_economy: Decimal | None
    death_dot_ball_percentage: Decimal | None


def bowling_metrics(c: BowlingCounts) -> BowlingMetrics:
    return BowlingMetrics(
        average=ratio(c.runs_conceded, c.wickets),
        economy=ratio(c.runs_conceded, c.balls, 6),
        strike_rate=ratio(c.balls, c.wickets),
        dot_ball_percentage=ratio(c.dot_balls, c.balls, 100),
        death_economy=ratio(c.death_runs_conceded, c.death_balls, 6),
        death_dot_ball_percentage=ratio(c.death_dot_balls, c.death_balls, 100),
    )
