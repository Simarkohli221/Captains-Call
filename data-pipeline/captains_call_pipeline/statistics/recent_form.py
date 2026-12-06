"""Recent form over a player's last 5 and last 10 matches.

Matches are ordered by actual match date (newest first), ties broken by the
Cricsheet match id. A match where the player did not bat (or bowl) has null
batting (or bowling) figures, never zeros, so "did not bat" is not confused
with "scored 0".
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Any

from .rules import ratio

WINDOWS = (5, 10)


@dataclass(frozen=True)
class MatchLine:
    match_id: str
    external_id: str
    match_date: date
    team: str
    opponent: str
    competition: str | None
    batted: bool
    runs: int
    balls_faced: int
    dismissed: bool
    fours: int
    sixes: int
    bowled: bool
    balls_bowled: int
    runs_conceded: int
    wickets: int


def sort_key(line: MatchLine) -> tuple[date, int, str]:
    numeric = int(line.external_id) if line.external_id.isdigit() else -1
    return (line.match_date, numeric, line.external_id)


def _number(value: Any) -> float | None:
    return None if value is None else float(value)


def _summary(lines: list[MatchLine]) -> dict[str, Any]:
    batted = [line for line in lines if line.batted]
    bowled = [line for line in lines if line.bowled]
    runs = sum(line.runs for line in batted)
    balls = sum(line.balls_faced for line in batted)
    outs = sum(1 for line in batted if line.dismissed)
    balls_bowled = sum(line.balls_bowled for line in bowled)
    conceded = sum(line.runs_conceded for line in bowled)
    return {
        "matches": len(lines),
        "batting_innings": len(batted),
        "runs": runs if batted else None,
        "balls_faced": balls if batted else None,
        "dismissals": outs if batted else None,
        "batting_average": _number(ratio(runs, outs)),
        "strike_rate": _number(ratio(runs, balls, 100)),
        "bowling_innings": len(bowled),
        "balls_bowled": balls_bowled if bowled else None,
        "runs_conceded": conceded if bowled else None,
        "wickets": sum(line.wickets for line in bowled) if bowled else None,
        "economy": _number(ratio(conceded, balls_bowled, 6)),
    }


def _line_json(line: MatchLine) -> dict[str, Any]:
    return {
        "match_id": line.match_id,
        "date": line.match_date.isoformat(),
        "team": line.team,
        "opponent": line.opponent,
        "competition": line.competition,
        "batting": None if not line.batted else {
            "runs": line.runs, "balls_faced": line.balls_faced, "dismissed": line.dismissed,
            "fours": line.fours, "sixes": line.sixes,
        },
        "bowling": None if not line.bowled else {
            "balls": line.balls_bowled, "runs_conceded": line.runs_conceded, "wickets": line.wickets,
        },
    }


def build_recent_form(lines: list[MatchLine]) -> dict[str, Any]:
    ordered = sorted(lines, key=sort_key, reverse=True)
    form: dict[str, Any] = {f"last_{n}": _summary(ordered[:n]) for n in WINDOWS}
    form["matches"] = [_line_json(line) for line in ordered[:max(WINDOWS)]]
    return form
