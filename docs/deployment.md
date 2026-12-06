# Deployment runbook

Frontend on **Vercel**, backend API on **Render**, hosted **PostgreSQL** (Neon preferred),
AI through the **Google Gemini API**. Nothing here creates cloud resources by itself.

```
Browser ──► Vercel (static SPA, frontend/dist)
   │
   └──── fetch ──► Render web service (Express, backend/dist) ──► Neon PostgreSQL (direct, TLS)
                                                             └──► Gemini API
```

## 1. Vercel (frontend)

| Setting | Value |
| --- | --- |
| Root Directory | `frontend` |
| Framework preset | Vite (also set in `frontend/vercel.json`) |
| Install command | `cd .. && npm ci --include=dev` (from `vercel.json`; installs the npm workspace from the repo-root lockfile) |
| Build command | `npm run build` (`tsc -b && vite build`) |
| Output directory | `dist` |
| Node.js version | 22.x |
| "Include files outside the Root Directory" | Enabled (Vercel default; needed for the root lockfile) |
| Environment variable | `VITE_API_BASE_URL` = Render URL, origin only, e.g. `https://captains-call-api.onrender.com` (no `/api`, no trailing slash). Production and Preview. |

- Client-side routes are rewritten to `index.html`; `/assets/*` and `/health.json` are served as files.
- A Vercel build **fails on purpose** if `VITE_API_BASE_URL` is missing, not https, localhost, or has a path.
- `VITE_*` values are public. Never put a secret in Vercel env vars for this project.

## 2. Render (backend)

`render.yaml` at the repo root holds the same values as a Blueprint.

| Setting | Value |
| --- | --- |
| Service type | Web Service, Node |
| Root Directory | *(empty: repository root)* |
| Build command | `npm ci --include=dev && npm run build -w backend` |
| Start command | `node backend/dist/server.js` |
| Health check path | `/api/health` |
| Region | Same as the database (Singapore ↔ Neon AWS ap-southeast-1) |
| Build filters | `backend/**`, `package.json`, `package-lock.json`, `render.yaml` |

`--include=dev` is required: with `NODE_ENV=production` npm would otherwise skip TypeScript.
The server listens on Render's `PORT`. Startup fails with a clear message if `CORS_ORIGINS` is missing or malformed in production.

Health endpoints: `/api/health` (liveness), `/api/health/ready` (503 until the database is reachable
and fully migrated), `/api/health/db` (diagnostics, no credentials).

## 3. Environment variables

| Name | Where | Secret | Value |
| --- | --- | --- | --- |
| `VITE_API_BASE_URL` | Vercel | No (public) | Render service URL |
| `NODE_ENV` | Render | No | `production` |
| `NODE_VERSION` | Render | No | `22` |
| `CORS_ORIGINS` | Render | No | Vercel production URL, e.g. `https://captains-call.vercel.app`; comma-separate extra origins (custom domain) |
| `DATABASE_URL` | Render; local `backend/.env.production` | **Yes** | Neon **direct** connection string with `?sslmode=require` |
| `DATABASE_SSL` | Render; `.env.production` | No | `true` |
| `DATABASE_POOL_MAX` | Render; `.env.production` | No | `5` on Render, `2` locally |
| `GEMINI_API_KEY` | Render only | **Yes** | Key from Google AI Studio |
| `GEMINI_MODEL` | Render (optional) | No | Unset = `gemini-3.5-flash-lite` |
| `GEMINI_TIMEOUT_MS`, `GEMINI_MAX_ATTEMPTS` | Render (optional) | No | Unset = 45000 / 2 |
| `PORT` | Set by Render | No | Do not set |

Not needed in production: `TEST_DATABASE_URL`, `CRICKETDATA_API_KEY`, `DEV_API_PROXY_TARGET`.

**Use the direct (non-pooled) Neon URL.** The backend uses session advisory locks (migrations, AI
evaluation de-duplication) and sends `statement_timeout` at connect time; both need a real
session, not a transaction-mode PgBouncer pool. The direct host has no `-pooler` in its name.

## 4. Database: migrations

Migrations live in `backend/migrations` and run in version order, each in its own transaction, under an advisory lock.
Already-applied migrations are skipped, and edited applied files are refused.

1. `0001_core_functions`
2. `0002_historical_data`
3. `0003_decision_flow`
4. `0004_cricsheet_ingestion` (the pipeline requires this)
5. `0005_captain_mode_participants`
6. `0006_ai_evaluation_details`
7. `0007_cricket_iq_index`

Production commands run from your machine and read **only** `backend/.env.production` (git-ignored).
They refuse a local host, a `*_test` database, or a connection without TLS before connecting.
There is intentionally no production rollback script.

```powershell
Copy-Item backend\.env.production.example backend\.env.production   # then paste the Neon direct URL
npm run db:check:prod -w backend      # connects, lists 7 pending
npm run db:migrate:prod -w backend    # applies 0001..0007
npm run db:status:prod -w backend     # 7 applied, 0 pending
```

On a paid Render plan you may instead set the Pre-Deploy Command to `npm run db:migrate:deploy -w backend`.

## 5. Cricsheet historical data import

Import the **same files already downloaded locally** (`data-pipeline/data/raw/cricsheet`), so production
gets exactly the data the app was tested with. Do not run `download` for production.
Run from `data-pipeline/`; `--production` goes **before** the command:

```powershell
.\.venv\Scripts\python.exe -m captains_call_pipeline --production check
.\.venv\Scripts\python.exe -m captains_call_pipeline --production import --format t20
.\.venv\Scripts\python.exe -m captains_call_pipeline --production stats --format t20
.\.venv\Scripts\python.exe -m captains_call_pipeline --production validate --format t20
.\.venv\Scripts\python.exe -m captains_call_pipeline --production summary --format t20
.\.venv\Scripts\python.exe -m captains_call_pipeline summary --format t20   # local, to compare counts
```

The import is idempotent, so it can be re-run if interrupted. Then create the Captain Mode challenges from the
same catalogue:

```powershell
npm run captain-mode:prod -w backend -- check
npm run captain-mode:prod -w backend -- generate
npm run db:check:prod -w backend
```

The local database's size is about 543 MB, of which `deliveries` is about 438 MB. Pick a database plan with at least 1 GB of storage.

## 6. Go-live order

1. Create the database, run section 4 and section 5.
2. Create the Render service with the section 3 variables. For now, set `CORS_ORIGINS` to the expected Vercel URL.
3. Check `https://<render-url>/api/health/ready` returns 200.
4. Create the Vercel project with `VITE_API_BASE_URL` = the Render URL and deploy.
5. If the final Vercel URL differs, update `CORS_ORIGINS` on Render, which restarts the service.
6. Smoke test every page, a Captain Mode decision, one AI evaluation, Captain vs You and Cricket IQ.
