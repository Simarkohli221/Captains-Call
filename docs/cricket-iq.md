# Cricket IQ

Cricket IQ is a single 0–100 measure of how well a participant reasons through Captain Mode
bowling decisions. It is built only from the AI Reasoning Coach's stored evaluations of that
participant's own locked decisions. It never calls Gemini, and it never changes an evaluation,
decision, snapshot or actual captain decision.

- Page: `/cricket-iq` (`frontend/src/features/cricket-iq/`)
- API: `/api/cricket-iq/*` (`backend/src/routes/cricket-iq.routes.ts`)
- Scoring (pure): `backend/src/services/cricket-iq/scoring.ts`
- Queries (read-only): `backend/src/db/repositories/cricket-iq.repository.ts`

## It is recalculated, not accumulated

Cricket IQ is **not a points total**. Each time a decision is evaluated, the IQ is recalculated
from all of the participant's current-rubric evaluations, so it can go **up or down**. A weaker new
evaluation lowers it. The progression chart shows the IQ as it was after each evaluation.

## What counts

| Count | Meaning | Affects the IQ? |
| --- | --- | --- |
| Attempted | Locked bowler-selection decisions | No |
| Evaluated | Decisions with an evaluation under the **current rubric** (`bowler-selection-v1`) | **Yes, only these** |
| Awaiting evaluation | Locked decisions with no evaluation yet | Never |
| Older-rubric evaluations | Evaluations under any other rubric version | Never (listed, labelled "Older rubric · not in IQ") |

Rubric versions are never mixed: a score from a different rubric is not measured the same way.

## Formula

Let `n` be the number of current-rubric evaluations, `mean` the average of their `total_score`
(0–100), and `SD` their sample standard deviation (0 when `n = 1`).

```
adjusted = (n × mean + 2 × 50) / (n + 2)        sample-size adjustment (prior weight 2, neutral prior 50)
penalty  = min(10, 0.25 × SD)                   consistency penalty
IQ       = round(clamp(adjusted − penalty, 0, 100))   shown only when n ≥ 3
```

- **Prior.** Blending with two imaginary decisions scoring 50 means one excellent answer is not a
  high IQ. The neutral part fades as `n` grows.
- **Consistency penalty.** Erratic reasoning costs up to 10 points.
- **Rounding.** Half rounds up (69.5 → 70).
- **Inputs.** Only `n`, `mean` and `SD` of the scores. Reasoning text or length, match outcomes,
  deliveries and whether the participant matched the real captain are never read. A unit test
  checks the scoring source for this.

### Confidence

| Evaluated decisions | Status |
| --- | --- |
| 0 | `no_evaluations` |
| 1–2 | `insufficient` (no IQ shown) |
| 3–4 | `provisional` |
| 5–7 | `medium` |
| 8+ | `high` |

Confidence describes how many decisions the number rests on, not how good it is.

### Theoretical maximum: 91

Each challenge can be decided once, so with the current **9 challenges** the best possible
result is nine scores of 100: `(9 × 100 + 2 × 50) / 11 = 90.9 → 91`. The API computes this
from the number of challenges available (`methodology.theoreticalMaximum`), so it rises as
challenges are added. The page also shows the ceiling for the participant's current `n`
(for example, 80 with three decisions).

## Worked examples (all in `backend/test/cricket-iq.test.ts`)

| Scores | mean | SD | adjusted | penalty | IQ | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 98 | 98 | 0 | 66 | 0 | — | insufficient |
| 80, 85, 90 | 85 | 5 | 71 | 1.25 | **70** | provisional |
| 100, 20, 100 | 73.33 | 46.19 | 64 | 10 (cap) | **54** | provisional |
| 73, 74, 73 | 73.33 | 0.58 | 64 | 0.14 | **64** | provisional |
| 0, 0, 0, 0, 0 | 0 | 0 | 14.29 | 0 | **14** | medium |
| 90 × 9 | 90 | 0 | 82.73 | 0 | **83** | high |
| 100 × 9 | 100 | 0 | 90.91 | 0 | **91** | high |
| 90, 90, 90 then 40 | | | | | 74 then **62** | recalculated downwards |

The second and third examples have the same average; the consistent one scores ten points higher.

## Strongest and weakest areas

From 3 evaluations, the four dimension averages (each out of 25) are compared. If the gap
between the highest and lowest is under 1.5 points the profile is "balanced". Otherwise the
highest and lowest are named (ties are all named).

## Captain comparisons

The page can list the participant's choice next to the real captain's for each evaluated
decision. It sits behind a "Show captain comparisons" button. It follows the same
evaluate-before-reveal rule as Captain vs You, shows bowler names only (never outcomes), stamps
`actual_decisions.revealed_at` on first reveal, and has **no effect on the IQ**.

## API

All endpoints require `X-Participant-Id`, return only that participant's data, and send
`Cache-Control: private, no-store`. A missing or invalid header is `400`.

| Endpoint | Returns |
| --- | --- |
| `GET /api/cricket-iq/summary` | counts, IQ result and components, average score, dimensions, areas, progression, methodology |
| `GET /api/cricket-iq/decisions?page=&pageSize=` | paginated decision history (pageSize ≤ 50) |
| `GET /api/cricket-iq/comparisons` | captain comparison history (evaluated decisions only) |

## Migration `0007_cricket_iq_index`

The only schema change is a partial index:

```sql
CREATE INDEX captain_decisions_participant_locked_idx
  ON captain_decisions (participant_id, locked_at)
  WHERE participant_id IS NOT NULL;
```

It serves the per-participant queries. There are no new tables or columns, and no constraint or
trigger is changed. The down migration drops the index.

## Limitations

- The participant id is an anonymous browser identifier, not authentication. Anyone who has it
  can read that participant's IQ.
- The IQ inherits the limitations of the AI evaluation it averages: the coach can misjudge
  reasoning, and the IQ will reflect that.
- With only 9 challenges, the maximum is 91 and "high confidence" rests on 8–9 decisions.
- Scores from older rubric versions are excluded rather than converted.
- Viewing captain comparisons records the first reveal time (`revealed_at`), as Captain vs You does.
