# Architecture

## Repository layout

```
captains-call/
├── package.json          # npm workspaces root (frontend + backend) and orchestration scripts
├── frontend/             # React 19 + Vite 8 + TypeScript + Tailwind CSS v4 (deployed to Vercel)
├── backend/              # Node.js + Express 5 + TypeScript REST API (deployed to Render)
├── data-pipeline/        # Python: Cricsheet ingestion + deterministic statistics (run offline/CI)
└── docs/                 # Architecture, conventions and product decisions
```

**Why npm workspaces?** The frontend and backend share a toolchain (Node, TypeScript, oxlint),
so one `npm install` at the root sets up both, a single lockfile pins every JS dependency, and the
root scripts (`dev`, `build`, `test`) orchestrate both apps. No Turborepo/Nx; for two packages
they would add configuration without benefit.

**Why is `data-pipeline/` outside the workspaces?** It is a Python project with its own runtime,
dependency manager and lifecycle (batch jobs, not a server). It talks to the rest of the system
only through PostgreSQL, which keeps the boundary clean.

## Runtime topology

```
 Browser ──► Vercel (static SPA) ──HTTPS /api/*──► Render (Express API) ──► PostgreSQL
                                                          │
                                                          ├──► Gemini API      (server-side only)
                                                          └──► CricketData.org (server-side only)

 data-pipeline (Python) ── Cricsheet JSON ──► computes statistics ──► PostgreSQL
```

- **Local development:** the Vite dev server proxies `/api/*` to `http://localhost:4000`,
  so the browser makes same-origin requests and needs no CORS or URL configuration.
- **Production:** the SPA reads `VITE_API_BASE_URL` at build time; the backend allows that
  origin via `CORS_ORIGINS`.
- **Secrets** (database URL, Gemini key, CricketData key) exist only in backend and pipeline
  environments. Anything prefixed `VITE_` is public by definition.

## Health checks

| Endpoint                 | Owner    | Purpose                                                                                       |
| ------------------------ | -------- | --------------------------------------------------------------------------------------------- |
| `GET /api/health`        | backend  | Liveness. No dependency calls; always fast. Use as Render's health check path.                |
| `GET /api/health/ready`  | backend  | Readiness: PostgreSQL reachable **and** all migrations applied → `200`, otherwise `503`. An unconfigured database is tolerated (`200`) only outside production. |
| `GET /api/health/db`     | backend  | Diagnostic: connectivity, latency, server version, database name and migration state. No credentials or row data. |
| `GET /health.json`       | frontend | Static liveness file served by Vite/Vercel; confirms the frontend deployment.                 |

## Core product invariants

1. **Statistics are computed, never generated.** All numbers come from the data pipeline or
   backend SQL over Cricsheet data. The LLM receives statistics as input; it never produces them.
2. **Historical vs live data are separate.** Every match and snapshot carries a `data_source`
   (`cricsheet`, `cricketdata`, `manual`).
3. **Frozen decision context.** A decision references an immutable `match_snapshots` row.
4. **No hindsight.** AI evaluation input comes only from the `evaluation_inputs` view: the frozen
   snapshot, the locked decision and its reasoning. Future deliveries and outcomes are unreachable.
5. **Evaluate before reveal.** The actual captain's decision is returned only once an evaluation
   for the user's decision has been stored.
6. **Fixed, versioned rubric.** Four criteria scored 0–25 each, total 0–100, stored with the
   rubric version and model name. The AI Reasoning Coach (`backend/src/services/ai-coach/`) builds
   its Gemini context only from `evaluation_inputs`, validates the structured response strictly,
   recomputes the total, and stores the SHA-256 of the context it sent (migration 0006). See
   [captain-mode.md](captain-mode.md#ai-reasoning-coach).

Invariants 3–6 are enforced **by the database** (constraints and triggers), not only by
application code. See [Database architecture](#database-architecture).

## Database architecture

PostgreSQL is the single source of truth. The schema has two halves:

- **Historical data** (`players`, `matches`, `deliveries`, `player_statistics`): written by the
  Cricsheet data pipeline; read to build snapshots and statistics.
- **Decision flow** (`match_snapshots` → `captain_decisions` → `decision_reasons` →
  `ai_evaluations`, with `actual_decisions` held apart): written by the backend.

### Entity relationships

```mermaid
erDiagram
    players ||--o{ deliveries : "bats / bowls / non-striker / dismissed"
    players ||--o{ player_statistics : "has per format"
    players ||--o{ player_matchups : "as batter / as bowler"
    players ||--o{ match_players : "plays in"
    players ||--o{ delivery_wickets : "player out"
    matches ||--o{ deliveries : "contains"
    matches ||--o{ match_players : "squad"
    deliveries ||--o{ delivery_wickets : "records (one or more)"
    matches ||--o{ match_snapshots : "frozen at decision points"
    match_snapshots ||--o{ captain_decisions : "decided by users"
    match_snapshots ||--o| actual_decisions : "real captain (hidden until reveal)"
    captain_decisions ||--|| decision_reasons : "explained by"
    captain_decisions ||--o| ai_evaluations : "evaluated once"

    players {
        uuid id PK
        text external_id UK
        text name
        text country
        text playing_role
        text batting_style
        text bowling_style
        timestamptz created_at
        timestamptz updated_at
    }
    matches {
        uuid id PK
        text external_id UK "unique with data_source"
        text data_source
        text format
        text competition
        text season
        text venue
        date match_date
        text team_a
        text team_b
        text status
        text gender
        text team_type
        text city
        text source_match_type
        text source_dataset "provenance: Cricsheet archive"
        text source_file_sha256 "provenance: idempotent re-import"
        text source_data_version
        int source_revision
        date source_created
        timestamptz imported_at
    }
    match_players {
        uuid match_id PK, FK
        uuid player_id PK, FK
        text team
        text source_name "name as recorded in that match"
    }
    delivery_wickets {
        uuid match_id PK, FK
        smallint innings PK, FK
        smallint over_number PK, FK
        smallint ball_number PK, FK
        smallint wicket_number PK
        uuid player_out_id FK
        text kind
    }
    player_matchups {
        uuid batter_id PK, FK
        uuid bowler_id PK, FK
        text format PK
        int deliveries
        int balls_faced
        int legal_balls
        int runs
        int runs_conceded
        int dismissals
        int dot_balls
        int fours
        int sixes
        numeric strike_rate
        numeric economy
        timestamptz updated_at
    }
    deliveries {
        bigint id PK
        uuid match_id FK
        smallint innings UK "unique: match, innings, over, ball"
        smallint over_number UK
        smallint ball_number UK
        text batting_team
        text bowling_team
        uuid batter_id FK
        uuid bowler_id FK
        uuid non_striker_id FK
        smallint batter_runs
        smallint extra_runs
        smallint total_runs "generated"
        text extras_type "primary type"
        smallint wides
        smallint noballs
        smallint byes
        smallint legbyes
        smallint penalty
        boolean non_boundary
        boolean is_super_over
        boolean is_wicket
        text wicket_kind
        uuid dismissed_player_id FK
    }
    player_statistics {
        uuid player_id PK, FK
        text format PK
        int matches
        int innings
        int runs
        int wickets
        numeric batting_average
        numeric strike_rate
        numeric bowling_average
        numeric economy
        numeric dot_ball_percentage
        int fours
        int sixes
        numeric boundary_percentage
        int bowling_innings
        int dot_balls
        numeric bowling_strike_rate
        int death_balls_bowled
        int death_runs_conceded
        int death_wickets
        int death_dot_balls
        numeric death_economy
        numeric death_dot_ball_percentage
        jsonb recent_form
        date first_match_date
        date last_match_date
        timestamptz updated_at
    }
    match_snapshots {
        uuid id PK
        uuid match_id FK
        smallint innings
        smallint over_number
        smallint ball_number
        int score
        smallint wickets
        int target
        int required_runs
        int remaining_balls
        jsonb available_players
        jsonb player_statistics
        date statistics_as_of
        timestamptz snapshot_timestamp
        text data_source
    }
    captain_decisions {
        uuid id PK
        uuid match_snapshot_id FK
        uuid user_id "nullable: anonymous"
        text decision_type
        jsonb selected_option
        timestamptz created_at
        timestamptz locked_at
    }
    decision_reasons {
        uuid id PK
        uuid captain_decision_id FK, UK
        text reasoning_text
        timestamptz created_at
    }
    ai_evaluations {
        uuid id PK
        uuid captain_decision_id FK, UK
        smallint statistical_reasoning_score
        smallint tactical_understanding_score
        smallint risk_assessment_score
        smallint justification_score
        smallint total_score
        text feedback
        jsonb strengths
        jsonb weaknesses
        text evaluation_rubric_version
        text model
        timestamptz evaluated_at
    }
    actual_decisions {
        uuid id PK
        uuid match_snapshot_id FK, UK
        jsonb actual_decision
        jsonb actual_outcome
        text source
        timestamptz created_at
        timestamptz revealed_at
    }
```

Cricsheet ingestion (migration `0004`), statistics definitions and coverage limitations are
documented in [data-pipeline.md](data-pipeline.md).

### Key design decisions

| Decision | Rationale |
| --- | --- |
| UUID keys (`gen_random_uuid()`), but `bigint` identity for `deliveries` | UUIDs are safe to expose in URLs. Deliveries number in the millions, are never addressed individually and benefit from compact keys. |
| `deliveries` unique on `(match_id, innings, over_number, ball_number)` | Makes ingestion idempotent. `over_number` is 0-based (Cricsheet). `ball_number` counts every delivery in the over, including wides and no-balls, so it stays unique in 7+ ball overs. |
| `total_runs` is a generated column | It can never disagree with `batter_runs + extra_runs`. |
| `player_statistics` stores raw counts (`balls_faced`, `dismissals`, `balls_bowled`, `runs_conceded`) beside the ratios | Every ratio can be reproduced and audited. Ratios are `NULL` when undefined (for example, an average with 0 dismissals). `NUMERIC` avoids float rounding in storage. |
| `matches` has no result or winner column | Outcomes live only in `actual_decisions`, so they cannot leak into evaluation input through a join. |
| JSONB for `available_players`, `player_statistics` (snapshot), `selected_option`, `strengths`/`weaknesses`, `actual_decision`/`actual_outcome` | These are point-in-time documents whose shape varies by decision type. A snapshot must preserve exactly what was shown, not a live reference to tables that change later. CHECK constraints enforce the JSON type (object or array). |
| `match_snapshots.statistics_as_of` (additional column) | The cut-off date of the statistics in the snapshot. A trigger rejects a snapshot whose statistics post-date the match. Without it, career aggregates computed today would leak hindsight into historical replays. |
| `ai_evaluations.model` (additional column) | Recorded with the rubric version so each score can be reproduced and audited. |
| `user_id` has no foreign key | There is no users table yet, and anonymous demo users have `NULL`. The FK is added with authentication. |
| `match_snapshots` unique per `(match_id, innings, over_number, ball_number)` | One canonical decision point per delivery. All users deciding at that point are evaluated against identical context. |

### Integrity rules enforced in the database

| Rule | Mechanism |
| --- | --- |
| Snapshots cannot change | `BEFORE UPDATE` trigger raises `restrict_violation` |
| Snapshot statistics cannot post-date the match | `BEFORE INSERT` trigger compares `statistics_as_of` with `matches.match_date` |
| A decision is inserted unlocked, locked only once it has a reason, and is frozen once locked | `guard_captain_decision` trigger |
| A reason cannot be written after the decision is locked | `guard_decision_child('false')` trigger |
| An evaluation can only be stored for a locked decision, at most once, and is immutable | `guard_decision_child('true')` trigger, `UNIQUE(captain_decision_id)`, `BEFORE UPDATE` trigger |
| `total_score` equals the sum of the four 0–25 criteria | CHECK constraints |
| AI input has no path to outcomes | `evaluation_inputs` view reads only `captain_decisions`, `decision_reasons`, `match_snapshots` and `matches`. An integration test asserts this through `information_schema.view_table_usage`. |
| Actual decision revealed only after evaluation | `revealActualDecision()` checks for a stored evaluation before it queries `actual_decisions` at all. Its only caller, the Captain vs You service (`GET /api/captain-mode/decisions/:id/comparison`), first checks ownership and the lock, and returns only the captain's bowler, never `actual_outcome`. The Cricket IQ comparison history (`GET /api/cricket-iq/comparisons`, `revealComparisonHistory()`) applies the same rule in SQL: it joins `ai_evaluations`, so only the participant's own evaluated decisions are included, and selects only the bowler id and name |
| Cricket IQ is read-only and outcome-blind | Its repository (`cricket-iq.repository.ts`) only runs `SELECT`s over `captain_decisions`, `ai_evaluations`, `match_snapshots` and `matches`; the pure scoring function takes only `(n, mean, standardDeviation)` of current-rubric `total_score`s. Integration tests checksum all tables before and after |
| Matches referenced by snapshots cannot be deleted. Deleting a user decision cascades to its reason and evaluation, so user data can be erased. | `ON DELETE RESTRICT` / `ON DELETE CASCADE` |

### Backend database layer

```
backend/
├── migrations/                      NNNN_name.up.sql + NNNN_name.down.sql
├── scripts/
│   ├── setup-local-db.ps1           creates role + databases (guided, idempotent)
│   └── create-role-and-databases.sql
└── src/db/
    ├── pool.ts                      pool factory, app pool, type parsers, checkDatabase()
    ├── errors.ts                    actionable error messages, credential redaction
    ├── transaction.ts               withTransaction(): BEGIN/COMMIT/ROLLBACK + client release
    ├── migrator.ts                  migration runner (advisory lock, checksums, rollback)
    ├── cli.ts                       db:migrate | db:rollback | db:status | db:check
    ├── diagnostics.ts               shared by /ready, /db and startup logs
    └── repositories/                parameterized queries, one file per aggregate
```

- **Queries** are always parameterized (`$1`, `$2`, …). Repository functions take a `Queryable`
  (the pool or a transaction client), so they compose inside `withTransaction`.
- **Type mapping:** `NUMERIC` and `BIGINT` are returned as JS numbers. `DATE` is returned as a
  `'YYYY-MM-DD'` string, which avoids timezone shifts. SQL aliases convert `snake_case` columns
  to `camelCase` fields.
- **Pool:** at most `DATABASE_POOL_MAX` connections (default 10), a 5 s connection timeout and a
  15 s statement timeout. Errors on idle clients are logged and never crash the process. The
  pool is closed on `SIGINT`/`SIGTERM`.
- **Startup:** the server logs connectivity and migration state but does not exit when the
  database is down. Liveness keeps working, and readiness reports the problem.

### Migrations

- Each migration runs in a transaction and is recorded in `schema_migrations` (version, name,
  SHA-256 checksum, duration). Re-running is a no-op.
- A PostgreSQL advisory lock serializes concurrent runners, such as two deploys at once.
- Checksums are normalised for CRLF/LF. Editing an applied migration (or deleting its file) is
  detected and the runner refuses to continue. **Never edit an applied migration; add a new one.**
- `.down.sql` files allow rollback (`npm run db:rollback -- --steps N`).
- On Render, run `npm run db:migrate:prod` as the pre-deploy command.
