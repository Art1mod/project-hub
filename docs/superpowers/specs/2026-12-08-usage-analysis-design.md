# Usage analysis for the prefetcher: design

Status: approved by the owner on 2026-12-18 ("now build the analysis command"), with the three additions marked **(added 2026-12-18)** below. It brings forward part of the replay and evaluation step in `2026-12-01-usage-simulation-design.md` (section 11).

## 1. Intent

Before building a prefetcher, answer from the simulated runs what to prefetch, when, for which project or task, and how reliably. One repeatable command, whose predictor code the later replay reuses.

## 2. Goals, non-goals, anti-goals

**Goals:** a report that supports each of those choices with numbers; the learned page-to-page table as data.

**Not now** (later plan tasks): cache replay and the `staleTime` sweep, request and byte cost and the NFR-03 verdict, the pattern predictor, comparison with real sessions, any change to the app.

**It fails if:** a predictor sees labels, config or later events; a guess crosses organizations; settings are tuned on the seeds that are reported; a number is presented as real user behavior.

## 3. Approaches

| Approach | Trade-off |
|---|---|
| Metabase questions | Easy to browse; cannot train on some runs and test on others |
| **`analyze` command in `sim/` (picked)** | Repeatable and tested; the prefetcher can reuse it |
| Python notebook | Better charts; a second toolchain and a second copy of the predictor logic |

## 4. Data

- **Input:** run folders (`events.jsonl`). No database needed. `labels.jsonl` only groups results; no predictor reads it.
- **Weeks** hold Monday to Friday only: weekends are switched off in `sim/scenarios/week.json` (owner's decision, 2026-12-08).
- **Split:** week seeds 1-5 to learn, 6-7 to choose settings, 8-10 to report. The 20 day runs are an extra test, grouped by day type.
- **Unit:** the next page change in the same tab (`sessionId`).
- **Predictors** get only fields a `NavEvent` carries. A project or task can only be guessed from the same tab and the same `tenantHash`. Hashed ids differ between runs, so what is learned across runs is about pages, not about particular projects.

## 5. What the report answers

| Question | Measured | Decides |
|---|---|---|
| Which pages are worth it? | Per page: loads, share of misses, total waiting time. **(added)** Misses split by cause: first page of a tab (prefetching cannot help), page change with a hover first, page change without one | What to prefetch first, and what only a saved cache can fix |
| What comes next? | Top-1 and top-3 accuracy: most common page; last page; last two pages; with role. A hover is judged in its own row, never as a hint to the page guess | Which predictor |
| How sure before fetching? | At probability thresholds 0.1-0.9: share of page changes covered, share of prefetches used | How eager to be |
| Is hover a good trigger? | **(added)** Each hover judged at the moment it happens: share used, by what was hovered and by how likely the last two pages said that page was; share of page changes hovered first; warning time and share that arrives in time | Whether to prefetch on hover, and which hovers to skip |
| Which project or task? | Share of opens that were hovered just before, the last one opened in this tab, **(added)** the person's last one in that organization across tabs (kept in the browser), or one of their two most opened | How to pick the data |
| How long until the next page? | Time between page changes, per page | Whether prefetched data would still be there |
| Does it hold? | By role and day type; lowest and highest over test seeds; learned without the `-3` scenario variants and tested with them | Whether to trust it |

"Arrives in time" is shown for the simulator's load times (median and 90th percentile) and for 500 ms and 1 s.

## 6. Output

```
npm run sim -- analyze --runs week-2026-12-07-mixed --train 1-5 --validate 6-7 --test 8-10
```

Writes `sim/runs/analysis-<runs>/report.md` and `transitions.csv` (role, page, next page, count, share). The folder is git-ignored like other run output (builder's call); copy what the thesis needs into `docs/`.

## 7. Reuse

`readTrace` for input. `toPredictorEvent`, `Predictor`, `mostCommon` and `lastPages` go in `sim/predict/` under the names in plan Task 16, so Tasks 17-19 use them unchanged. This also covers the transition and timing parts of Task 12.

## 8. Checks

- Predictor input has exactly the allowed fields, even when a row carries labels.
- No guess uses a project or task from another organization.
- The same run folders give the same report.
- Counts on a small hand-made trace match the counts done by hand.

## 9. Limits to state in the report

- The behavior comes from rules we wrote, and a predictor can learn them. One example to explain before reporting: profile, members, settings and invitations each lead to projects 63% of the time.
- Load times and hover timing come from two real sessions on a local machine (`sim/calibration.ts`). Treat "arrives in time" at those speeds as optimistic.
- Cache states are what the app records (`hit`, `stale`, `miss`), not the model's fresh and stale hits.
- Three test seeds give a range, not a confidence interval.

## 10. Left to the builder

File layout inside `sim/`, table formatting, and which hover time windows to try on the settings seeds.
