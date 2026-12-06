import copy
import json
from datetime import date

import pytest

from captains_call_pipeline.cricsheet.normalizer import normalize, primary_extras_type
from captains_call_pipeline.cricsheet.parser import (
    MalformedMatchError,
    UnsupportedMatchError,
    parse_bytes,
    parse_document,
)

from .conftest import (
    FINAL_2022, MULTI_WICKET, NO_RESULT, NOBALL_BYES, NON_BOUNDARY, PENALTY, SUPER_OVER, WIDE_WITH_RUN,
    fixture_document, fixture_path, load_match,
)


def test_every_fixture_parses(all_fixture_ids):
    assert len(all_fixture_ids) == 8
    for match_id in all_fixture_ids:
        match = load_match(match_id)
        assert match.external_id == match_id
        assert len(match.sha256) == 64
        assert match.data_version.startswith("1.")


def test_final_metadata():
    m = load_match(FINAL_2022)
    assert m.teams == ("Pakistan", "England")
    assert m.match_date == date(2022, 11, 13)
    assert m.competition == "ICC Men's T20 World Cup"
    assert (m.gender, m.team_type, m.match_type, m.status) == ("male", "international", "T20", "completed")
    assert m.venue is not None and "Melbourne" in m.venue
    assert len(m.squads["Pakistan"]) == 11 and len(m.squads["England"]) == 11


def test_team_totals_match_published_scorecard():
    m = load_match(FINAL_2022)
    totals = [(i.batting_team, sum(d.total_runs for d in i.deliveries), sum(len(d.wickets) for d in i.deliveries))
              for i in m.innings]
    assert totals == [("Pakistan", 137, 8), ("England", 138, 5)]


def test_ball_numbers_count_every_delivery_in_the_over():
    m = load_match(NOBALL_BYES)
    over_11 = [d for d in m.innings[0].deliveries if d.over == 11]
    assert [d.ball for d in over_11] == list(range(1, len(over_11) + 1))
    assert len(over_11) >= 9  # an over with extras has more than six deliveries


def test_super_over_innings_are_flagged():
    m = load_match(SUPER_OVER)
    assert [i.is_super_over for i in m.innings] == [False, False, True, True]
    assert all(d.is_super_over for d in m.innings[2].deliveries)


def test_multiple_wickets_on_one_delivery():
    m = load_match(MULTI_WICKET)
    d = next(d for i in m.innings for d in i.deliveries if len(d.wickets) > 1)
    assert [(w.player_out, w.kind) for w in d.wickets] == [("N Choden", "bowled"), ("R Choden", "timed out")]


def test_extras_breakdown():
    nb_byes = next(d for d in load_match(NOBALL_BYES).innings[0].deliveries if d.noballs and d.byes)
    assert (nb_byes.extras, nb_byes.noballs, nb_byes.byes, nb_byes.batter_runs) == (3, 1, 2, 0)
    penalty = next(d for d in load_match(PENALTY).innings[1].deliveries if d.penalty)
    assert (penalty.penalty, penalty.batter_runs, penalty.extras) == (5, 1, 5)
    assert primary_extras_type(nb_byes) == "noballs"
    assert primary_extras_type(penalty) == "penalty"


def test_non_boundary_flag():
    d = next(d for d in load_match(NON_BOUNDARY).innings[0].deliveries if d.non_boundary)
    assert d.batter_runs == 6


def test_no_result_match():
    m = load_match(NO_RESULT)
    assert m.status == "no_result"
    assert len(m.innings) == 1


def test_wide_with_batter_run_is_kept_as_recorded():
    d = next(d for i in load_match(WIDE_WITH_RUN).innings for d in i.deliveries if d.wides and d.batter_runs)
    assert d.is_super_over and (d.wides, d.batter_runs) == (1, 1)


def test_normalizer_excludes_officials_and_keeps_every_wicket():
    m = load_match(MULTI_WICKET)
    n = normalize(m)
    player_names = {p.name for p in n.players}
    officials = set(m.registry) - m.participants()
    assert officials, "the registry also lists umpires and referees"
    assert not player_names & officials
    assert len(n.wickets) == sum(len(d.wickets) for i in m.innings for d in i.deliveries)
    assert len(n.deliveries) == sum(len(i.deliveries) for i in m.innings)
    assert len(n.match_players) == sum(len(s) for s in m.squads.values())


# ── Malformed and unsupported input ──────────────────────────────────────────

def _parse(doc: dict):
    return parse_document(doc, external_id="x", sha256="0" * 64)


def _first_delivery(doc: dict) -> dict:
    return doc["innings"][0]["overs"][0]["deliveries"][0]


def test_rejects_invalid_json():
    with pytest.raises(MalformedMatchError):
        parse_bytes(b"{not json", external_id="x")


def test_rejects_truncated_file():
    raw = fixture_path(FINAL_2022).read_bytes()
    with pytest.raises(MalformedMatchError):
        parse_bytes(raw[: len(raw) // 2], external_id="x")


@pytest.mark.parametrize("mutate, message", [
    (lambda d: d.pop("innings"), "innings"),
    (lambda d: d["info"].pop("dates"), "info.dates"),
    (lambda d: d["info"].update(teams=["England"]), "exactly two"),
    (lambda d: _first_delivery(d)["runs"].update(total=99), "runs.total"),
    (lambda d: _first_delivery(d).update(extras={"overthrows": 1}), "unknown keys"),
    (lambda d: _first_delivery(d).update(batter="Nobody Known"), "registry"),
    (lambda d: _first_delivery(d)["runs"].update(batter=-1), "non-negative"),
    (lambda d: d["info"].update(outcome={"result": "abandoned"}), "outcome"),
    # Real case (t20s/1229824.json): "J Butler" listed for both teams under one registry id.
    (lambda d: d["info"]["players"]["England"].__setitem__(0, d["info"]["players"]["Pakistan"][0]),
     "both squads"),
])
def test_rejects_malformed_documents(mutate, message):
    doc = copy.deepcopy(fixture_document(FINAL_2022))
    mutate(doc)
    with pytest.raises(MalformedMatchError, match=message):
        _parse(doc)


def test_rejects_non_t20_and_non_six_ball_overs():
    doc = copy.deepcopy(fixture_document(FINAL_2022))
    doc["info"]["match_type"] = "ODI"
    with pytest.raises(UnsupportedMatchError):
        _parse(doc)
    doc = copy.deepcopy(fixture_document(FINAL_2022))
    doc["info"]["balls_per_over"] = 5
    with pytest.raises(UnsupportedMatchError):
        _parse(doc)


def test_parse_bytes_accepts_utf8_bom():
    raw = b"\xef\xbb\xbf" + json.dumps(fixture_document(FINAL_2022)).encode()
    assert parse_bytes(raw, external_id=FINAL_2022).teams == ("Pakistan", "England")
