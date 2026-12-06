"""Statistics computed from real fixtures, checked against the published
scorecard of the 2022 Men's T20 World Cup final and against hand calculation."""

from datetime import date
from decimal import Decimal

from captains_call_pipeline.statistics.accumulator import accumulate
from captains_call_pipeline.statistics.batting import batting_metrics
from captains_call_pipeline.statistics.bowling import bowling_metrics
from captains_call_pipeline.statistics.matchups import matchup_metrics
from captains_call_pipeline.statistics.recent_form import MatchLine, build_recent_form
from captains_call_pipeline.statistics.rules import overs_notation

from .conftest import FINAL_2022, MULTI_WICKET, NOBALL_BYES, NON_BOUNDARY, PENALTY, SUPER_OVER, load_match


def _by_name(match_ids):
    matches = [load_match(m) for m in match_ids]
    acc = accumulate(matches)
    ids = {}
    for m in matches:
        ids.update(m.registry)
    return acc, ids


# Published scorecard: (overs, runs conceded, wickets)
ENGLAND_BOWLING = {
    "BA Stokes": ("4.0", 32, 1), "CR Woakes": ("3.0", 26, 0), "SM Curran": ("4.0", 12, 3),
    "AU Rashid": ("4.0", 22, 2), "CJ Jordan": ("4.0", 27, 2), "LS Livingstone": ("1.0", 16, 0),
}
PAKISTAN_BOWLING = {
    "Shaheen Shah Afridi": ("2.1", 13, 1), "Naseem Shah": ("4.0", 30, 0), "Haris Rauf": ("4.0", 23, 2),
    "Shadab Khan": ("4.0", 20, 1), "Mohammad Wasim": ("4.0", 38, 1), "Iftikhar Ahmed": ("0.5", 13, 0),
}
# Published scorecard: (runs, balls)
BATTING = {
    "Mohammad Rizwan": (15, 14), "Babar Azam": (32, 28), "Mohammad Haris": (8, 12), "Shan Masood": (38, 28),
    "Iftikhar Ahmed": (0, 6), "Shadab Khan": (20, 14), "Mohammad Nawaz": (5, 7), "Mohammad Wasim": (4, 8),
    "Shaheen Shah Afridi": (5, 3), "Haris Rauf": (1, 1),
    "JC Buttler": (26, 17), "AD Hales": (1, 2), "PD Salt": (10, 9), "BA Stokes": (52, 49),
    "HC Brook": (20, 23), "MM Ali": (19, 13), "LS Livingstone": (1, 1),
}


def test_final_bowling_figures_match_scorecard():
    acc, ids = _by_name([FINAL_2022])
    for name, (overs, runs, wickets) in {**ENGLAND_BOWLING, **PAKISTAN_BOWLING}.items():
        b = acc.players[ids[name]].bowling
        assert (overs_notation(b.balls), b.runs_conceded, b.wickets) == (overs, runs, wickets), name


def test_final_batting_figures_match_scorecard():
    acc, ids = _by_name([FINAL_2022])
    for name, (runs, balls) in BATTING.items():
        b = acc.players[ids[name]].batting
        assert (b.runs, b.balls_faced) == (runs, balls), name


def test_final_derived_metrics():
    acc, ids = _by_name([FINAL_2022])
    stokes = acc.players[ids["BA Stokes"]].batting
    assert (stokes.fours, stokes.sixes, stokes.dismissals) == (5, 1, 0)
    m = batting_metrics(stokes)
    assert m.strike_rate == Decimal("106.12")
    assert m.average is None                     # not out: average undefined, not 0 or 52
    assert m.boundary_percentage == Decimal("12.24")  # 6 / 49 * 100

    curran = acc.players[ids["SM Curran"]]
    w = bowling_metrics(curran.bowling)
    assert w.economy == Decimal("3.00")
    assert w.average == Decimal("4.00")
    assert w.strike_rate == Decimal("8.00")
    assert curran.batting.innings == 0           # did not bat
    assert batting_metrics(curran.batting).strike_rate is None


def test_final_death_overs_hand_calculated():
    m = load_match(FINAL_2022)
    acc, ids = _by_name([FINAL_2022])
    for name in ENGLAND_BOWLING:
        pid = ids[name]
        death = [d for i in m.innings for d in i.deliveries if 15 <= d.over <= 19 and d.bowler == name]
        b = acc.players[pid].bowling
        assert b.death_balls == sum(1 for d in death if not d.wides and not d.noballs)
        assert b.death_runs_conceded == sum(d.batter_runs + d.wides + d.noballs for d in death)


def test_super_over_deliveries_are_excluded():
    m = load_match(SUPER_OVER)
    acc, ids = _by_name([SUPER_OVER])
    for name in {d.bowler for d in m.innings[2].deliveries + m.innings[3].deliveries}:
        regular = [d for i in m.innings[:2] for d in i.deliveries if d.bowler == name]
        assert acc.players[ids[name]].bowling.balls == sum(1 for d in regular if not d.wides and not d.noballs)
        assert acc.players[ids[name]].bowling.runs_conceded == sum(d.batter_runs + d.wides + d.noballs for d in regular)


def test_run_out_is_a_dismissal_but_not_a_bowler_wicket():
    m = load_match(SUPER_OVER)
    acc, ids = _by_name([SUPER_OVER])
    # Delivery 1.18.7: AJ Tye run out off JJ Bumrah.
    assert acc.players[ids["AJ Tye"]].batting.dismissals == 1
    bumrah_wickets = sum(1 for i in m.innings[:2] for d in i.deliveries if d.bowler == "JJ Bumrah"
                         for w in d.wickets if w.kind != "run out")
    assert acc.players[ids["JJ Bumrah"]].bowling.wickets == bumrah_wickets


def test_multiple_wickets_and_timed_out():
    acc, ids = _by_name([MULTI_WICKET])
    r_choden = acc.players[ids["R Choden"]].batting
    assert r_choden.dismissals == 1                 # timed out is a dismissal
    assert r_choden.innings == 1                    # she has a batting innings without facing a ball
    assert acc.players[ids["N Choden"]].batting.dismissals == 1
    # The bowler gets the bowled wicket only, not the timed out.
    m = load_match(MULTI_WICKET)
    kunwar_bowler_wickets = sum(1 for i in m.innings for d in i.deliveries if d.bowler == "K Kunwar"
                                for w in d.wickets if w.kind in ("bowled", "caught", "caught and bowled",
                                                                  "lbw", "stumped", "hit wicket"))
    assert acc.players[ids["K Kunwar"]].bowling.wickets == kunwar_bowler_wickets


def test_retired_hurt_is_not_a_dismissal():
    acc, ids = _by_name([PENALTY])
    m = load_match(PENALTY)
    stirling_outs = [w for i in m.innings for d in i.deliveries for w in d.wickets if w.player_out == "PR Stirling"]
    assert [w.kind for w in stirling_outs] == ["retired hurt"]
    assert acc.players[ids["PR Stirling"]].batting.dismissals == 0


def test_penalty_runs_are_not_charged_to_the_bowler():
    m = load_match(PENALTY)
    acc, ids = _by_name([PENALTY])
    javed = [d for i in m.innings for d in i.deliveries if d.bowler == "Amjad Javed"]
    assert any(d.penalty == 5 for d in javed)
    assert acc.players[ids["Amjad Javed"]].bowling.runs_conceded == sum(
        d.batter_runs + d.wides + d.noballs for d in javed)
    assert acc.players[ids["Amjad Javed"]].bowling.runs_conceded < sum(d.total_runs for d in javed)


def test_noball_byes_charge_only_the_noball_and_count_as_ball_faced():
    m = load_match(NOBALL_BYES)
    acc, ids = _by_name([NOBALL_BYES])
    robert = [d for i in m.innings for d in i.deliveries if d.bowler == "K Robert"]
    b = acc.players[ids["K Robert"]].bowling
    assert b.runs_conceded == sum(d.batter_runs + d.wides + d.noballs for d in robert)
    assert b.balls == sum(1 for d in robert if not d.wides and not d.noballs)
    turan = [d for i in m.innings for d in i.deliveries if d.batter == "Suzan Turan"]
    assert acc.players[ids["Suzan Turan"]].batting.balls_faced == sum(1 for d in turan if not d.wides)


def test_non_boundary_six_is_not_counted_as_a_six():
    m = load_match(NON_BOUNDARY)
    acc, ids = _by_name([NON_BOUNDARY])
    roy = [d for i in m.innings for d in i.deliveries if d.batter == "JJ Roy"]
    assert any(d.non_boundary for d in roy)
    assert acc.players[ids["JJ Roy"]].batting.sixes == sum(
        1 for d in roy if d.batter_runs == 6 and not d.non_boundary)


def test_matchup_counts_and_metrics():
    m = load_match(FINAL_2022)
    acc, ids = _by_name([FINAL_2022])
    # Stokes v Mohammad Wasim, counted by hand from the file: 13 deliveries
    # (2 wides), 17 batter runs, 11 balls faced, 19 runs charged to Wasim.
    pair = acc.matchups[(ids["BA Stokes"], ids["Mohammad Wasim"])]
    assert (pair.deliveries, pair.runs, pair.balls_faced, pair.legal_balls, pair.runs_conceded) == (13, 17, 11, 11, 19)
    metrics = matchup_metrics(pair)
    assert metrics.strike_rate == Decimal("154.55")   # 17 / 11 * 100
    assert metrics.economy == Decimal("10.36")        # 19 / 11 * 6
    # Stokes never faced Shaheen Shah Afridi: no matchup row, not a row of zeros.
    assert (ids["BA Stokes"], ids["Shaheen Shah Afridi"]) not in acc.matchups
    # Curran dismissed Rizwan, so the matchup records one dismissal.
    assert acc.matchups[(ids["Mohammad Rizwan"], ids["SM Curran"])].dismissals == 1


def _line(external_id, day, batted=True, runs=0, balls=0, out=False, bowled=False, wickets=0):
    return MatchLine(external_id, external_id, day, "A", "B", None, batted, runs, balls, out, 0, 0,
                     bowled, 6 if bowled else 0, 10 if bowled else 0, wickets)


def test_recent_form_orders_by_match_date_not_input_order():
    lines = [_line(str(i), date(2024, 1, 1 + i), runs=i, balls=10) for i in range(12)]
    form = build_recent_form(list(reversed(lines[6:])) + lines[:6])
    assert [m["match_id"] for m in form["matches"]] == [str(i) for i in range(11, 1, -1)]
    assert form["last_5"]["runs"] == sum(range(7, 12))
    assert form["last_10"]["matches"] == 10


def test_recent_form_uses_null_for_did_not_bat():
    lines = [_line("1", date(2024, 1, 1), batted=False, bowled=True, wickets=2),
             _line("2", date(2024, 1, 2), batted=False, bowled=True, wickets=1)]
    form = build_recent_form(lines)
    assert form["last_5"]["runs"] is None
    assert form["last_5"]["batting_average"] is None
    assert form["last_5"]["wickets"] == 3
    assert form["matches"][0]["batting"] is None


def test_recent_form_same_day_tiebreak_uses_match_id():
    lines = [_line("1000", date(2024, 1, 1)), _line("999", date(2024, 1, 1))]
    assert [m["match_id"] for m in build_recent_form(lines)["matches"]] == ["1000", "999"]
