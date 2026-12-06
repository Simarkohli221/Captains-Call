"""Cricket scoring rules shared by the SQL statistics engine, the in-memory
accumulator and the validation checks. Each rule is stated once, here.

Sources of truth: the Laws of Cricket (MCC) and standard scorecard practice,
checked against the published scorecard of the 2022 Men's T20 World Cup final
(tests/fixtures/cricsheet/1298179.json).
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal

#: Dismissals credited to the bowler. Run outs, obstructing the field, hit the
#: ball twice, timed out and retirements are dismissals but not bowler wickets.
BOWLER_WICKET_KINDS = frozenset({
    "bowled", "caught", "caught and bowled", "lbw", "stumped", "hit wicket",
})

#: Wicket entries that do NOT dismiss the batter (they may resume their innings).
NOT_OUT_KINDS = frozenset({"retired hurt", "retired not out"})

#: Death overs are overs 16-20, i.e. Cricsheet's 0-based over numbers 15-19.
DEATH_OVERS = range(15, 20)

TWO_PLACES = Decimal("0.01")


def is_legal(wides: int, noballs: int) -> bool:
    """A legal delivery counts towards the over: neither a wide nor a no-ball."""
    return wides == 0 and noballs == 0


def is_ball_faced(wides: int) -> bool:
    """A batter faces every delivery except wides (no-balls ARE balls faced)."""
    return wides == 0


def bowler_runs(batter_runs: int, wides: int, noballs: int) -> int:
    """Runs charged to the bowler. Byes, leg-byes and penalty runs are not."""
    return batter_runs + wides + noballs


def is_four(batter_runs: int, non_boundary: bool) -> bool:
    return batter_runs == 4 and not non_boundary


def is_six(batter_runs: int, non_boundary: bool) -> bool:
    return batter_runs == 6 and not non_boundary


def is_bowling_dot(batter_runs: int, wides: int, noballs: int) -> bool:
    """A legal delivery from which no run is charged to the bowler
    (byes and leg-byes off a legal ball still count as a dot for the bowler)."""
    return is_legal(wides, noballs) and bowler_runs(batter_runs, wides, noballs) == 0


def is_dismissal(kind: str) -> bool:
    return kind not in NOT_OUT_KINDS


def is_bowler_wicket(kind: str) -> bool:
    return kind in BOWLER_WICKET_KINDS


def is_death_over(over_number: int) -> bool:
    return over_number in DEATH_OVERS


def ratio(numerator: int, denominator: int, multiplier: int = 1) -> Decimal | None:
    """numerator / denominator * multiplier to 2 dp (half-up); None when undefined."""
    if denominator == 0:
        return None
    value = Decimal(numerator) * multiplier / Decimal(denominator)
    return value.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def overs_notation(legal_balls: int) -> str:
    """Scorecard overs, e.g. 13 legal balls -> '2.1'."""
    return f"{legal_balls // 6}.{legal_balls % 6}"
