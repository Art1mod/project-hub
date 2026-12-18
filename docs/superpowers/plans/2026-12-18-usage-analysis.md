# Usage analysis command: plan

Spec: `docs/superpowers/specs/2026-12-08-usage-analysis-design.md`. Executed inline, test first, one commit per task. Run tests from `backend/project-hub`: `npx jest sim/<folder>`.

## Global constraints

- Reads run folders only (`readTrace`); never opens a database and never writes outside the output folder.
- A predictor sees only the fields in `PredictorEvent`; labels (day type, variant) group results and are never predictor input.
- Learn on the train seeds, choose settings on the validate seeds, report on the test seeds; a seed in two sets is an error.
- Output: `report.md` and `transitions.csv`; no free text, ids or hashes in them.

## Tasks

| # | Deliverable | Files | Tests prove |
|---|---|---|---|
| 1 | Predictor input and run loading | `sim/predict/types.ts`, `sim/analysis/dataset.ts` | `toPredictorEvent` copies exactly the allowed fields even from a row with labels; `loadRun` finds sessions, visits, day types and variants |
| 2 | Predictors | `sim/predict/last-pages.ts` | order 2 separates what order 1 cannot; roles separate; probabilities sorted and at most 1; hover boost raises the hovered page; no future events used |
| 3 | Next-page scoring and threshold curve | `sim/analysis/next-page.ts` | top-1/top-3 and the curve match a hand count; the first page of a tab is not scored; the threshold rule |
| 4 | Where the app waits, causes of misses, time to the next page | `sim/analysis/pages.ts` | counts match a hand-built trace; entry, hovered and unwarned misses add up |
| 5 | Hover quality | `sim/analysis/hover.ts` | each hover judged at its moment; buckets by prior; warning time; in-time shares |
| 6 | Which project or task | `sim/analysis/entity.ts` | hovered, tab-last, user-last across tabs, two most opened, never across organizations |
| 7 | Report, command and CLI | `sim/analysis/transitions.ts`, `sim/analysis/report.ts`, `sim/analyze-command.ts`, `sim/cli.ts`, `sim/README.md` | seed sets validated; report has every section; same folders give the same report; held-out variant check |

## Rulings

- `Candidate` carries routes only; the project or task guess is a separate step (Task 6), because it needs history across tabs.
- The threshold is the lowest one whose prefetches are used at least 60% of the time on the validate seeds (builder's call).
- The hover window is 5 seconds (builder's call).
