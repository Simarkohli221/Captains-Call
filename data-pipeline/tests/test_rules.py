from decimal import Decimal

from captains_call_pipeline.statistics import rules


def test_legal_delivery_excludes_wides_and_noballs():
    assert rules.is_legal(0, 0)
    assert not rules.is_legal(1, 0)
    assert not rules.is_legal(0, 1)


def test_balls_faced_excludes_wides_but_not_noballs():
    assert rules.is_ball_faced(0)
    assert not rules.is_ball_faced(1)
    assert rules.is_ball_faced(wides=0)  # a no-ball is faced


def test_bowler_is_charged_batter_runs_wides_and_noballs_only():
    assert rules.bowler_runs(batter_runs=4, wides=0, noballs=1) == 5
    assert rules.bowler_runs(batter_runs=0, wides=5, noballs=0) == 5
    # byes / leg-byes / penalty never reach the function: they are not charged


def test_boundaries_ignore_non_boundary_runs():
    assert rules.is_four(4, False) and not rules.is_four(4, True)
    assert rules.is_six(6, False) and not rules.is_six(6, True)
    assert not rules.is_four(5, False)


def test_bowling_dot_ball():
    assert rules.is_bowling_dot(0, 0, 0)
    assert not rules.is_bowling_dot(0, 1, 0)   # a wide is not a legal ball
    assert not rules.is_bowling_dot(0, 0, 1)   # nor is a no-ball
    assert not rules.is_bowling_dot(1, 0, 0)


def test_bowler_wicket_kinds():
    for kind in ("bowled", "caught", "caught and bowled", "lbw", "stumped", "hit wicket"):
        assert rules.is_bowler_wicket(kind)
    for kind in ("run out", "retired hurt", "retired out", "retired not out", "obstructing the field",
                 "hit the ball twice", "timed out"):
        assert not rules.is_bowler_wicket(kind)


def test_dismissal_kinds():
    assert rules.is_dismissal("run out")
    assert rules.is_dismissal("retired out")
    assert rules.is_dismissal("timed out")
    assert not rules.is_dismissal("retired hurt")
    assert not rules.is_dismissal("retired not out")


def test_death_overs_are_16_to_20():
    assert [o for o in range(25) if rules.is_death_over(o)] == [15, 16, 17, 18, 19]


def test_ratio_rounds_half_up_and_is_none_when_undefined():
    assert rules.ratio(1, 8) == Decimal("0.13")         # 0.125 -> 0.13 (not banker's 0.12)
    assert rules.ratio(52, 49, 100) == Decimal("106.12")
    assert rules.ratio(12, 24, 6) == Decimal("3.00")
    assert rules.ratio(5, 0) is None
    assert rules.ratio(0, 3) == Decimal("0.00")


def test_overs_notation():
    assert rules.overs_notation(13) == "2.1"
    assert rules.overs_notation(24) == "4.0"
