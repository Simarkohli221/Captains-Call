# Conventions

## Naming

| Thing                              | Convention              | Example                                  |
| ---------------------------------- | ----------------------- | ---------------------------------------- |
| Files & folders (TS/TSX)           | `kebab-case`            | `system-status-panel.tsx`, `api-client.ts` |
| Backend route modules              | `<resource>.routes.ts`  | `health.routes.ts`                       |
| React components (exports)         | `PascalCase`            | `SystemStatusPanel`                      |
| Hooks                              | `use-<name>.ts` / `useName` | `use-system-status.ts` / `useSystemStatus` |
| Functions & variables              | `camelCase`             | `checkDatabase`                          |
| Types & interfaces                 | `PascalCase`            | `ReadinessResponse`                      |
| Module-level constants             | `SCREAMING_SNAKE_CASE`  | `SERVICE_NAME`                           |
| Environment variables              | `SCREAMING_SNAKE_CASE`  | `DATABASE_URL`; public frontend vars use `VITE_` |
| API paths                          | `/api/<plural-noun>` kebab-case | `/api/matches/:matchId/decision-points` |
| JSON fields                        | `camelCase`             | `uptimeSeconds`                          |
| PostgreSQL tables & columns        | `snake_case`, plural tables | `player_match_stats.economy_rate`     |
| Python modules & functions         | `snake_case`            | `captains_call_pipeline/config.py`       |

## Folder structure

### Frontend (`frontend/src`)

```
components/   shared, presentational UI primitives (no data fetching)
features/     one folder per product feature, owning its components, hooks and types
              e.g. features/match-centre/, features/captain-mode/
lib/          framework-agnostic utilities (API client, formatters)
styles/       global CSS and Tailwind design tokens (@theme)
```

Features may import from `components/` and `lib/`, never from another feature's internals.

### Backend (`backend/src`)

```
config/       environment validation and constants
db/           PostgreSQL pool, transactions, migration runner/CLI, diagnostics
db/repositories/  parameterized SQL per aggregate: <aggregate>.repository.ts
middleware/   cross-cutting Express middleware (errors, auth, rate limits)
routes/       HTTP layer only: parse/validate input, call a service, shape the response
services/     business logic (added with the first feature), independent of Express
app.ts        builds the Express app (used by tests)
server.ts     binds the port and handles graceful shutdown
```

### Database

- Migrations live in `backend/migrations` as `NNNN_snake_name.up.sql` and `.down.sql`. Never edit
  a migration once it has been applied anywhere. Add a new one instead (the runner detects edits).
- Every SQL value is a bind parameter (`$1`). Never build SQL from input with string interpolation.
- Repository functions take a `Queryable` first argument and return camelCase objects (alias
  columns with `AS "camelCase"`). Use `withTransaction` whenever several rows must be saved together.
- Constraint names follow PostgreSQL defaults (`<table>_<column>_key`, `<table>_<column>_fkey`)
  or `<table>_<rule>_check` when named explicitly.

## API responses

- Health endpoints: the status object itself (no wrapper).
- Data endpoints: `{ "data": … }` for one resource and
  `{ "data": [...], "pagination": { "page", "pageSize", "total", "totalPages" } }` for lists.
  Query parameters are validated strictly with zod (unknown parameters → `400`), sort
  columns come from a whitelist, ids are UUIDs, and ratios that are undefined are `null`.
- Error: always `{ "error": { "code": "SCREAMING_SNAKE", "message": "Human readable" } }` with
  an appropriate HTTP status. Internal error details are hidden in production.

## Styling

- Use the design tokens in `frontend/src/styles/index.css` (`bg-surface-900`, `text-ink-secondary`,
  `text-pitch-400`, `border-line`), not raw hex values or Tailwind's default palette.
- `pitch` green is the single brand accent. `leather` (red) and `trophy` (gold) are semantic.
- Numbers that line up (scores, overs, economy) use the `tabular` class.
- Build mobile-first; verify at 375px and desktop widths.

## Quality gates

Run before every commit: `npm run typecheck && npm run lint && npm test && npm run build`.
