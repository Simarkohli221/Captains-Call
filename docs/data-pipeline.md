# Data pipeline: Cricsheet T20 ingestion and statistics

The Python package in `data-pipeline/` downloads ball-by-ball T20 data from
[Cricsheet](https://cricsheet.org/), imports it into PostgreSQL and computes every
player statistic the product shows. The LLM never computes or changes statistics.

## Source and licence

| Item | Value |
| ---- | ----- |
| Provider | Cricsheet, https://cricsheet.org/downloads/ |
| Archives used by default | `t20s` (T20 internationals, men's and women's) and `ipl` (Indian Premier League) |
| Archive URL pattern | `https://cricsheet.org/downloads/<key>_json.zip` |
| Format | JSON; all 7,154 files downloaded on 2026-12-03 have `meta.data_version` 1.3.0 |
| Licence | [Open Data Commons Attribution License (ODC-BY 1.0)](https://opendatacommons.org/licenses/by/1-0/). Attribution: "Data from Cricsheet (cricsheet.org)". |

Other T20 archives (`it20s`, `bbl`, `wbb`, `bpl`, `cpl`, `ilt`, `lpl`, `mlc`, `ntb`, `psl`,
`sat`, `sma`, `wpl`) can be added with `CRICSHEET_T20_DATASETS` or `--datasets`. Run
`python -m captains_call_pipeline datasets` for the list. The Hundred (`hnd`) is excluded
because it is not a T20 format.

### Coverage limitations

- **Cricsheet does not hold every T20 ever played.** The statistics cover only the matches
  in the downloaded archives. A player's "career" figures are their figures *in the
  imported Cricsheet matches*, which can differ from official career records.
- The `t20s` archive covers only the official T20 internationals that Cricsheet has
  ball-by-ball data for. Its earliest and latest match dates are reported by `summary`.
- Cricsheet's own notes say matches involving **Afghanistan's men's team** and the
  **Afghanistan Premier League** are withheld. So Afghanistan men's internationals are
  missing, and opponents' figures from those matches are missing too.
- By default only `t20s` and `ipl` are imported. Franchise leagues other than the IPL
  (BBL, PSL, CPL and others) are not included unless added.
- Statistics combine every imported T20 match (international and IPL) into one `t20` record
  per player. They are not split by competition.
- Only matches that have a Cricsheet file are included. No-result matches that do have a file
  (127 in the downloaded data) count as appearances.
- A file is rejected when the same player name appears in both squads, because its
  deliveries cannot be attributed to the right person. In the 2026-12-03 download this
  rejected one file: `t20s/1229824.json` (Isle of Man v Guernsey, 2020-08-21, where
  "J Butler" is listed for both teams under one registry id). That match is not imported.
- Team names are kept exactly as recorded, so a renamed franchise appears under both names
  (e.g. *Delhi Daredevils* and *Delhi Capitals*, *Kings XI Punjab* and *Punjab Kings*).

## Real JSON structure (as inspected)

Every file in the two archives was inspected before the importer was written (7,154 files:
5,911 `t20s` and 1,243 `ipl`; 1,630,785 deliveries). What was found:

```
{
  "meta":    { "data_version": "1.3.0", "created": "2026-…", "revision": 1 },
  "info":    { … match metadata … },
  "innings": [ { "team": …, "overs": [ { "over": 0, "deliveries": [ … ] } ], … } ]
}
```

### `info`

| Field | Observed | Stored as |
| ----- | -------- | --------- |
| `match_type` | always `"T20"` here (`"IT20"` exists in `it20s`) | `matches.source_match_type`, `format = 't20'` |
| `balls_per_over` | always 6. Other values are rejected as unsupported | not stored |
| `gender` | `male` / `female` | `matches.gender` |
| `team_type` | `international` / `club` | `matches.team_type` |
| `teams` | exactly 2 | `team_a`, `team_b` |
| `dates` | 1 date, or 2 for 10 matches spanning midnight or a reserve day | `match_date` = first date |
| `season` | string (`"2023/24"`) or integer (`2017`) | text |
| `event.name` | missing in 66 files | `competition` (NULL when missing) |
| `venue`, `city` | `city` missing in 230 files | `venue`, `city` (NULL when missing) |
| `outcome` | `winner`+`by`, `result: "no result"`, `result: "tie"` (+ `eliminator` / `bowl_out`), sometimes `method` (DLS) | `status` = `completed` or `no_result`. Winners are **not** stored (by design, see architecture.md) |
| `players` | squad per team: 11, or 12 to 13 with impact or concussion substitutes | `match_players` |
| `registry.people` | name → 8-hex Cricsheet person id; **also lists umpires and referees** | player identity (officials are never turned into players) |

### `innings[]`

| Field | Observed | Handling |
| ----- | -------- | -------- |
| `super_over: true` | 130 innings; a match can have up to 8 innings with repeated super overs | `deliveries.is_super_over`; **excluded from all statistics** |
| `penalty_runs {pre, post}` | 4 innings, not attached to any delivery | not part of any player statistic |
| `miscounted_overs`, `absent_hurt`, `powerplays`, `target` | present in some files | not needed for statistics; not stored |
| `overs[].over` | 0-based (over 0 = first over); no regular over beyond 19 | `deliveries.over_number` |

### Deliveries

| Field | Observed | Stored as |
| ----- | -------- | --------- |
| `batter`, `bowler`, `non_striker` | names, all present in the registry | player FKs via registry id |
| `runs.batter / extras / total` | `total = batter + extras` in every file | `batter_runs`, `extra_runs`, `total_runs` (generated) |
| `runs.non_boundary` | 75 fours and 22 sixes that were run, not hit to the boundary | `non_boundary` (not counted as 4s or 6s) |
| `extras` | `wides`, `noballs`, `byes`, `legbyes`, `penalty`; **combined on one ball** (e.g. no-ball + byes 380 times, no-ball + leg-byes 57 times, penalty with wides 4 times) | one column per type, plus `extras_type` = primary type |
| `wickets[]` | 7 deliveries carry several wickets (e.g. bowled + timed out; one with 10 × "retired out") | first in `deliveries`, all in `delivery_wickets` |
| `wickets[].kind` | caught, bowled, run out, lbw, caught and bowled, stumped, retired hurt, hit wicket, retired out, obstructing the field, retired not out, hit the ball twice, timed out | `delivery_wickets.kind` |
| sequence in over | 88 overs have more than six legal balls (umpire miscounts kept by Cricsheet) | `ball_number` = 1-based position including wides and no-balls, so it is always unique |

Known source anomaly: one wide (in a super over of match 423788) records a batter run. It is
stored as recorded. As a super-over delivery, it does not reach any statistic.

### Player identity

Names are **not** unique: 78 names belong to more than one person (e.g. four different
"Rashid Khan" registry ids). 21 people appear under more than one name (e.g. *KH Brunt* →
*KH Sciver-Brunt*). Identity is therefore the registry id only (`players.external_id`).

- `players.name` is the name recorded in that player's most recent match.
- `players.country` is the team of their most recent *international* match, and stays NULL
  for players with no international match.
- `match_players.source_name` keeps the name exactly as each match recorded it.
- Playing role and batting and bowling style are not in Cricsheet and stay NULL. They are
  never guessed.

## Schema mapping (migration `0004_cricsheet_ingestion`)

```mermaid
erDiagram
    matches ||--o{ match_players : "squad"
    players ||--o{ match_players : "plays in"
    matches ||--o{ deliveries : "contains"
    deliveries ||--o{ delivery_wickets : "records"
    players ||--o{ delivery_wickets : "player out"
    players ||--o{ player_statistics : "per format"
    players ||--o{ player_matchups : "as batter / as bowler"
```

Columns were added to `matches` (provenance: `source_dataset`, `source_file_sha256`,
`source_data_version`, `source_revision`, `source_created`, `imported_at`; plus `gender`,
`team_type`, `city`), to `deliveries` (extras breakdown, `non_boundary`, `is_super_over`)
and to `player_statistics` (bowling innings, dots, death overs, boundary %, bowling strike
rate, `recent_form`, first and last match dates). The new tables are `delivery_wickets`,
`match_players` and `player_matchups`. A database check enforces
`extra_runs = wides + noballs + byes + legbyes + penalty`.

## Scoring rules

All rules live in `captains_call_pipeline/statistics/rules.py`. They are implemented twice:
the SQL engine (`statistics/engine.py`) and an independent in-memory accumulator
(`statistics/accumulator.py`). The tests and `validate` require the two to agree.

| Rule | Definition |
| ---- | ---------- |
| Legal delivery | neither a wide nor a no-ball (`wides = 0 AND noballs = 0`) |
| Ball faced (batter) | every delivery except wides. **No-balls are balls faced.** |
| Runs charged to bowler | `batter_runs + wides + noballs`. **Byes, leg-byes and penalty runs are not.** |
| Bowler wicket | kind ∈ {bowled, caught, caught and bowled, lbw, stumped, hit wicket}. **Run outs, obstructing the field, hit the ball twice, timed out and retirements are not.** |
| Batting dismissal | every wicket entry **except** `retired hurt` and `retired not out`. `retired out` and `timed out` count as dismissals. |
| Four / six | `batter_runs` = 4 / 6 **and not** `non_boundary` |
| Bowling dot ball | legal delivery with no run charged to the bowler (byes or leg-byes off it still make it a dot) |
| Death overs | overs 16 to 20 = Cricsheet `over` 15 to 19 |
| Super overs | excluded from every statistic |
| Batting innings | the player batted, was the non-striker, or was dismissed (e.g. timed out) in a non-super-over innings |
| Bowling innings | the player bowled at least one delivery in a non-super-over innings |
| Matches | appearances in a match squad (`match_players`), including no-result matches |

### Formulas

Ratios are rounded to 2 decimal places, half-up (`Decimal.ROUND_HALF_UP`), and are
**NULL when the denominator is 0**. Missing data is never turned into a zero: a not-out
batter has no average, and a player who never bowled has no economy.

| Statistic | Formula |
| --------- | ------- |
| Batting average | runs / dismissals |
| Strike rate | runs / balls faced × 100 |
| Boundary % | (fours + sixes) / balls faced × 100 |
| Bowling average | runs conceded / wickets |
| Economy | runs conceded / legal balls × 6 |
| Bowling strike rate | legal balls / wickets |
| Dot ball % | dot balls / legal balls × 100 |
| Death economy, death dot % | the same, restricted to overs 16 to 20 |
| Matchup strike rate | batter's runs off the bowler / balls faced from the bowler × 100 |
| Matchup economy | runs charged to the bowler / legal balls to the batter × 6 |
| Matchup dismissals | bowler-credited dismissals of that batter by that bowler (run outs excluded) |

### Recent form (`player_statistics.recent_form`)

The player's last 5 and last 10 matches, **ordered by actual match date** (newest first;
same-day ties by Cricsheet match id, numerically):

```json
{
  "last_5":  { "matches": 5, "batting_innings": 4, "runs": 112, "balls_faced": 90, "dismissals": 3,
               "batting_average": 37.33, "strike_rate": 124.44, "bowling_innings": 0,
               "balls_bowled": null, "runs_conceded": null, "wickets": null, "economy": null },
  "last_10": { "…": "same shape" },
  "matches": [ { "match_id": "<uuid>", "date": "2024-05-26", "team": "…", "opponent": "…",
                 "competition": "…", "batting": { "runs": 24, "balls_faced": 19, "dismissed": true,
                 "fours": 2, "sixes": 1 }, "bowling": null } ]
}
```

(The numbers above only illustrate the shape.) `batting: null` means *did not bat*, and
`bowling: null` means *did not bowl*. Neither is a zero.

### Verified against a published scorecard

The fixture `1298179.json` is the 2022 Men's T20 World Cup final (Pakistan v England, MCG).
The test suite recomputes, from the raw file, the published team totals (137/8 and 138/5),
every bowler's overs, runs and wickets (e.g. SM Curran 4-0-12-3, AU Rashid 4-1-22-2,
Shaheen Shah Afridi 2.1-13-1), and every batter's runs and balls (e.g. BA Stokes 52* off
49 balls, 5×4, 1×6). All of them match.

## Import behaviour

- **Idempotent:** each file's SHA-256 is stored in `matches.source_file_sha256`. A file with an
  unchanged hash is skipped, so a repeat import writes nothing.
- **Revisions:** a changed file replaces that match's deliveries, wickets and squad in place.
  The match keeps its UUID, so `match_snapshots` references survive.
- **Duplicates:** the same match id seen twice in one run is imported once and reported.
- **Malformed or unsupported files** (invalid JSON, inconsistent runs, unknown extras, names
  missing from the registry, a non-T20 match, `balls_per_over` ≠ 6) are reported with the
  reason and skipped. They never abort the run.
- **Batching:** `IMPORT_BATCH_SIZE` files (default 100) per transaction, written with COPY.
  If a batch fails, its files are retried one per transaction to isolate the bad file.
- **Statistics** (`stats`) replace `player_statistics` and `player_matchups` for the format in
  one transaction, so readers never see a half-updated state.
- Matches that Cricsheet later deletes from an archive are not deleted from the database.

## Validation (`validate`)

1. **Structural:** data present; no regular over beyond the 20th; delivery players are in the
   squads; `is_wicket` agrees with `delivery_wickets`; completed matches have deliveries;
   every match has provenance.
2. **Reconciliation:** statistics totals (runs, balls faced, balls bowled, runs conceded,
   wickets, dismissals) and matchup totals equal totals summed directly from the deliveries.
   Every stored ratio equals the ratio recomputed from the stored counts.
3. **Independent recompute:** for a seeded random sample of matches, the raw JSON is re-read
   and per-innings deliveries, runs, extras and wickets are compared with the database. For a
   sample of players, every one of their match files is re-read, career counts are recomputed
   with the in-memory accumulator, and the results are compared with `player_statistics`.

## Commands

```powershell
cd data-pipeline
.\.venv\Scripts\python.exe -m captains_call_pipeline check
.\.venv\Scripts\python.exe -m captains_call_pipeline download --format t20
.\.venv\Scripts\python.exe -m captains_call_pipeline import   --format t20
.\.venv\Scripts\python.exe -m captains_call_pipeline stats    --format t20
.\.venv\Scripts\python.exe -m captains_call_pipeline validate --format t20
.\.venv\Scripts\python.exe -m captains_call_pipeline summary  --format t20
```
