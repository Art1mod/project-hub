# Usage simulation for prefetch and cache evaluation: design

Date: 2026-12-01 · Status: approved · Requirements: `docs/requirements-and-scenarios.md` (FR, NFR, scenarios, day types, daily limits)

Items marked **(call)** were chosen while writing and should be checked. This document does not repeat values that the requirements already state.

## 1. Intent

The thesis studies behavior-driven prefetching and client-side caching in a multi-tenant SaaS app. It needs realistic multi-user usage over time, so that prefetch predictors and cache policies, including `staleTime`, can be compared on identical traffic. Real-user evaluation is out of scope: results describe simulated behavior.

## 2. Goals, non-goals, anti-goals

**Goals**
- Usage traces for one team (1 manager, 5 workers, 3 organizations) over 1, 7 and 28 days, identical for the same seed and config.
- Events in the same shape as real `NavEvent` rows, marked `origin = synthetic`.
- Replay of the same traces with prefetching off and on, at several `staleTime` values.
- Cache outcomes `fresh_hit`, `stale_hit`, `miss` and the outdated flag for every lookup.
- A comparison of simple and pattern-based predictors, and a hit-rate/waste curve.
- A report that compares the traces with the four guided real sessions.

**Non-goals**
- Claims about real users. New app features. Hover tracking on task rows.
- Holidays, detailed lunch modelling, mobile layouts, network speed variation, a patience model.
- Recognizing the named scenarios.

**Anti-goals (a failure even if it works)**
- A predictor that sees scenario or variant labels, config, or future events.
- Results that depend on sessions being simulated one after another.
- Writing to the real `taskforge` database, or committing real session data.
- Simulated rows that could pass as real.
- A prefetch that would request another organization's data.

## 3. Scope: this design and the next

| Step | What | Covered here |
|---|---|---|
| 1 | Simulate usage | Fully |
| 2 | Replay with predictors and `staleTime` values | Fully |
| 3 | Prefetcher in the app | Outline only (section 13) |
| 4 | Measured runs against the real app | Outline only (section 13) |

**(call)** Steps 3 and 4 get their own design after step 2, because which predictor to build depends on its results. Steps 1 and 2 give thesis results on their own.

## 4. Constraints found in the code

- The simulator is on `feat/sim-telemetry`, which predates the telemetry extension. One source file conflicts (`telemetry.service.ts`). A resolved merge with an updated row builder exists as commits `bbcfd2f`, `f8d8626`, `d42fa67`.
- `cli.ts` simulates sessions whole, in start order, against one mutable world. Overlapping sessions break cause and effect.
- `CacheModel` tracks one main query per page, has `staleTime` fixed at 0, keeps no fetch time and starts empty each session.
- `WorldState` never changes assignees and keeps no data versions.
- The sim database accepts one run at a time (`assertEmptyOrReset`).
- The app uses TanStack Query defaults: `staleTime` 0, `gcTime` 5 minutes, refetch on mount and when the tab becomes visible again. One query has `staleTime: Infinity` (current user), attachments refetch every 10 minutes while shown.
- The app records `hit` for cached data that no component is using and that was not invalidated, although it refetches it on mount.
- A telemetry session lasts as long as the browser tab (`sessionStorage`), not one visit.
- The active organization is not remembered: a fresh page load opens the user's first one. The dashboard's project choice is remembered per organization (`localStorage`).
- A worker can update any task, but can delete a file only if they uploaded it.
- The app has no task filter control, no keyboard shortcuts, no notifications and no "my tasks" view.

## 5. Approaches considered

| Decision | Options | Chosen |
|---|---|---|
| How actions are generated | Activity templates with noise; Markov chain per persona; AI planner | **Templates with noise.** Free, repeatable, traceable to requirements, reacts to current data. A Markov generator would be all invented numbers and would favor Markov predictors. AI plans cannot react to changes. |
| How a worker notices changes | By chance; goes looking; mix with deep links | **Mix**, shares in config |
| Prefetcher in the app | Simulated only; simulated then measured; simulated plus demo | **Simulated then measured** |
| Predictors | Last pages; learned unnamed patterns; recognize named scenarios | **Compare the first two** on results. The third relies on labels a real app lacks |

## 6. Reuse

| Existing part | Use |
|---|---|
| `rng.ts`, `time.ts`, `db.ts` guard | As is |
| `generate.ts` (flush timing, rows via `buildNavEventRow`), `world-db.ts`, manifest | Extend: `origin: 'synthetic'`, several runs side by side |
| `engine/session.ts` | Keep the emission rules; drive it step by step from the scheduler, and emit the new fields |
| `engine/hover.ts` | Extend: modal rows with `position`, `trigger` |
| `engine/world-state.ts` | Extend: assignee changes, data versions |
| `permissions.ts` | Extend: uploader rule, rename organization, remove member |
| `stats.ts`, `validate/*` | Extend (sections 11 and 12) |
| `CacheModel` | Keep the interface and key mapping; replace the inside |
| `population.ts`, `schedule.ts`, `calibration.ts` constants | Replace with config |
| `ai/` | Kept, not needed to run. `StubBatchClient`'s world building is the starting point for the seeded world |

## 7. Configuration

One small file per run kind, holding: seed, start date, horizon (1, 7 or 28 days), time zone, team (role and experience per person), organizations, experience parameters, day-type probabilities, activity and variant weights, daily limits and rare variations, irregularity rates, coupling shares, open-tab share, `staleTime`, `gcTime`. The file is copied into the run folder and its hash stored with the run.

The start date is explicit **(call)**; the current default of "yesterday" would make the same command give different data on different days.

### Starting values (assumptions)

| Experience | Sessions per day | Actions per session | Session length, relative | Dwell, relative | Wrong click or backtrack | Starts from a link | Hovers per navigation |
|---|---|---|---|---|---|---|---|
| Newbie | middle | 3 to 6 | 1.6 | 1.4 | 12% | 5% | about 3 |
| Good | middle | 3 to 6 | 1.0 | 1.0 | 6% | 15% | about 2 |
| Experienced | middle | 3 to 6 | 0.6 | 0.7 | 2% | 25% | about 1 |

- **Same work for everyone (changed 2026-12-18).** Sessions per day and actions per session are equal at every level; the level changes how long the work takes (session length), how much a person lingers (dwell) and how much they wander (wrong clicks, hovers). Before this, experienced people had more sessions and actions (high end, 4 to 8), which gave them more minutes than newbies. Quick checks are not stretched.
- Measured on 10 weeks, a worker's week is about 1.4 times the minutes and 1.45 times the events of a "good" worker for a newbie, and about 0.65 and 0.75 times for an experienced one. These are assumptions, not measurements.
- Dwell is relative to the current calibration and then scaled so the session fits its target length.
- Newbie breadth is wider (more pages visited, less sort); experienced use of sort and pagination is higher.
- Learning curve: after 40 sessions a newbie's values move to "good" over the next 40. Only longer sessions count, not quick checks. The first 3 sessions are flagged in the trace.
- Coupling: 30% of notices lead to a deep-link start, 50% to going looking, 20% are left to chance.
- Open tab: 50% of visits return to an open tab, for both quick checks and longer sessions **(call)**.
- Variants are equally likely.
- Month end: the last two working days of the calendar month. The manager gets one or two extra visits on those days, doing S-M1 and S-M2 **(call)**.

| Persona and day type | Probability | Favours |
|---|---|---|
| Worker, regular (Mon to Thu) | 70% | S-W1, S-W2, S-W3 |
| Worker, meeting (Mon to Thu) | 20% | short S-W2 around meetings |
| Worker, light | 10% (Fri 20%) | one short session |
| Worker, Friday | 80% on Fri | S-W1 (status updates) |
| Manager, Monday | 80% on Mon | S-M2, S-M3 |
| Manager, regular (Tue to Thu) | 70% | S-M1, S-M2 |
| Manager, meeting | 30% Tue to Thu, 20% Mon and Fri | S-M1 |
| Manager, Friday (review) | 80% on Fri | S-M1, S-M2 |

## 8. Generating usage (step 1)

**One clock.** A scheduler holds all six people and always advances whoever acts next. Each step reads the world and the person's cache at that moment and applies changes at that moment. Ties are broken by person id.

**Layers, in order:** day type → visits for the day (sessions and quick checks, within the daily limits and their rare variations) → activities and variants for each visit → steps → clicks, hovers, page loads and timing. Irregularity applies at the layer it belongs to (day, visit or step).

**Targets are chosen when a step runs,** from the current data: tasks assigned to me, urgent ones, ones I recently opened.

**Coupling.** When the manager assigns or reprioritizes a task, the assignee gets a pending notice. At the start of their next visit it becomes a deep link, a "go looking" activity, or nothing. A deep link is an ordinary URL, recorded as the app would record it, with no `trigger`. Invitation links are not simulated, because the team are already members **(call)**.

**Tabs.** A visit either returns to an open tab (same telemetry `sessionId`, cache kept, hidden time recorded, stale queries refetched on return) or opens fresh (new `sessionId`, empty cache). `session_end` only on logout.

**Organizations.** A fresh load starts in the person's first organization, as the app does; the person switches if the activity is elsewhere. An open tab keeps the organization it was on. The dashboard's project choice persists per person and organization.

**Events** follow the frontend's rules, including `trigger`, `position` and every `detail` key, with `variant = control`. `cacheState` is written as the app would write it, so rows stay comparable with real ones. Viewport is `lg` and connection `fast`.

**World.** Three organizations, generated from the seed without AI: several projects each, at least one with more than 20 tasks, more than 10 open urgent or high tasks, every worker assigned some.

## 9. Cache model

One model per person and open tab, covering every query the app makes, not only each page's main one: organizations, projects, project, tasks by page and sort, workload, attention, attention modal pages, members (page and task panel), attachments, invitations, own invitations.

For each entry: fetch time, the server data version it holds, invalidated, number of users of it, time it became unused.

At each lookup it records `fresh_hit`, `stale_hit` or `miss` for the given `staleTime`, and `outdated` when the server version is newer than the one held. It applies the app's own invalidations after the person's own changes, garbage collection after `gcTime`, refetch on mount and on return to the tab. It also reports what the app would have recorded (`hit`, `stale`, `miss`).

A **change table** states which queries each kind of change affects on the server. This is separate from the app's invalidations, which only cover the person's own changes.

The `staleTime` being swept replaces the default; queries that set their own value keep it.

**Check against the real library (call).** A test drives the same sequences through `@tanstack/query-core` and through the model and requires the same outcomes and fetch counts. This adds the library as a backend development dependency. It is also the test that confirms how recorded `hit` should be read.

## 10. What a run saves

| Saved | Where |
|---|---|
| Starting world | App tables in `taskforge_sim`, and a snapshot file |
| Events | `NavEvent` rows in `taskforge_sim` |
| Lookups: who, when, query kind, hashed ids, data versions | Trace file in the run folder |
| Changes: what, by whom, when, which queries affected | Trace file |
| Labels: scenario, variant, day type, experience, flags | Separate file, and a `SimVisit` table with invented person labels so a day can be read in Metabase; never read by predictors |
| Run record: run id, seed, config hash, code commit, `staleTime`, predictor, policy | A table in `taskforge_sim`, created by the simulator; the app schema is unchanged |

Several runs live side by side. A run is refused only if its own run id or organizations already exist.

## 11. Replay and evaluation (step 2)

**Replay** reads a saved trace and runs the cache model again with a chosen `staleTime`, predictor and policy. Usage is never regenerated for a comparison.

**Predictors** see only the fields a `NavEvent` carries, in time order.

| Predictor | Idea |
|---|---|
| None | The baseline |
| Most common | Always the most frequent next target |
| Last pages | Next target from the last one or two pages, with and without a hover boost |
| Patterns | A mixture of a few Markov chains learned without labels; it estimates which group the session resembles and predicts with it **(call)**. The number of groups is chosen on a validation run |

A target is a page plus, for a project or task, an entity the user hovered or recently opened **in the active organization**. With no such entity, only organization-wide data is prefetched. Task rows have no hover, which limits predicting which task comes next.

**Policy.** On a page becoming ready and on a hover, prefetch the data of candidates whose probability reaches a threshold, at most k at a time. The threshold is the aggressiveness setting for the curve.

**Prefetch results:** `used`, `late` (the user arrived before it did), `wasted` (never used, or removed first). Used but already stale counts its refetch as an extra request.

**Data requests** are reads the app makes for data. Telemetry, preflight requests and changes are not counted **(call)**.

**Runs.** Separate seeds for training, validation (threshold, groups, knee) and test. Results come from test runs only, with intervals across several test seeds. A held-out check trains without every `-3` variant and tests with them. A sensitivity check repeats the test with changed coupling shares, open-tab share and experience mix.

**Sweep:** `staleTime` 0, 15 s, 30 s, 60 s and 5 min; prefetch off and on at each.

**Summary per run:** transition frequencies, session length, time between navigations, `fresh_hit`/`stale_hit`/`miss` counts, outdated share, requests and bytes, extra requests and bytes, used/late/wasted, page-ready time per route, top-1 and top-3 accuracy, and whether the NFR-03 budget holds. The report also compares the learned groups with the hidden labels.

**Response times and sizes.** A script measures the local API's read endpoints once, with the backend pointed at `taskforge_sim`, for small and large data. The result is a committed file that the model samples from. These are local-machine values, so requests, bytes and outcomes are stronger evidence than milliseconds.

## 12. Validation against real sessions

Reads every export in `docs/sessions/` (git-ignored). It needs full timestamps; the current files stop at the minute and must be exported again. It compares transition frequencies, time between actions, event mix and session length, and the app-recorded cache states against what the model gives for the same navigation. It reports differences as ranges, marks the sessions as guided, makes no significance claim, and can be re-run when more files are added. Session length and navigation order are expected to differ, because the sheets set them.

## 13. Steps 3 and 4 (outline only)

The chosen predictor goes into the app behind an on/off switch. A script drives the real app through a sample of test sessions, off and then on, same build and same starting data, in alternating order, against `taskforge_sim`. Signals and sources are those of the approved performance table: requests, bytes and timing from the driver; cache outcomes and refetch causes from a TanStack cache subscription (new app code, fixed query names only, never raw keys, which contain ids and the login token); `prefetch_issued` and `prefetch_used`. The server's allowlist gains `late`, a fixed list of data names and a per-session prefetch number. A month cannot be replayed in real time; how to sample without distorting staleness is decided in that design.

## 14. Checks that must pass

- Same seed and config give identical rows and trace files.
- No step reads a change that happens later.
- No worker performs a manager action; only uploaders and managers delete files.
- Daily limits hold, except the rare variations.
- Every row passes `buildNavEventRow` and has `origin = synthetic`.
- The cache model agrees with the real library.
- Predictor input carries no labels.
- No prefetch crosses organizations.
- The simulator refuses to run against the main database.

## 15. Order of work

1. Merge the simulator into a new branch from `main`, reusing the earlier resolution.
2. Config and team; scheduler; activities and variants; day types, limits and irregularity.
3. World versions and coupling; the cache model with its library check.
4. Run output and traces; summary statistics; validation report.
5. Endpoint measurement; replay; predictors and policy; curve and report.

Each task is small, has tests and gets its own commit.

## 16. Risks and limits

- Usage reflects our assumptions. A large trace repeats them; it does not confirm them.
- A predictor can learn the templates. Held-out variants, separate seeds and simple baselines limit this but do not remove it.
- Calibration rests on four guided sessions.
- Timing is from one machine.

## 17. Left to the builder

Distribution families and parameters behind the starting values, file formats, module layout, the knee method, interval method, and wording of reports.
