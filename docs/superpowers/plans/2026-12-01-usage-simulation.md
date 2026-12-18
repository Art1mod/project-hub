# Usage Simulation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (its `task-start` / `task-done` scripts and ledger). **Owner override:** stop after every task for review. Do not commit: print the task's commit commands, one command line per commit, and wait for the owner to run them before `task-done`. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generate deterministic multi-user usage traces of the app (Part A), then replay them to compare predictors and `staleTime` values with simulated prefetching off and on (Part B).

**Architecture:** Extend `backend/project-hub/sim/`. A scheduler advances six people on one clock; each visit is a generator that yields before every read or change of shared data. A run saves events, cache operations, lookups and changes. Evaluation replays the saved operations through the same cache model with a predictor and a prefetch policy; usage is never regenerated for a comparison.

**Tech Stack:** TypeScript, Jest 30 + ts-jest, zod, Prisma 7 (`taskforge_sim` only), `@tanstack/query-core` 5.104.0 (new dev dependency, tests only).

**Spec:** `docs/superpowers/specs/2026-12-01-usage-simulation-design.md` (steps 1 and 2). Values: `docs/requirements-and-scenarios.md` sections 3, 6, 6a.

**Not in this plan:** the prefetcher in the app and measured runs against it (design steps 3 and 4). Part A is usable without Part B.

## Global Constraints

- Never write to the real `taskforge` database. Anything that writes goes through `assertSimDatabase` / `createSimPrisma`.
- Never commit `.env`, `docs/sessions/`, `sim/runs/` or `sim/ground-truth/`. Never use real session rows as test fixtures.
- Same seed, config, run id and `TELEMETRY_SALT` give identical rows and trace files. Randomness comes only from `Rng`; no `Math.random`, no wall clock.
- Every event row is built by `buildNavEventRow` with `origin: 'synthetic'` and `variant: 'control'`.
- No `frontend/` changes and no Prisma schema changes.
- Cache outcomes are `fresh_hit`, `stale_hit`, `miss`; app-recorded values stay `hit`, `stale`, `miss`.
- `staleTime` sweep: 0, 15000, 30000, 60000, 300000 ms. `gcTime` 300000 ms.
- Team: 1 manager (good) and 5 workers (2 newbie, 2 good, 1 experienced), 3 organizations; manager `OWNER` in the first and `ADMIN` in the others; workers `MEMBER`.
- Daily: 08:00-18:00; start clusters 09:00, 11:30, 13:30, 17:00; session median 3 min, p90 10, max 30; app time at most 45 min (worker) / 60 (manager); 10 min break; weekend about 15% of weekday activity, short checks only.
- Quick checks: 1-3 (worker), 2-4 (manager) per working day, 15-60 s, counted in the limits. Open tab share 0.5.
- Rare: session up to 60 min 2% of sessions; outside hours 3% of person-days; busy day up to 1.5x limit 3%; longer weekend visit 2%.
- Irregularity: skipped 5%, extra 5%, day shift up to 30-60 min, off-script 10-15% of actions, day-type swap 5%, absence 2-3%.
- Coupling: deep link 0.3, go looking 0.5, chance 0.2.
- Tests run from `backend/project-hub` with `npx jest <paths>`. Suites failing with "Must use import to load ES Module" are the known baseline.
- Commit commands are PowerShell-safe single lines: `git add <paths>; git commit -m "type(scope): summary" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"`.

## Review Focus

1. Overlapping visits: no read may see a change with a later timestamp. (Task 10)
2. A step with no valid target (nothing assigned to me, no urgent task, project gone): the step is skipped and the visit continues. (Task 8)
3. A week across a daylight-saving change, a run across a month end, and weekends keep visits inside the stated hours. (Task 4)
4. A real-session export with timestamps that stop at the minute: a clear error naming the file, never silent zero gaps. (Task 13)
5. A tab hidden longer than `gcTime`: entries the page still shows survive, unused ones are dropped. (Task 7)

## Before Task 1 (owner runs, one line each)

```powershell
git branch keep/sim-merge d42fa67
Add-Content .gitignore "`ndocs/sessions/"; git add .gitignore; git commit -m "chore: ignore exported real session data" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
git add docs/requirements-and-scenarios.md; git commit -m "docs: add requirements and role scenarios" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
git add docs/superpowers/specs/2026-12-01-usage-simulation-design.md; git commit -m "docs(sim): add design for the usage simulation" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
git add docs/superpowers/plans/2026-12-01-usage-simulation.md; git commit -m "docs(sim): add implementation plan for the usage simulation" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

The first line keeps the earlier merge commits, which no branch holds now.

All paths below are under `backend/project-hub/` unless they start with `docs/`, `frontend/` or `CLAUDE.md`.

---

## Current slice: one simulated day (2026-12-01)

**Goal:** one day for the team (manager and workers), with every day type and scenario variant reachable, and output a person can read. The rest of the plan is kept for later and will be refined as we go.

**Order:** Tasks 1, 2, 3, 4, 5, 8, 9, 10, 11, 20. For this slice they change as follows:

| Task | Change for this slice |
|---|---|
| 2 | Only `sim/scenarios/day.json` |
| 4 | Month-end and week cases may stay untested until the week and month runs |
| 8, 9 | `TabState.cache` is the existing `CacheModel`. No `QueryCache`, `ChangeLog`, `CacheOp` or lookups yet. No deep link yet |
| 10 | Scheduler only, no coupling. `ScenarioRun` has no `ops`, `lookups` or `changes`. No "at least 400 sessions" test |
| 11 | Files only (`--no-db` behavior): `config.json`, `world.json`, `events.jsonl`, `labels.jsonl`. Database writes and run records move to Task 20 |

**Added for this slice (part of Task 11):**
- `run` accepts `--date YYYY-MM-DD` and `--day-type <name>` (forces that day type for every person whose role has it; an unknown name is an error listing the valid ones).
- `run` writes `timeline.md`: per person the day type and activity level, then each visit with start time, length, scenario and variant, steps taken and skipped, and event count.
- Tests: a forced day type appears in every matching label; an unknown name throws; `timeline.md` lists every visit in `labels.jsonl`.

**Done when:** `npm run sim -- run --scenario sim/scenarios/day.json` works for each day type, the same arguments give identical files, and the timelines read as plausible days.

**Deferred:** Tasks 6, 7 and 12-19, week and month runs, coupling. If time runs out before Task 20, the files and timelines still stand on their own.

## Part A: generate usage

### Task 1: Merge the simulator and mark its rows synthetic

**Files:** merge `origin/feat/sim-telemetry` into new branch `feat/usage-sim`; modify `sim/generate.ts`, `sim/engine/session.spec.ts`, `sim/stats.ts`, `sim/validate/hard-checks.ts`; test `sim/validate/hard-checks.spec.ts`.

**Produces:** `StatRow` gains `origin?: string | null; schemaVersion?: number | null`; hard check `origin-synthetic`.

- [ ] **Step 1:** `git switch -c feat/usage-sim; git merge --no-commit origin/feat/sim-telemetry`. Expected: one conflict, `src/telemetry/telemetry.service.ts`.
- [ ] **Step 2:** `git checkout bbcfd2f -- src/telemetry/telemetry.service.ts` (`src/` is unchanged on `main` since that resolution). Confirm no conflict markers anywhere with a search, then give the merge commit command: `git commit -m "Merge feat/sim-telemetry into feat/usage-sim" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"`.
- [ ] **Step 3:** Owner runs `git cherry-pick f8d8626 d42fa67`. Run `npm install`.
- [ ] **Step 4: Failing tests.** In `hard-checks.spec.ts` give the row helper `origin: 'synthetic', schemaVersion: 2`, add `'origin-synthetic'` to the expected check names, and inject `origin: 'real'` and `schemaVersion: 1`, each failing only that check. Run `npx jest sim/validate`. Expected: FAIL.
- [ ] **Step 5:** Add the fields to `StatRow` and `toStatRows`, the check to `hardChecks`, and `origin: 'synthetic'` to the row context in `generate.ts` and `session.spec.ts`.
- [ ] **Step 6:** `npx jest sim src/telemetry` and `npx tsc --noEmit -p tsconfig.json`. Expected: all sim and telemetry tests pass; no type errors in `sim/` or `src/telemetry/`.
- [ ] **Step 7:** Commit: `feat(backend/sim): mark simulated rows synthetic and check it`.

### Task 2: Scenario config and team

**Files:** create `sim/scenario/config.ts`, `sim/scenario/team.ts`, `sim/scenarios/{day,week,month}.json`; test `sim/scenario/config.spec.ts`, `team.spec.ts`.

**Produces:**
- `type Level = 'newbie' | 'good' | 'experienced'`
- `interface LevelParams { rangePoint: 'low' | 'mid' | 'high'; actions: [number, number]; sessionLengthFactor; dwellFactor; wrongTurn; linkStart; hoversPerNav; breadth; sortUse; filterUse; pageUse; panelUse }`
- `interface ScenarioConfig { name; seed; startDate: string; horizonDays: 1 | 7 | 28; tz; team: { persona: 'manager' | 'worker'; level: Level }[]; orgs; orgWeights: number[]; staleTimeMs; gcTimeMs; levels: Record<Level, LevelParams>; learning: { afterSessions; over; flagFirst }; dayTypes; activityWeights; limits; rare; irregularity; coupling: { link; look }; openTabShare; excludeVariants: number[] }`
- `loadConfig(file): ScenarioConfig` (zod strict), `configHash(c): string` (sha256 of `stableStringify`).
- `type Person = SimUser & { level: Level; startShiftMin: number }`; `buildTeam(rng, cfg, runId): { orgs: SimOrg[]; users: Person[] }`.

**Level values** (spec section 7, changed 2026-12-18: same sessions and actions for all, new session length factor), in field order: newbie `mid, [3,6], 1.6, 1.4, 0.12, 0.05, 3, 0.35, 0.2, 0.2, 0.3, 0.9`; good `mid, [3,6], 1.0, 1.0, 0.06, 0.15, 2, 0.2, 0.35, 0.35, 0.45, 0.75`; experienced `mid, [3,6], 0.6, 0.7, 0.02, 0.25, 1, 0.15, 0.5, 0.5, 0.6, 0.6`. The last five (breadth to panel use) are new assumptions. `learning`: 40, 40, 3 (counted in longer sessions only; quick checks do not count). Day-type probabilities: spec section 7 table. `orgWeights` `[0.5, 0.3, 0.2]`. Each `dayTypes` entry has an `activity` factor and the config has `dailyVariation: [0.75, 1.25]` (values: requirements section 6a, "Day activity level").

- [ ] **Step 1: Failing tests.** All three files load; an unknown key throws naming it; day-type probabilities per persona and weekday sum to 1; `configHash` is stable and changes with the seed. Team: 6 users, 3 orgs, roles and levels as in Global Constraints; same seed and run id give identical ids; another run id gives different ids and emails.
- [ ] **Step 2:** `npx jest sim/scenario`. Expected: FAIL.
- [ ] **Step 3:** Implement. Each file has `horizonDays` 1, 7 or 28 and an explicit Monday `startDate`. Ids come from `rng.fork(runId)`.
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Step 5:** Commits: `feat(backend/sim): add scenario config files`, `feat(backend/sim): build the configured team`.

### Task 3: Seeded world

**Files:** create `sim/scenario/seed-world.ts`; test `seed-world.spec.ts`.

**Consumes:** `buildTeam`. **Produces:** `seedWorld(rng, team, baseTime: Date): WorldRows` (type from `world-db.ts`). Start from the world building in `sim/ai/stub.ts`.

- [ ] **Step 1: Failing tests.** In every org: 4 projects; at least one with more than 20 tasks; more than 10 open `HIGH`/`URGENT` tasks; every worker assigned at least 3; assignees are members of the org; ids unique; same seed gives equal output.
- [ ] **Step 2:** `npx jest sim/scenario/seed-world`. FAIL.
- [ ] **Step 3:** Implement without AI calls. **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(backend/sim): generate the starting world from the seed`.

### Task 4: Day plan

**Files:** create `sim/plan/day-plan.ts`; test `day-plan.spec.ts`.

**Consumes:** `ScenarioConfig`, `Person`, `time.ts`. **Produces:**
- `type ScenarioId = 'S-M1'|'S-M2'|'S-M3'|'S-W1'|'S-W2'|'S-W3'|'S-X1'|'S-Q1'`
- `interface Activity { scenario: ScenarioId; variant: 1|2|3; org: number }`
- `interface Visit { id; personId; kind: 'session' | 'quick'; start: Date; minutes: number; dayType: string; activityLevel: number; activities: Activity[]; openTab: boolean; flagged: boolean; rare: string[] }`
- `scaleActions(params: LevelParams, activityLevel: number): LevelParams` (scales `actions`, at least 1).
- `planDay(rng, person, date: string, cfg, sessionsSoFar: number): Visit[]`, sorted by start.
- `effectiveLevelParams(person, sessionsSoFar, cfg): LevelParams` (linear blend from newbie to good).

- [ ] **Step 1: Failing tests** over seeded person-days: starts inside 08:00-18:00 unless `rare` has `outside_hours`; no overlap and gaps of at least 10 min; app time within 45/60 min unless `busy_day`; sessions at most 30 min unless `long_session`; over 20000 person-days each rare and irregularity rate is within 1.5x of its value; weekends are `quick` only (except `long_weekend`) at 10-20% of weekday visits; quick checks last 15-60 s, 1-3 / 2-4 per day; manager gets 1-2 extra `S-M1`/`S-M2` visits on the last two working days of a month; `excludeVariants: [3]` yields no variant 3; `S-X1` has no variant 3; a newbie after 0 and after 80 longer sessions returns newbie and good params, the first 3 sessions flagged, quick checks not counted; a week across the October clock change and a 28-day run keep local hours (Review Focus 3); over 2000 days a manager has more visits on Monday than on a meeting day; two days of the same type differ in `activityLevel`, which stays within the type's factor times 0.75-1.25; a working day that is not an absence has at least one visit.
- [ ] **Step 2:** `npx jest sim/plan/day-plan`. FAIL.
- [ ] **Step 3:** Implement in layer order: day type, swap, absence, visits, clusters, jitter plus personal shift, limits, rare. **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(backend/sim): plan each day with limits and irregularity`.

### Task 5: Activities and variants

**Files:** create `sim/plan/steps.ts`, `sim/plan/activities.ts`; test `activities.spec.ts`.

The old step list in `sim/ai/schemas.ts` names fixed tasks in advance, so it cannot express "a task assigned to me now". The new list selects targets at run time.

**Produces:**
```ts
export type TaskSelector = 'mine' | 'urgent' | 'recent' | 'any' | { taskId: string };
export type ProjectSelector = 'focus' | 'other' | 'recent' | { projectId: string };
export type SimStep =
    | { do: 'dashboard' } | { do: 'filter'; project: ProjectSelector | 'all' }
    | { do: 'hover_urgent'; count: number } | { do: 'open_attention_row'; task: TaskSelector }
    | { do: 'attention_all'; pages: number; open: boolean }
    | { do: 'projects' } | { do: 'open_project'; project: ProjectSelector }
    | { do: 'page'; to: number | 'next' } | { do: 'sort'; column: 'status' | 'priority'; clicks: 1 | 2 | 3 }
    | { do: 'open_task'; task: TaskSelector }
    | { do: 'edit_task'; task: TaskSelector; field: 'status' | 'priority' | 'assignee'; via: 'panel' | 'row' }
    | { do: 'create_task' } | { do: 'attach' } | { do: 'create_project' }
    | { do: 'members' } | { do: 'invitations' } | { do: 'invite' } | { do: 'rename_org' }
    | { do: 'switch_org'; to: number | 'back' } | { do: 'wrong_turn' } | { do: 'leave'; logout: boolean };
export function stepsFor(activity: Activity, rng: Rng, persona: 'manager' | 'worker', params: LevelParams, offScript: number): SimStep[];
```

- [ ] **Step 1: Failing tests:** every scenario variant in requirements section 6 returns a non-empty list that differs from its siblings; workers never get `create_project`, `invitations`, `invite` or `rename_org`; `S-M3` variant 3 contains `rename_org`; `S-Q1` variants have at most 3 steps; unusual steps are 10-15% of steps over 2000 draws at `offScript` 0.12; deterministic.
- [ ] **Step 2:** `npx jest sim/plan/activities`. FAIL. **Step 3:** Implement; breadth, sort, filter, page and panel use come from `params`. **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(backend/sim): turn scenarios and variants into steps`.

### Task 6: Query names and the change table

**Files:** create `sim/engine/queries.ts`, `sim/engine/changes.ts`; test `changes.spec.ts`.

**Produces:**
- `type QueryName = 'me'|'organizations'|'projects'|'project'|'tasks'|'workload'|'attention'|'attention_modal'|'members'|'attachments'|'invitations'|'own_invitations'`
- `interface QueryRef { name: QueryName; orgId?; projectId?; taskId?; page?: number; sort?: string; filter?: string }`; `queryKey(q): string`
- `interface Change { at: number; by: string; kind: 'task_create'|'task_update'|'task_delete'|'project_create'|'project_update'|'project_delete'|'attachment_upload'|'attachment_delete'|'invitation_create'|'invitation_cancel'|'org_update'; orgId; projectId?; taskId?; assigneeId?; field? }`
- `affects(change, q): boolean` (what the **server** answers differently)
- `class ChangeLog { add(c): void; versionAt(q, upTo: number): number; all(): Change[] }`; version = number of affecting changes with `at <= upTo`.

Affect rules: task changes affect that project's `tasks` and the org's `workload`, `attention`, `attention_modal` (all-projects and that project's filter); attachment changes that task's `attachments`; project changes `projects`, `project`, and for delete also the analytics; `org_update` `organizations`; invitation changes `invitations`, `own_invitations`.

- [ ] **Step 1: Failing tests:** each rule, positive and negative (other org and other project unaffected); `versionAt` ignores later changes.
- [ ] **Step 2:** `npx jest sim/engine/changes`. FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(backend/sim): record data changes and the queries they affect`.

### Task 7: Query cache model

**Files:** create `sim/engine/query-cache.ts`; modify `sim/engine/cache-model.ts` (same public interface, now a wrapper), `sim/engine/queries.ts`, `package.json`; test `query-cache.spec.ts`, `query-cache.library.spec.ts`.

**Produces:**
- `type Outcome = 'fresh_hit'|'stale_hit'|'miss'`
- `interface LookupResult { query: QueryRef; outcome: Outcome; outdated: boolean; recorded: 'hit'|'stale'|'miss'; fetched: boolean; heldVersion: number; serverVersion: number }`
- `class QueryCache { constructor(o: { staleTimeMs; gcTimeMs; versionAt: (q, upTo) => number }); setView(queries, at): LookupResult[]; open(queries, at): LookupResult[]; close(queries, at): void; invalidate(action, ctx, at): QueryRef[]; focus(at): QueryRef[]; prefetch(q, at, arrivesAt): boolean; clear(): void }`
- In `queries.ts`: `pageQueries(view): QueryRef[]`, `mainQuery(view): QueryRef | null`, `panelQueries(view, taskId): QueryRef[]`, `invalidations(action, ctx: { orgId; projectId?; taskId? })`.

Rules: fresh while `at - fetchedAt < staleTime` and not invalidated; a new use of stale data fetches; `outdated = serverVersion > heldVersion`; unused entries drop after `gcTime`; `me` keeps `staleTime: Infinity`; `organizations` is always in view; shown `attachments` refetch every 600000 ms; `recorded` follows `usePageReady` (no entry `miss`; with users, their staleness; without users `stale` only if invalidated, else `hit`).

- [ ] **Step 1: Failing tests:** `first use is a miss`; `reuse within staleTime is fresh_hit and fetches nothing`; `at staleTime 0 reuse is stale_hit`; `unused, not invalidated data is recorded hit`; `data changed by someone else is outdated`; `me is never refetched`; `shown attachments refetch after 10 minutes`; `unused entry is gone after gcTime, a shown one survives` (Review Focus 5); `focus refetches only stale shown queries`; each invalidation matches the `invalidateQueries` calls in `frontend/project-hub/src` (tasks, attachments, projects, organizations, invitations, members); `data still in flight is a miss`; `cache-model.spec.ts` passes unchanged.
- [ ] **Step 2: Library test.** For scripted sequences (revisit, key shared by two pages, invalidate then mount, gc, `staleTime` 0 and 30000), drive `QueryClient` + `QueryObserver` under Jest fake timers and require the same recorded value, outcome and fetch count at each step.
- [ ] **Step 3:** `npx jest sim/engine/query-cache sim/engine/cache-model`. FAIL. Implement. PASS. If the library disagrees with a rule above, the library wins; record the difference as a ruling.
- [ ] **Step 4:** Commits: `feat(backend/sim): model every query with fresh, stale and miss`, `test(backend/sim): check the cache model against TanStack Query`.

### Task 8: Visit runner, navigation

**Files:** create `sim/engine/emit.ts`, `sim/engine/tab.ts`, `sim/engine/visit.ts`; modify `sim/engine/session.ts` (use `emit.ts`), `sim/engine/hover.ts` (modal rows with `position`; `trigger`); test `visit.spec.ts`.

`session.ts` runs a whole session synchronously, so it cannot pause for other people. Its timing and emission rules move to `emit.ts` and are shared; the stepping flow is new. The old runner keeps working.

**Consumes:** `SimStep`, `QueryCache`, `ChangeLog`, `HoverTracker`, `WorldState`, `CAL`. **Produces:**
```ts
// emit.ts: timestamps never go backwards
export class EventClock { t: number; readonly events: SimEvent[]; emit(orgId: string, fields, at?: number): void; wait(ms: number): void; think(rng: Rng, scale?: number): void }
// tab.ts
export class TabState { sessionId: string; orgId: string; cache: QueryCache; filterByOrg: Map<string, string>; /* route, projectId, page, sort, openTask */ }
export type CacheOp =
  | { op: 'view'; at; personId; sessionId; queries: QueryRef[]; main: QueryRef | null; route: string }
  | { op: 'open' | 'close'; at; personId; sessionId; queries: QueryRef[] }
  | { op: 'invalidate'; at; personId; sessionId; action: string; ctx: { orgId; projectId?; taskId? } }
  | { op: 'focus' | 'discard'; at; personId; sessionId };
export interface Sink { event(personId: string, e: SimEvent): void; cache(op: CacheOp): void; lookup(personId: string, sessionId: string, at: number, r: LookupResult): void; change(c: Change): void }
// visit.ts
export function runVisit(input: { visit: Visit; person: Person; orgIds: string[]; tab: TabState; world: WorldState; changes: ChangeLog; steps: SimStep[]; params: LevelParams; rng: Rng; sink: Sink; deepLink?: { taskId: string } }): Generator<number, void, void>;
```
**Ordering rule the scheduler relies on:** the generator yields the time of its next read or change of shared data, and reads or changes only after it is resumed:
```ts
this.clock.t = when;
yield when;                    // resumed when `when` is the earliest of all visits
const task = world.task(id);   // safe now
```

- [ ] **Step 1:** Extract `EventClock` and the shared constants into `emit.ts`. `npx jest sim/engine/session`. Expected: PASS unchanged.
- [ ] **Step 2: Failing tests:** a fresh visit emits `session_start` and starts on the dashboard in the person's first org with an empty cache; it switches org (`org_switch`) when the activity is elsewhere; an open-tab visit keeps `sessionId` and org, emits no `session_start`, carries `detail.hiddenMs` and records a `focus` op; the dashboard filter persists per org and emits `project_filter_change` with `projectSize`; navigation emits hovers, `route_change` with `trigger`, then `page_ready` with the app-recorded `cacheState`; attention rows carry `position`; the modal open/page/close events and `sort_change` carry the keys in `docs/telemetry.md`; dwell makes the visit last within 30% of `visit.minutes`; a step with no valid target is skipped and the rest runs (Review Focus 2); events carry viewport `lg` and connection `fast`; every event passes `buildNavEventRow` with no rejection.
- [ ] **Step 3:** `npx jest sim/engine/visit`. FAIL. Implement. PASS.
- [ ] **Step 4:** Commits: `refactor(backend/sim): share event timing between runners`, `feat(backend/sim): run navigation steps on a shared clock`.

### Task 9: Visit runner, changes and deep links

**Files:** modify `sim/engine/visit.ts`, `sim/engine/world-state.ts` (`assign(taskId, userId, at)`, `renameOrg`, `tasksOf(projectId, sort?)` ordered as `src/tasks/tasks.service.ts` does), `sim/permissions.ts` (uploader rule, rename organization, remove member); test `visit.spec.ts`, `world-state.spec.ts`.

- [ ] **Step 1: Failing tests:** each edit emits `task_update` with `detail.field`, adds a `Change`, and records an `invalidate` op; reassign sets `assigneeId` and the `Change` carries it; a worker visit emits no manager action and deletes only its own files; `wrong_turn` goes somewhere and back with `trigger: 'browser_history'`; a deep link starts on the task's project with `entity_open` for the task and no `trigger`; `rename_org` emits `org_update` and adds a change; `session_end` appears only on logout; sort by priority and by status give the service's order.
- [ ] **Step 2:** `npx jest sim/engine`. FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(backend/sim): run editing, deep link and irregular steps`.

### Task 10: Coupling and scheduler

**Files:** create `sim/coupling.ts`, `sim/scheduler.ts`; test `coupling.spec.ts`, `scheduler.spec.ts`.

**Produces:**
- `class Coupling { constructor(cfg, rng); record(c: Change): void; take(personId, at): { mode: 'link'|'look'|'chance'; taskId; orgId } | null }`
- `interface Label { visitId; sessionId; personId; scenario; variant; dayType; level; flagged; kind; start; end }`
- `interface Lookup { personId; sessionId; at: number; result: LookupResult }`
- `interface ScenarioRun { runId; cfg; team; worldRows: WorldRows; sessions: SimSession[]; ops: CacheOp[]; lookups: Lookup[]; changes: Change[]; labels: Label[] }`
- `runScenario(cfg, runId): ScenarioRun`

- [ ] **Step 1: Failing tests:** a manager reassigning or reprioritizing creates one notice for the assignee; over 2000 notices the modes are about 30/50/20%; `look` prepends a dashboard, attention or project check; for a two-person overlap fixture and for a full week, no lookup has a `serverVersion` that counts a change later than the lookup (Review Focus 1); ties break by person id; two calls with the same arguments are deeply equal; day, week and month configs run; a month has at least 400 sessions.
- [ ] **Step 2:** `npx jest sim/coupling sim/scheduler`. FAIL. **Step 3:** Implement: plan each person's day at day start; keep the live generators in a queue ordered by yielded time. **Step 4:** PASS.
- [ ] **Step 5:** Commits: `feat(backend/sim): couple manager changes to workers`, `feat(backend/sim): schedule the whole team on one clock`.

### Task 11: Saving a run, and the `run` command

**Files:** create `sim/trace.ts`, `sim/run-record.ts`; modify `sim/world-db.ts`, `sim/cli.ts`, `sim/README.md`; test `trace.spec.ts`, `run-record.spec.ts`, `cli.spec.ts`.

**Produces:**
- `writeTrace(dir, run: ScenarioRun, salt: string): void`; `readTrace(dir): Trace`, where `Trace { runId; config: ScenarioConfig; configHash; world: WorldRows; events: NavEventRow[]; ops: CacheOp[]; lookups: Lookup[]; changes: Change[]; labels: Label[] }`. Files: `config.json`, `world.json`, `events.jsonl` (NavEvent rows), `ops.jsonl`, `lookups.jsonl`, `changes.jsonl`, `labels.jsonl`. Ids in `ops`, `lookups` and `changes` are hashed with `hashId`, using the same salt and domains as the event rows.
- `assertRunAbsent(prisma, orgIds, runId): Promise<void>`, replacing the one-run rule for scenario runs.
- `insertRunRecord(prisma, r: { runId; seed; configHash; commit; staleTimeMs; predictor: string; policy: string }): Promise<void>`; creates `"SimRun"` with `CREATE TABLE IF NOT EXISTS`, primary key `(runId, staleTimeMs, predictor, policy)`.
- CLI: `npm run sim -- run --scenario <file> [--seed n] [--run id] [--reset] [--no-db]`; default run id `<name>-<seed>`.

The database keeps the **starting** world (the app tables are not rewritten with the changes).

- [ ] **Step 1: Failing tests:** write then read round-trips; writing the same run twice is byte-identical; no label field appears in `events.jsonl`, `ops.jsonl` or `lookups.jsonl`; no raw id appears in them; a second run id is accepted and the same one refused; `--no-db` writes the folder; the existing guard test in `db.spec.ts` still passes.
- [ ] **Step 2:** `npx jest sim/trace sim/run-record sim/cli`. FAIL. **Step 3:** Implement (rows through `sessionsToRows`; commit hash from `git rev-parse HEAD`, injected in tests). **Step 4:** PASS.
- [ ] **Step 5:** Owner applies migrations to the sim database, checking the output names `taskforge_sim`: `$env:DATABASE_URL = "<SIM_DATABASE_URL>"; npx prisma migrate deploy; Remove-Item Env:DATABASE_URL`. Then `npm run sim -- run --scenario sim/scenarios/day.json`.
- [ ] **Step 6:** Commits: `feat(backend/sim): save replayable run traces`, `feat(backend/sim): record runs and keep several side by side`, `feat(backend/sim): add the scenario run command`.

### Task 12: Summary statistics and checks

**Files:** create `sim/validate/summary.ts`, `sim/validate/scenario-checks.ts`; modify `sim/cli.ts`; test `summary.spec.ts`, `scenario-checks.spec.ts`.

**Produces:** `summarize(trace): Summary { transitions; sessionMs: number[]; gapMs: number[]; eventMix; outcomes: Record<Outcome, number>; outdatedShare; fetches: Record<QueryName, number> }`; `scenarioChecks(trace): HardCheck[]` named `permissions`, `daily-limits`, `causality`, `no-overlap`, `origin-synthetic`.

- [ ] **Step 1: Failing tests:** each check catches one injected violation and nothing else; a clean fixture passes; summary counts match a hand-built trace.
- [ ] **Step 2:** `npx jest sim/validate`. FAIL. **Step 3:** Implement, reusing `sessionStats` and the row checks in `hardChecks` that still apply; `run` writes `report.md` and exits non-zero on a failed check. **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(backend/sim): summarize and check a scenario run`.

### Task 13: Comparison with the real sessions

**Files:** create `sim/validate/real-export.ts`; modify `sim/cli.ts`, `sim/README.md`; test `real-export.spec.ts`.

**Produces:** `readExports(dir): StatRow[]` (CSV, header names case-insensitive, rows de-duplicated by id); CLI `compare-real --run <id> [--sessions ../../docs/sessions]`.

- [ ] **Step 1: Failing tests** with invented CSV fixtures: reads `\copy` headers and ignores extra columns; quoted JSON `detail`; timestamps without seconds throw an error naming the file (Review Focus 4); the same row id in two files counts once.
- [ ] **Step 2:** `npx jest sim/validate/real-export`. FAIL. **Step 3:** Implement, reusing `compareToReal`, `transitionTable` and `replayCacheStates`; report transitions, time between actions, event mix, session length and recorded-versus-model cache states as ranges, labelled guided sessions, no significance claim. **Step 4:** PASS.
- [ ] **Step 5:** Owner exports the four sessions again with full timestamps (`\copy ... TO ... CSV HEADER`), then runs `compare-real`.
- [ ] **Step 6:** Commit: `feat(backend/sim): compare a run with exported real sessions`.

---

## Part B: replay and evaluate

The prefetcher here is a model inside the replay. Nothing is added to the app.

### Task 14: Measure response times and sizes

**Files:** create `sim/measure/endpoints.ts`, `sim/measure/costs.ts`, output `sim/measure/endpoints.json`; modify `sim/cli.ts`; test `costs.spec.ts`, `endpoints.spec.ts`.

**Produces:** `type Costs = Record<QueryName, { rows: number; bytes: number; p50Ms: number; p90Ms: number }[]>`; `costOf(costs, q, rows, rng): { bytes: number; ms: number }` (nearest size, lognormal latency).

**Safety:** the script refuses if port 3100 is in use, then starts the backend itself with `npx nest start` and env `DATABASE_URL=<SIM_DATABASE_URL>`, `PORT=3100`, `TELEMETRY_ENABLED=false` (after `assertSimDatabase`), calls only that port, and stops the process at the end. It registers one user through the API, confirms through the sim client that the user is in the sim database before going on, seeds small and large data through Prisma, and times each GET 30 times at no more than 100 requests a minute (the API limit is 120).

- [ ] **Step 1: Failing tests:** `costOf` picks the nearest size, is deterministic per seed and never negative; the script throws without `SIM_DATABASE_URL`, when it equals the main URL, and when the port is taken; the pacer allows at most 100 calls in any 60 s.
- [ ] **Step 2:** `npx jest sim/measure`. FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Owner runs `npm run sim -- measure` (about 10 minutes). Check `endpoints.json` has every `QueryName`.
- [ ] **Step 6:** Commits: `feat(backend/sim): measure endpoint costs on the sim database`, `chore(backend/sim): add measured endpoint costs`.

### Task 15: Replay without prefetching

**Files:** create `sim/replay/replay.ts`; test `replay.spec.ts`.

**Produces:** `replay(trace, costs, cfg: { staleTimeMs; gcTimeMs }, rng): ReplayResult { lookups: Lookup[]; requests; bytes; ready: { route; ms; sessionId; personId; day; prefetched: boolean }[] }`. Task 17 adds prefetching.

Data requests are reads only; changes and telemetry are not counted. Page-ready time is the main query: a miss waits its cost, a hit is 0, data in flight waits the rest.

- [ ] **Step 1: Failing tests:** replay at the generation `staleTime` reproduces `lookups.jsonl` exactly; on a trace without changes a longer `staleTime` never raises requests; changes by others raise `outdated`; `bytes` equals the summed cost of fetches; same inputs give the same result.
- [ ] **Step 2:** `npx jest sim/replay`. FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(backend/sim): replay a trace through the cache model`.

### Task 16: Predictor input and simple predictors

**Files:** create `sim/predict/types.ts`, `most-common.ts`, `last-pages.ts`; test `predictors.spec.ts`.

**Produces:**
```ts
export interface PredictorEvent { sessionId; userHash; tenantHash; role; type; fromRoute; toRoute; entityType; entityHash; trigger; position; page; action; clientTs: number }
export function toPredictorEvent(row): PredictorEvent;   // copies exactly these fields
export interface Candidate { route: string; entityType?: 'project' | 'task'; entityHash?: string; p: number }
export interface Predictor { name: string; train(sessions: PredictorEvent[][]): void; observe(e: PredictorEvent): void; predict(sessionId: string): Candidate[] }
export const mostCommon: () => Predictor;
export const lastPages: (o: { order: 1 | 2; hoverBoost: number }) => Predictor;
```
A candidate's entity comes only from what that session hovered or recently opened under the same `tenantHash`.

- [ ] **Step 1: Failing tests:** `toPredictorEvent` returns exactly those keys even when the input carries labels; probabilities are sorted and sum to at most 1; order 2 separates two contexts that order 1 cannot; a hover raises the hovered target; no entity from another tenant; deterministic.
- [ ] **Step 2:** `npx jest sim/predict`. FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(backend/sim): add predictor input and simple predictors`.

### Task 17: Prefetch policy in replay

**Files:** create `sim/replay/policy.ts`; modify `sim/replay/replay.ts`; test `policy.spec.ts`.

**Produces:** `choose(cands, threshold, maxPrefetch): Candidate[]`; `queriesFor(c: Candidate, current: { tenantHash: string }): QueryRef[]`; `replay`'s `cfg` gains `prefetch?: { predictor: Predictor; threshold: number; maxPrefetch: number }`, and `ReplayResult` gains `prefetches: { issued; used; late; wasted }` and `predictions: { n; top1; top3 }`. The policy runs on `page_ready` and `link_hover` events. `maxPrefetch` default 2.

- [ ] **Step 1: Failing tests:** data that arrives before use at `staleTime` above 0 gives `fresh_hit` and counts `used`; arriving after use counts `late`; never used or dropped counts `wasted`; used but already stale adds one extra request; a threshold above 1 equals the baseline exactly; no query of another organization is ever requested; without an entity only organization-wide queries are fetched; `used + late + wasted` equals prefetches issued.
- [ ] **Step 2:** `npx jest sim/replay`. FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(backend/sim): prefetch during replay and classify results`.

### Task 18: Pattern predictor

**Files:** create `sim/predict/patterns.ts`; test `patterns.spec.ts`.

**Produces:** `patterns(o: { groups: number; iterations: number; seed: number }): Predictor & { groupOf(sessionId: string): number }`: a mixture of first-order Markov chains over route tokens, fitted by EM with add-one smoothing; a prediction weights each group by its probability given the session so far.

- [ ] **Step 1: Failing tests:** on two clearly different invented habits, two groups separate them and beat `lastPages({ order: 1, hoverBoost: 0 })` on next-target accuracy; same seed gives the same groups; one group equals a plain first-order chain; an unseen route does not throw.
- [ ] **Step 2:** `npx jest sim/predict/patterns`. FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(backend/sim): add the unlabeled pattern predictor`.

### Task 19: Evaluation and report

**Files:** create `sim/evaluate/{metrics,curve,experiment,report}.ts`; modify `sim/cli.ts`, `sim/README.md`, `CLAUDE.md`; test `metrics.spec.ts`, `curve.spec.ts`, `experiment.spec.ts`.

**Produces:**
- `metrics(result, baseline): { freshRate; staleRate; missRate; outdatedShare; extraRequests; extraBytes; usedShare; lateShare; wasteShare; readyByRoute: Record<string, { all: number; prefetched: number }>; top1; top3; withinBudget }` (budget: extra requests 0.30, extra bytes 0.25).
- `knee(points: { waste: number; freshRate: number; threshold: number }[]): number` (point farthest above the line between the end points).
- `interval(values: number[]): [number, number]`: 95% t interval, one value per test seed; fewer than 3 values throws.
- CLI `evaluate --train <runs> --validate <runs> --test <runs> [--held-out <runs>] [--sensitivity <runs>]`.

Sweep: every `staleTime` in Global Constraints, prefetch off and on, for most common, last pages 1 and 2 (with and without hover boost) and patterns. Thresholds, group count and knee come from validation runs only; reported numbers from test runs only. The report states that results describe simulated behavior, compares learned groups with the hidden labels, flags any route slower than the baseline beyond the interval, and reports outdated share per `staleTime`. Each test combination is stored with `insertRunRecord` when a sim database is configured.

- [ ] **Step 1: Failing tests:** 15 requests against a baseline of 10 gives extra requests 0.5 and `withinBudget` false; knee on a known curve; interval of `[1, 2, 3]` is about `[-0.48, 4.48]`; `experiment` refuses a run used for both training and testing.
- [ ] **Step 2:** `npx jest sim/evaluate`. FAIL. **Step 3:** Implement. **Step 4:** PASS, then `npx jest sim src/telemetry`: all pass.
- [ ] **Step 5:** Commits: `feat(backend/sim): compute metrics, curve and intervals`, `feat(backend/sim): add the evaluation command and report`, `docs(sim): describe the simulation workflow`.
- [ ] **Step 6:** End to end with the owner: month runs for training (2 seeds), validation (1) and test (5); one training run with `excludeVariants: [3]` for the held-out check; test runs with changed coupling shares, open-tab share and experience mix for sensitivity; then `evaluate`.

---

### Task 20: Database output readable in Metabase (current slice, after Task 11)

**Files:** create `sim/db-output.ts`, `sim/views.sql`; modify `sim/cli.ts`, `sim/world-db.ts`, `sim/run-record.ts`, `sim/README.md`; test `db-output.spec.ts`.

**Consumes:** `ScenarioRun`, `sessionsToRows`, `createSimPrisma`, `hashId`; `assertRunAbsent` and `insertRunRecord` as specified in Task 11.

**Produces:**
- `interface SimVisitRow { runId; visitId; sessionId; userHash; person: string; persona; level; dayType; activityLevel: number; date: string; tz; visitNo: number; startedAt: Date; endedAt: Date; scenarios: string }`
- `visitRows(run: ScenarioRun, salt): SimVisitRow[]`; `person` is an invented label such as `manager` or `worker 1 (newbie)`; `visitNo` counts per person and date; `startedAt`/`endedAt` are the visit's first and last event.
- `writeRunToDb(prisma, run, salt): Promise<void>`: starting world, `NavEvent` rows, run record, table `"SimVisit"` (`CREATE TABLE IF NOT EXISTS`), then the views.
- View `sim_events`: one row per event with `date, person, day_type, visit_no, scenarios, local_time, type, action, from_route, to_route, cache_state, run_id`; joins `NavEvent` to `SimVisit` on `sessionId` and time between `startedAt` and `endedAt`.
- View `sim_days`: one row per run, date and person with `day_type, activity_level, visits, session_ids, events, minutes, scenarios`.

`run` writes to the sim database unless `--no-db`. `person` and the other labels exist only in `SimVisit` and the views, never in `NavEvent`, and no predictor reads them.

- [ ] **Step 1: Failing tests:** one `SimVisitRow` per label; `userHash` and `sessionId` equal those on that visit's event rows; `visitNo` runs 1, 2, 3 per person; two visits on one open tab share `sessionId` and have non-overlapping time windows; no `SimVisit` field appears in the `NavEvent` rows; writing goes only through a client from `createSimPrisma`; a repeated run id is refused before anything is written.
- [ ] **Step 2:** `npx jest sim/db-output sim/db`. FAIL. **Step 3:** Implement; take column names from `prisma/schema.prisma`; timestamps are stored as UTC, so the views convert to `tz`. **Step 4:** PASS.
- [ ] **Step 5:** Owner applies migrations to the sim database, checking the output names `taskforge_sim`: `$env:DATABASE_URL = "<SIM_DATABASE_URL>"; npx prisma migrate deploy; Remove-Item Env:DATABASE_URL`.
- [ ] **Step 6:** Owner makes the eight runs, one date each: `monday` on 2026-12-07; `regular` on 2026-12-08; `meeting` on 2026-12-09; `light` on 2026-12-10; `friday` on 2026-12-11; `regular` with seeds 2, 3, 4 on 2026-12-15, 16, 17. For one run, check that the `sim_events` row count equals the lines in its `events.jsonl`.
- [ ] **Step 7:** Owner adds `taskforge_sim` in Metabase as a second database, with the same connection settings as the existing one, and opens `sim_days` and `sim_events`.
- [ ] **Step 8:** Commits: `feat(backend/sim): write scenario runs to the sim database`, `feat(backend/sim): add readable views for simulated days`.
