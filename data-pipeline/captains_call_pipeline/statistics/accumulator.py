"""In-memory statistics computed straight from parsed match files.

This is a second, independent implementation of the counts the SQL engine
produces (statistics/engine.py). Tests and `validate` compare the two, so an
error in either the SQL or the import shows up as a mismatch. Players are keyed
by Cricsheet registry id. Super-over deliveries are excluded throughout.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field

from ..cricsheet.parser import Match
from . import rules
from .batting import BattingCounts
from .bowling import BowlingCounts
from .matchups import MatchupCounts
from .recent_form import MatchLine


@dataclass
class PlayerTotals:
    matches: set[str] = field(default_factory=set)
    batting: BattingCounts = field(default_factory=BattingCounts)
    bowling: BowlingCounts = field(default_factory=BowlingCounts)
    lines: dict[str, MatchLine] = field(default_factory=dict)


@dataclass
class _Line:
    batted: bool = False
    runs: int = 0
    balls_faced: int = 0
    dismissed: bool = False
    fours: int = 0
    sixes: int = 0
    bowled: bool = False
    balls_bowled: int = 0
    runs_conceded: int = 0
    wickets: int = 0


@dataclass
class Accumulated:
    players: dict[str, PlayerTotals]
    matchups: dict[tuple[str, str], MatchupCounts]


def accumulate(matches: Iterable[Match]) -> Accumulated:
    players: dict[str, PlayerTotals] = defaultdict(PlayerTotals)
    matchups: dict[tuple[str, str], MatchupCounts] = defaultdict(MatchupCounts)

    for match in matches:
        reg = match.registry
        team_of = {reg[name]: team for team, squad in match.squads.items() for name in squad}
        for player_id in team_of:
            players[player_id].matches.add(match.external_id)

        lines: dict[str, _Line] = defaultdict(_Line)
        batting_innings: set[tuple[str, int]] = set()
        bowling_innings: set[tuple[str, int]] = set()

        for innings in match.innings:
            if innings.is_super_over:
                continue
            for d in innings.deliveries:
                batter, bowler, non_striker = reg[d.batter], reg[d.bowler], reg[d.non_striker]
                legal = rules.is_legal(d.wides, d.noballs)
                faced = rules.is_ball_faced(d.wides)
                charged = rules.bowler_runs(d.batter_runs, d.wides, d.noballs)
                four = rules.is_four(d.batter_runs, d.non_boundary)
                six = rules.is_six(d.batter_runs, d.non_boundary)
                dot = rules.is_bowling_dot(d.batter_runs, d.wides, d.noballs)
                death = rules.is_death_over(d.over)
                bowler_wickets = sum(1 for w in d.wickets if rules.is_bowler_wicket(w.kind))

                batting_innings.update({(batter, d.innings), (non_striker, d.innings)})
                bowling_innings.add((bowler, d.innings))

                bat = players[batter].batting
                bat.runs += d.batter_runs
                bat.balls_faced += faced
                bat.fours += four
                bat.sixes += six
                line = lines[batter]
                line.batted = True
                line.runs += d.batter_runs
                line.balls_faced += faced
                line.fours += four
                line.sixes += six
                lines[non_striker].batted = True

                bowl = players[bowler].bowling
                bowl.balls += legal
                bowl.runs_conceded += charged
                bowl.wickets += bowler_wickets
                bowl.dot_balls += dot
                if death:
                    bowl.death_balls += legal
                    bowl.death_runs_conceded += charged
                    bowl.death_wickets += bowler_wickets
                    bowl.death_dot_balls += dot
                bline = lines[bowler]
                bline.bowled = True
                bline.balls_bowled += legal
                bline.runs_conceded += charged
                bline.wickets += bowler_wickets

                for wicket in d.wickets:
                    out = reg[wicket.player_out]
                    batting_innings.add((out, d.innings))
                    lines[out].batted = True
                    if rules.is_dismissal(wicket.kind):
                        players[out].batting.dismissals += 1
                        lines[out].dismissed = True

                pair = matchups[(batter, bowler)]
                pair.deliveries += 1
                pair.balls_faced += faced
                pair.legal_balls += legal
                pair.runs += d.batter_runs
                pair.runs_conceded += charged
                pair.dot_balls += dot
                pair.fours += four
                pair.sixes += six
                pair.dismissals += sum(
                    1 for w in d.wickets if rules.is_bowler_wicket(w.kind) and reg[w.player_out] == batter
                )

        for player_id, _ in batting_innings:
            players[player_id].batting.innings += 1
        for player_id, _ in bowling_innings:
            players[player_id].bowling.innings += 1

        for player_id, team in team_of.items():
            line = lines.get(player_id, _Line())
            opponent = match.teams[1] if team == match.teams[0] else match.teams[0]
            players[player_id].lines[match.external_id] = MatchLine(
                match_id=match.external_id, external_id=match.external_id, match_date=match.match_date,
                team=team, opponent=opponent, competition=match.competition,
                batted=line.batted, runs=line.runs, balls_faced=line.balls_faced, dismissed=line.dismissed,
                fours=line.fours, sixes=line.sixes, bowled=line.bowled, balls_bowled=line.balls_bowled,
                runs_conceded=line.runs_conceded, wickets=line.wickets,
            )

    return Accumulated(dict(players), dict(matchups))
