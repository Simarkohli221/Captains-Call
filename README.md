# Captain's Call

> **Don't just watch the game. Think like the captain.**

Captain's Call is an AI-powered cricket decision intelligence platform. Fans face real match
situations, make tactical decisions, explain their reasoning, and receive feedback that judges
**decision quality, not the eventual outcome**, using only the information available at the
moment of the decision.

**Current phase:** Phase 2 — PostgreSQL integration and database schema (Phase 1: project
foundation). See [`docs/architecture.md`](docs/architecture.md) (including the
[database architecture and ER diagram](docs/architecture.md#database-architecture)) and
[`docs/conventions.md`](docs/conventions.md).

## Stack

| Layer           | Technology                                              |
| --------------- | ------------------------------------------------------- |
| Frontend        | React 19, Vite 8, TypeScript 7, Tailwind CSS v4         |
| Backend         | Node.js 22, Express 5, TypeScript 7, zod, node-postgres |
| Database        | PostgreSQL                                              |
| Data processing | Python 3.11+ (Cricsheet JSON)                           |
| AI              | Gemini API (server-side only, upcoming phase)           |
| Hosting         | Vercel (frontend), Render (backend)                     |

## Repository layout

```
captains-call/
├── frontend/        React SPA         → http://localhost:5173
├── backend/         Express REST API  → http://localhost:4000
├── data-pipeline/   Python Cricsheet processing (offline jobs)
├── docs/            Architecture & conventions
└── package.json     npm workspaces root (frontend + backend)
```

## Prerequisites

- **Node.js ≥ 22.12** (see `.nvmrc`) and npm ≥ 10
- **Python ≥ 3.11** (for `data-pipeline/`)
- **PostgreSQL 13+** (developed against 18). The API still starts without it, but readiness
  and all data features require it.

## Setup

```bash
# 1. Install all JavaScript dependencies (frontend + backend) from the repo root
npm install

# 2. Create local environment files from the examples
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local      # optional; defaults work locally
cp data-pipeline/.env.example data-pipeline/.env  # optional: the pipeline falls back to backend/.env
```

On Windows PowerShell, use `Copy-Item` instead of `cp`.

## Database setup

The application connects as a dedicated, least-privilege role (`captains_call`), never as
`postgres`. Two databases are used:

- `captains_call` for the application
- `captains_call_test` for integration tests, which drop and rebuild its schema

### 1. Create the role and databases (one time)

Run from the repo root in PowerShell. You will be asked for a **new** password for the
`captains_call` role, then psql asks for your **existing** `postgres` superuser password:

```powershell
powershell -ExecutionPolicy Bypass -File .\backend\scripts\setup-local-db.ps1
```

The script:

- shows what already exists before changing anything;
- creates the role and databases only if they are missing, and never drops or alters an
  existing database (re-running resets the role's password);
- writes `DATABASE_URL` and `TEST_DATABASE_URL` into `backend/.env` with the password
  URL-encoded. It creates the file from `.env.example` if needed, keeps your other settings,
  and backs up any existing `.env` first;
- never prints the password or puts it on a command line. `backend/.env` is git-ignored.

Options: `-Port`, `-SuperUser`, `-PsqlPath`, `-AppRole`, `-AppDatabase`, `-TestDatabase`, and
`-PrintOnly` (prints the lines instead of writing `.env`).

The integration tests refuse to reset `captains_call_test` if it contains tables this project
did not create.

<details>
<summary>Manual alternative (psql)</summary>

```powershell
$env:CC_APP_PASSWORD = Read-Host 'New captains_call password'
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -h localhost `
  -v app_role=captains_call -v app_db=captains_call -v test_db=captains_call_test `
  -f backend\scripts\create-role-and-databases.sql
Remove-Item Env:CC_APP_PASSWORD
```
</details>

### 2. Check `backend/.env`

The setup script writes these lines for you. To set them by hand:

```dotenv
DATABASE_URL=postgres://captains_call:<url-encoded-password>@localhost:5432/captains_call
TEST_DATABASE_URL=postgres://captains_call:<url-encoded-password>@localhost:5432/captains_call_test
```

URL-encode special characters in the password (`@` → `%40`, `#` → `%23`, `/` → `%2F`, `:` → `%3A`).
Hosted databases that require TLS also need `DATABASE_SSL=true`.

### 3. Run migrations

```bash
npm run db:migrate -w backend     # apply pending migrations (safe to re-run)
npm run db:status -w backend      # list applied / pending migrations
npm run db:rollback -w backend    # roll back the latest migration (-- --steps N for more)
```

### 4. Verify connectivity

```bash
npm run db:check -w backend       # server version, database, user, schema state (exit 0 = OK)
npm run dev:backend               # logs "[db] connected …" and "[db] schema up to date …"
curl http://localhost:4000/api/health/ready
curl http://localhost:4000/api/health/db
npm test                          # includes PostgreSQL integration tests when TEST_DATABASE_URL is set
```

`/api/health/ready` returns `200` with `"database": {"status": "up"}` and
`"migrations": {"status": "up_to_date"}`.

**Troubleshooting:** the backend translates connection errors into actionable messages, for
example *"PostgreSQL rejected the password…"* or *"The database named in DATABASE_URL does not
exist…"*. If you no longer know the `postgres` superuser password, reset it with your
PostgreSQL installation's documented procedure. The app does not need the superuser at runtime.

## Running

```bash
# Both apps together (backend + frontend, prefixed logs)
npm run dev

# Or individually, in separate terminals
npm run dev:backend    # http://localhost:4000
npm run dev:frontend   # http://localhost:5173

# Data pipeline environment check
cd data-pipeline && python -m captains_call_pipeline check
```

## Historical data (Cricsheet T20)

The Python pipeline downloads Cricsheet T20 ball-by-ball data, imports it into the database in
`backend/.env` and computes player statistics. Setup, commands and tests:
[data-pipeline/README.md](data-pipeline/README.md). Scoring rules, formulas and **coverage
limitations** (Cricsheet does not contain every T20 match ever played):
[docs/data-pipeline.md](docs/data-pipeline.md).

```powershell
cd data-pipeline
.\.venv\Scripts\python.exe -m captains_call_pipeline download --format t20
.\.venv\Scripts\python.exe -m captains_call_pipeline import   --format t20
.\.venv\Scripts\python.exe -m captains_call_pipeline stats    --format t20
.\.venv\Scripts\python.exe -m captains_call_pipeline validate --format t20
```

## Data APIs (read-only)

| Endpoint | Query parameters |
| -------- | ---------------- |
| `GET /api/players` | `search` (≥ 2 chars), `country`, `format` (`t20`), `sort` (`name`, `matches`, `runs`, `wickets`, `lastMatchDate`), `order`, `page`, `pageSize` (≤ 100) |
| `GET /api/players/:id` | `format` |
| `GET /api/players/:id/statistics` | `format`. Returns batting, bowling, death overs (16–20) and recent form |
| `GET /api/players/:id/matchups` | `role` (`batter` / `bowler`), `opponentId`, `minBalls`, `sort` (`balls`, `runs`, `dismissals`, `strikeRate`, `economy`), `order`, `page`, `pageSize` |
| `GET /api/matches` | `search` (2–100 chars; teams, competition, venue, city), `format`, `team`, `competition`, `season`, `gender`, `teamType`, `dataset`, `playerId`, `from`, `to` (YYYY-MM-DD), `sort` (`date`, `competition`), `order`, `page`, `pageSize` |
| `GET /api/matches/filters` | none. Formats, competitions with match counts, teams and the date range, for filter controls |
| `GET /api/matches/:id` | none. Match info, squads, innings summaries with phase splits, batting and bowling scorecards. Results, toss and fielders are not stored |
| `GET /api/overview` | none. Dataset counts (matches, players, deliveries, matchups), date span and per-dataset breakdown. Cached for 60 s |

### Captain Mode APIs

| Endpoint | Notes |
| -------- | ----- |
| `GET /api/captain-mode/challenges` | `page`, `pageSize` (≤ 50). Optional `X-Participant-Id` header (UUID) adds `submitted` per challenge |
| `GET /api/captain-mode/challenges/:id` | Situation, batters at the crease, eligible bowlers and unavailable bowlers, with statistics from before the match. Never includes the real bowler |
| `POST /api/captain-mode/challenges/:id/decisions` | Requires `X-Participant-Id`. Body `{ bowlerId, reasoning }` (reasoning 1–4000 chars, trimmed). Returns `201` and a locked decision. `400 INVALID_CANDIDATE`, `404 CHALLENGE_NOT_FOUND`, `409 DECISION_ALREADY_SUBMITTED` |
| `GET /api/captain-mode/decisions/:id` | Requires `X-Participant-Id`. Returns only that participant's own decision (otherwise `404`) |
| `POST /api/captain-mode/decisions/:id/evaluate` | Requires `X-Participant-Id`, no body. AI Reasoning Coach: evaluates the participant's own **locked** decision once with Gemini. `201` = evaluated now, `200` = already evaluated (no model call). Errors: `404 DECISION_NOT_FOUND`, `409 EVALUATION_IN_PROGRESS`, `429 RATE_LIMITED` / `AI_RATE_LIMITED` / `AI_QUOTA_EXHAUSTED` (with `Retry-After`), `502 AI_INVALID_RESPONSE`, `503 AI_NOT_CONFIGURED` / `AI_UNAVAILABLE` / `AI_CONFIGURATION_ERROR`, `504 AI_TIMEOUT`. A failure stores nothing; the decision stays locked and can be retried |
| `GET /api/captain-mode/decisions/:id/evaluation` | Requires `X-Participant-Id`. The stored evaluation: four scores (0–25), total (0–100), quality label, summary, strengths, improvements, missed factors, evidence, rubric version and model. `404 EVALUATION_NOT_FOUND` if not evaluated yet |
| `GET /api/captain-mode/decisions/:id/comparison` | Requires `X-Participant-Id`. **Captain vs You:** the real captain's bowler next to the participant's own decision, with pre-match statistics and ranks for both, facts, labelled interpretations and the reasoning score. Only for the participant's own **locked and evaluated** decision: `404 DECISION_NOT_FOUND` (not yours / unknown), `409 DECISION_NOT_LOCKED`, `409 EVALUATION_REQUIRED`, `404 ACTUAL_DECISION_NOT_AVAILABLE`. Never returns what happened in the over. `Cache-Control: private, no-store` |
| `GET /api/cricket-iq/summary` | Requires `X-Participant-Id`. **Cricket IQ** for that participant only: counts (attempted, evaluated, awaiting evaluation, older-rubric evaluations, available challenges), the IQ with status and confidence (`no_evaluations`, `insufficient`, `provisional`, `medium`, `high`) and its components, average reasoning score, dimension averages, strongest/weakest areas, progression and the full methodology (constants, confidence bands, theoretical maximum). Read-only; never calls Gemini. `Cache-Control: private, no-store` |
| `GET /api/cricket-iq/decisions?page=&pageSize=` | Requires `X-Participant-Id`. The participant's locked decisions, newest first (pageSize default 10, max 50), each with its evaluation summary or `awaiting_evaluation`, and whether it counts towards the IQ. Read-only. Unknown query parameters → `400` |
| `GET /api/cricket-iq/comparisons` | Requires `X-Participant-Id`. Captain vs You history: the participant's choice next to the real captain's for each of their **evaluated** decisions (evaluate-before-reveal, as above). Only bowler names, never outcomes; stamps `revealed_at` on first reveal. No effect on the IQ |

Challenges are generated from Cricsheet data with `npm run captain-mode -w backend -- check` (dry run)
and `-- generate` (idempotent). See [docs/captain-mode.md](docs/captain-mode.md) for the hindsight
cut-off rules, eligibility rules, scenario list and the AI Reasoning Coach (rubric, safeguards,
retries, limits). Cricket IQ (formula, worked examples, limitations, migration `0007`, an index
only) is documented in [docs/cricket-iq.md](docs/cricket-iq.md).

### AI Reasoning Coach (Gemini) setup

1. Create an API key in Google AI Studio (https://aistudio.google.com/apikey).
2. Put it in `backend/.env` as `GEMINI_API_KEY=…` (never in a `VITE_*` variable or in git).
   Optionally set `GEMINI_MODEL` (default `gemini-3.5-flash-lite`, verified with structured output;
   `gemini-3.8-flash` returned `503` "high demand" during verification).
3. Check it: `npm run ai-coach -w backend -- check`. This makes one metadata request (no content generation).
4. Restart the backend. Without a key, evaluation requests answer `503 AI_NOT_CONFIGURED` and
   nothing is stored.

Free-tier Gemini quotas are limited (per minute and per day, per project) and differ by model.
The backend makes one model call per decision (plus at most one retry for transient errors),
never retries rate-limit or quota errors automatically, and caps calls at 5 per participant per
15 minutes and 10 per minute for the whole server.

Lists return `{ data, pagination: { page, pageSize, total, totalPages } }`. Errors use the
standard envelope: `400 VALIDATION_ERROR`, `404 PLAYER_NOT_FOUND` / `STATISTICS_NOT_FOUND`,
`503 DATABASE_UNAVAILABLE`. Ratios that are undefined (e.g. the average of a batter never
dismissed) are `null`, never `0`.

Open http://localhost:5173. The **System status** panel shows live frontend, backend and
database health.

## Scripts (run from the repo root)

| Command             | What it does                                        |
| ------------------- | --------------------------------------------------- |
| `npm run dev`       | Run backend (tsx watch) and frontend (Vite) together |
| `npm run build`     | Compile backend to `backend/dist`, build frontend to `frontend/dist` |
| `npm run typecheck` | Type-check both apps                                |
| `npm run lint`      | Lint both apps with oxlint                          |
| `npm test`          | Backend tests (node:test): unit, plus PostgreSQL integration when `TEST_DATABASE_URL` is set |
| `npm start -w backend` | Run the compiled backend (production mode)       |
| `npm run preview -w frontend` | Serve the built frontend on :4173         |
| `npm run db:migrate -w backend` | Apply pending migrations                 |
| `npm run db:rollback -w backend` | Roll back the latest migration (`-- --steps N`) |
| `npm run db:status -w backend` | Show applied and pending migrations       |
| `npm run db:check -w backend` | Verify connectivity and schema state       |
| `npm run db:migrate:prod -w backend` | Apply migrations to the hosted database in `backend/.env.production` (refuses local/test DBs) |
| `npm run db:status:prod -w backend` / `db:check:prod` | Migration status / connectivity of the production database |
| `npm run captain-mode:prod -w backend -- generate` (or `check`) | Captain Mode challenges against the production database |
| `npm run captain-mode -w backend -- check` | Validate the Captain Mode catalogue against the database (writes nothing) |
| `npm run captain-mode -w backend -- generate` | Create the Captain Mode challenge snapshots (idempotent) |
| `npm run ai-coach -w backend -- check` | Show the AI coach configuration and verify the Gemini key and model (metadata request only) |
| `npm run ai-coach -w backend -- context <decisionId>` | Print the exact evaluation context the model would receive for a locked decision (audit; no model call) |

## Health checks

| URL                                       | Meaning                                         |
| ----------------------------------------- | ----------------------------------------------- |
| `http://localhost:4000/api/health`        | Backend liveness (no dependency calls)          |
| `http://localhost:4000/api/health/ready`  | Readiness: PostgreSQL up and migrations applied (`503` otherwise) |
| `http://localhost:4000/api/health/db`     | Database diagnostic: latency, server version, migration state |
| `http://localhost:5173/health.json`       | Frontend liveness (static file)                 |
| `http://localhost:5173/api/health`        | Backend via the Vite dev proxy                  |

## Environment variables

| File                     | Variable              | Notes                                              |
| ------------------------ | --------------------- | -------------------------------------------------- |
| `backend/.env`           | `PORT`                | Default `4000`                                     |
|                          | `CORS_ORIGINS`        | Comma-separated allowed origins                    |
|                          | `DATABASE_URL`        | **Secret.** `postgres://…` application database    |
|                          | `DATABASE_SSL`        | `true` for hosted Postgres requiring TLS           |
|                          | `DATABASE_POOL_MAX`   | Pool size, default `10`                            |
|                          | `TEST_DATABASE_URL`   | **Secret.** Test database; name must end in `_test` |
|                          | `GEMINI_API_KEY`      | **Secret.** Backend only. Enables the AI Reasoning Coach |
|                          | `GEMINI_MODEL`        | Gemini model id, default `gemini-3.5-flash-lite`   |
|                          | `GEMINI_TIMEOUT_MS`   | Per-request timeout, 5000–120000, default `45000`  |
|                          | `GEMINI_MAX_ATTEMPTS` | Attempts per evaluation for transient errors, 1–3, default `2` |
|                          | `CRICKETDATA_API_KEY` | **Secret.** Backend only                           |
| `frontend/.env.local`    | `VITE_API_BASE_URL`   | Public. Empty locally; backend URL when deployed   |
|                          | `DEV_API_PROXY_TARGET`| Dev-server proxy target (not bundled)              |

Backend variables are validated at startup; the server exits with a clear message if any are invalid.
**Never put secrets in `VITE_*` variables**, because they are embedded in public JavaScript.

## Deployment

See [docs/deployment.md](docs/deployment.md) for the Vercel and Render settings, environment variables,
the guarded production migration and Cricsheet import procedure, and the go-live order.
