# Requirements and role scenarios (draft)

Status: draft, updated 2026-12-01. What is stated as fact describes the app today, from the code. **(assumption)** marks a value or behavior chosen without data. **(proposed)** marks a new item. Decisions already taken are in section 9.

## 1. Purpose

Project Hub is the testbed for a thesis on behavior-driven prefetching and client-side caching in a multi-tenant SaaS app. This document does three things:

1. Lists what the app must do (functional requirements, FR) and how well (non-functional requirements, NFR).
2. Describes who uses it and how (two personas and their scenarios).
3. Ties each scenario to the requirements it exercises, so that real sessions, the study sheets and the simulation (one day, one week and one month) all draw on the same source.

## 2. Terms

- **Baseline:** the simulated traces replayed with prefetching off (the `control` variant), at a stated `staleTime`. It is the "before" picture. A claim such as "prefetching saves X" only means something against it. The four real sessions were guided and only calibrate and sanity-check.
- **Guided (semi-natural) session:** the sheet gives the tasks and their order; how each is carried out is the participant's own. Timing is usable; the navigation order is not typical.
- **Prefetch:** loading data before the user asks for it, based on a guess of where they go next.
- **Cache outcomes (proposed),** one for every cache lookup:
  - `fresh_hit`: the data is in the cache and not stale. It is shown and nothing is requested.
  - `stale_hit`: the data is in the cache but older than `staleTime`, or invalidated. It is shown at once and refetched in the background.
  - `miss`: there is no data. The user waits for the request.
  - The app records `hit`, `stale` or `miss`. At `staleTime` 0, which all real sessions used, both `hit` and `stale` are read as `stale_hit`. This reading comes from the TanStack Query source and is to be confirmed by a test.
- **Outdated (proposed):** recorded for every lookup, alongside the outcome. The data shown had been changed by someone since it was fetched. A `fresh_hit` can be outdated, so this is the cost of a longer `staleTime`.
- **Extra requests:** `(requests with prefetch − requests without prefetch) ÷ requests without prefetch`, counted over the same sessions at the same `staleTime`. It includes every prefetch request, used or not, and every refetch of prefetched data that went stale before use.
- **Extra bytes:** the same ratio, in bytes transferred instead of requests.
- **Hit-rate/waste curve:** for each setting of how aggressively the prefetcher guesses, the `fresh_hit` rate (what is gained) plotted against the share of wasted prefetches (what it costs). The **knee** is the setting after which a little more waste buys much less hit rate. The final prefetch budget is read from it.

## 3. Personas

The tenant is the organization. A user holds one role per organization, and can hold different roles in different organizations.

| Persona | Organization role | What the role may do (from the code) | Typical goal (assumption) |
|---|---|---|---|
| **Manager** | `OWNER` or `ADMIN` | Create, rename and delete projects; see Invitations and invite or cancel; remove members (an admin only removes members); rename the organization. Only the `OWNER` can delete the organization. | Keep the team on track: see workload and urgent items, assign work, grow the team. |
| **Worker** | `MEMBER` | Work on tasks (view, update status, priority and assignee, attach files, create tasks); see Members and Settings read-only. Cannot create projects or see Invitations. A file can be deleted only by its uploader or a manager. | Get their own tasks done: find what is theirs and what is urgent, update it, attach evidence. |

**Simulated team (proposed).** 1 manager and 5 workers (2 newbie, 2 good, 1 experienced), configurable. The same six people belong to 3 organizations. The manager is `OWNER` in one and `ADMIN` in the others. Workers are `MEMBER` in all of them. The manager's experience level is good (configurable).

**Experience levels (proposed, values are assumptions kept in config).** Newbie, good, experienced. Each is a named set of: sessions per day, actions per session, how long a session lasts (a newbie takes longer over the same work, an experienced person less; sessions per day and actions are the same at every level), dwell time per page (a distribution), backtrack and wrong-click rate, breadth of pages visited, use of sort, the dashboard project filter, pagination and the side panel, use of direct links, and hover behavior. A newbie drifts toward "good" after a configurable number of sessions; the first 2 to 3 sessions may be flagged.

**Sessions per day (proposed).** A worker has about 3 to 6, a manager about 4 to 8 with more dashboard checks. Start times cluster (morning, before lunch, after lunch, end of day) with jitter. Session length is skewed: most are short, a few are long.

## 4. Functional requirements

All are implemented. "Events" are what the telemetry records (see `docs/telemetry.md`).

| ID | Requirement | Roles | Events |
|---|---|---|---|
| FR-01 | The dashboard shows workload (to do, in progress, done) for all projects or one project, and remembers the choice per organization. | all | `project_filter_change`, `page_ready` |
| FR-02 | The dashboard lists the open urgent and high-priority tasks (6 shown) and a full list that pages 10 at a time. | all | `attention_modal_*`, `link_hover` (with `position`), `entity_open` |
| FR-03 | Projects are listed per organization. | all (create form: manager) | `route_change`, `link_hover` |
| FR-04 | A project's tasks appear in a table, 10 per page, sortable by status and priority. | all | `page_change`, `sort_change` |
| FR-05 | A task can be opened and edited (status, priority, assignee, title, description). | all | `entity_open`, `task_update` (with `field`) |
| FR-06 | A task can be created. | all | `task_create` |
| FR-07 | Files (images and PDFs, up to 10 MB, 10 per task) can be attached and removed. | all | `attachment_upload`, `attachment_delete` |
| FR-08 | A project can be created, renamed and deleted. | manager | `project_create`, `project_update`, `project_delete` |
| FR-09 | The member list shows each person's role. A manager can remove members. | all (remove: manager) | `route_change`, `member_remove` |
| FR-10 | A manager can invite people by email and role. An invitation expires after 7 days and can be cancelled. | manager | `invitation_create`, `invitation_cancel` |
| FR-11 | An organization can be created, renamed and, by its owner, deleted. | create: all; rename: manager; delete: owner | `org_create`, `org_update`, `org_delete` |
| FR-12 | A user can switch between their organizations and sees only that organization's data. | all | `org_switch` |

## 5. Non-functional requirements

Performance targets are **relative to the baseline**, because latencies measured on a local machine are too small for absolute limits to mean anything, and the thesis claim is a comparison. Numbers that already exist in the code are stated as facts.

| ID | Requirement | How it is measured | Target |
|---|---|---|---|
| NFR-01 | **Responsiveness.** A page shows its main data quickly after navigation. | `page_ready.latencyMs`, split by cache outcome | Median per route over all navigations in the same replayed traces is lower than the baseline. Prefetched navigations are also reported. Report the change with an interval. |
| NFR-02 | **Cache effectiveness.** Revisited data is served from the client cache. | Share of lookups that are `fresh_hit`, with `stale_hit` and `miss` reported | Higher than the baseline at the same `staleTime`. |
| NFR-03 | **Prefetch cost.** Prefetching does not waste requests or bandwidth. | `prefetch_issued` without `prefetch_used`; `bytes` of prefetch requests | Provisional budget: at most **30% extra requests** and **25% extra bytes** versus no prefetching (defined in section 2). Final values are set after the baseline is measured (see decision 1). Needs the prefetch engine (not built). |
| NFR-04 | **No regression.** No kind of navigation becomes slower than the baseline. | `page_ready.latencyMs` per route, both variants | No route's median is worse than the baseline by more than measurement noise (the intervals overlap, or the prefetch median is lower). |
| NFR-05 | **Privacy.** Telemetry stores only enums, bounded numbers, route patterns and hashed IDs, never free text. | Server allowlist in `detail-schema.ts` | Met. |
| NFR-06 | **Tenant isolation.** A user sees and changes only their organizations' data. | Membership checks in every service method | Met (application level, no row-level security). |
| NFR-07 | **Telemetry is harmless.** A telemetry failure must not affect the app. | Best-effort sink, queue capped at 200 events | Met. |
| NFR-08 | **Load limits.** The API limits request rates. | Global 120 requests/min; telemetry 30 batches/min per user, 50 events per batch | Met (fixed in code). |
| NFR-09 | **Data separation.** Test, trial and simulated data never mix with study data. | `origin` (`real`, `pilot`, `synthetic`), set by the server | Met. |
| NFR-10 | **Reproducibility.** The same seed and config (plus saved plans, if AI is used) give identical rows. | Re-run and compare | Seed and config are stored with each run. |
| NFR-11 (proposed) | **Comparability.** The same event and cache-outcome definitions apply with and without prefetching. | One definition list used by both runs | Identical. |
| NFR-12 (proposed) | **Run traceability.** Every run records what produced it. | Seed, config, `staleTime`, predictor, policy and app version per run | Complete for every run. |
| NFR-13 (proposed) | **Freshness.** The cost of keeping data longer is visible. | Share of lookups that showed outdated data | Reported for every `staleTime`; no limit set. |

## 6. Scenarios

A scenario is an activity for a persona, built only from the requirements above. A session draws on one or more of them; a scenario has no duration of its own. **Weights are assumptions, stated in config.** All four real sessions were guided and inform timing only.

| ID | Persona | Activity | Covers | NFRs that matter |
|---|---|---|---|---|
| **S-M1** | Manager | **Morning check-in.** Open the dashboard, look at workload, look at one project, scan Needs attention, maybe open one task. | FR-01, 02, 05 | NFR-01, 02 (the dashboard is the entry page) |
| **S-M2** | Manager | **Triage and assign.** Open the full attention list, page through it, open tasks, reassign owners, change priorities. | FR-01, 02, 03, 04, 05 | NFR-01, 02 |
| **S-M3** | Manager | **Set up the team.** Create a project and tasks, invite a new member, check the members list, rename the organization. | FR-03, 06, 08, 09, 10, 11 | NFR-06 |
| **S-W1** | Worker | **Daily task updates.** Open the project, find their own tasks, move them to in progress and done, raise a priority. | FR-02, 03, 04, 05 | NFR-01, 02 |
| **S-W2** | Worker | **Find what is urgent.** Check Needs attention, open a task, attach a file as evidence, sort the table. | FR-02, 03, 04, 05, 07 | NFR-01 |
| **S-W3** | Worker | **Browse the backlog.** Page through task tables with little editing. | FR-03, 04, 05 | NFR-02 (many page changes) |
| **S-X1** | Both | **Work across organizations.** Switch between the team's organizations during normal work. Each user keeps one persona. | FR-12 | NFR-02, 06 (the first visit to each organization is a miss) |
| **S-Q1** (proposed) | Both | **Quick check.** Look at one thing and leave, in under a minute. | FR-01, 02, 03, 04 | NFR-01, 02, 13 (short returns show whether kept data helps or is outdated) |

### Variants (proposed)

Each scenario has variants, so generated sessions do not all look alike. A variant differs in where the user goes, how long it takes or what data it changes. Config sets how often each is picked, and noise on top (targets, dwell times, mistakes) makes two runs of the same variant differ.

| Scenario | Variant -1 | Variant -2 | Variant -3 |
|---|---|---|---|
| S-M1 check-in | Glance: hover the cards, leave | Filter to one project, open it | Open an urgent row and its task, go back |
| S-M2 triage | "Show all", page through, reassign | One project, sort by priority, reassign several | Filter the dashboard, change priorities |
| S-M3 set up | New project and its tasks | Members, then invite someone | Rename the organization, check members |
| S-W1 updates | Open a project, mark a task done | Enter from an urgent row, change its status | Page the table, edit statuses in the rows |
| S-W2 urgent | Urgent row, open the task, attach a file | "Show all", page, open one | Open a project, sort by priority, open the top task |
| S-W3 backlog | Page forward through one project | Sort by status, then page | Jump between two projects |
| S-X1 organizations | Switch, glance, switch back | Switch and keep working there | |
| S-Q1 quick check | Glance at the dashboard | Look over the urgent items | Open one project, look at its tasks |

A variant is named by its scenario and number, for example S-W2-1.

The study sheets (`study/sheets/dolphin.md` and `penguin.md`) are guided sessions with two roles across two organizations, made of steps from S-M2, S-M3, S-W1 and S-W2. They are not simulated.

## 6a. Day types and irregularity (proposed)

All values here are config, and starting values are assumptions.

**Day types.** Chosen per person per day with weekday-dependent probabilities.

| Persona | Day types |
|---|---|
| Worker | regular; Friday (wrap-up, status updates); meeting day (short sessions around meetings); light day (one quick session) |
| Manager | regular; meeting day; Friday (review); Monday (planning and assigning) |

There is no onboarding day type: newbie behavior covers it. Managers have a month-end review spike.

**Irregularity**, about 10 to 15% overall, applied per day:

| What | Rate |
|---|---|
| Skipped session | about 5% |
| Extra unplanned session | about 5% |
| Time shift of the whole day plan | up to 30 to 60 minutes |
| Off-script navigation inside a session | 10 to 15% of actions |
| Day-type swap | about 5% |
| Absence day | about 2 to 3% |

Each user also has persistent habits (for example, consistently early) on top of daily noise.

### Day activity level (proposed)

Some days are busier than others. Each person-day gets an activity level: the day type's factor **(assumption)**, times a random factor between 0.75 and 1.25.

| Persona | Day type and factor |
|---|---|
| Worker | regular 1.0; Friday 0.8; meeting 0.7; light: always one short session |
| Manager | Monday 1.3; Friday (review) 1.1; regular 1.0; meeting 0.7 |

Setting up the team (S-M3) happens at most once a day.

The level scales the number of sessions and quick checks (at least one on a working day) and the actions in each session. Busy days may go above the usual counts below; the daily time limit and the break between sessions still hold.

### Daily time and sessions (proposed)

People do not use the app all day. The usual limits:

| Setting | Value |
|---|---|
| Working hours | 08:00 to 18:00 on weekdays |
| Session start clusters | about 09:00, 11:30, 13:30 and 17:00, with jitter |
| Session length | typically 3 minutes, 9 in 10 under 10, at most 30 |
| Time in the app per person per day | at most 45 minutes for a worker, 60 for a manager |
| Break between a person's sessions | at least 10 minutes |
| Weekends | about 15% of a weekday's activity, short checks only |

**Quick checks** come on top of the 3 to 8 longer sessions. A person opens the app, looks at one thing and leaves (scenario S-Q1).

| Setting | Value |
|---|---|
| Quick checks per working day | 1 to 3 for a worker, 2 to 4 for a manager |
| Length | 15 to 60 seconds |
| When | any time in working hours, including between the clusters |
| Tab already open | about half return to a tab left open; the rest open the app fresh, with an empty cache |

They count toward the daily time limit, and the 10-minute break applies to them too.

A tab left open counts as hidden time, not as time in the app. It does not use up the daily limit, but cached data ages during it.

Rarely, a limit is broken on purpose. These variations follow from the seed, like everything else:

| Rare variation | How often |
|---|---|
| A long session, up to 60 minutes | about 2% of sessions |
| Work outside working hours (early or evening) | about 3% of person-days |
| A busy day, up to 1.5 times the daily limit | about 3% of person-days |
| A longer weekend visit | about 2% of weekend person-days |

## 7. Traceability: which scenario exercises which requirement

| FR | S-M1 | S-M2 | S-M3 | S-W1 | S-W2 | S-W3 | S-X1 | S-Q1 |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| FR-01 dashboard workload | x | x | | | | | | x |
| FR-02 needs attention | x | x | | x | x | | | x |
| FR-03 projects list | | x | x | x | x | x | | x |
| FR-04 task table | | x | | x | x | x | | x |
| FR-05 edit task | x | x | | x | x | x | | |
| FR-06 create task | | | x | | | | | |
| FR-07 attachments | | | | | x | | | |
| FR-08 manage projects | | | x | | | | | |
| FR-09 members | | | x | | | | | |
| FR-10 invitations | | | x | | | | | |
| FR-11 organization | | | x | | | | | |
| FR-12 org switch | | | | | | | x | |

FR-11 is covered for renaming only. No scenario creates or deletes an organization.

## 8. How this feeds the simulation (proposal)

- The scenarios become a **library**: for each persona, activities with weights per day type. Every simulated session traces back to a requirement. The role of the AI planner is decided in the design.
- The FR list gives the **step vocabulary**, matching the simulator's list of steps.
- **Simulated users are passive: their behavior does not depend on how fast a page loads.** The same sessions can then be replayed under different prefetch policies and compared fairly. A patience model (users leaving or retrying on slow pages) is not part of the first version. It could be added later as a clearly labelled sensitivity experiment.
- **Predictors and cache policies are trained and tested on separate simulated runs, and checked across varied behavior settings. Results describe simulated behavior, not real users.** Real sessions are used to tune timing and to check the shape of the output.
- **The hit-rate/waste curve and the prefetch budget are computed offline,** by replaying the simulated test runs through a model of the client cache (to be checked against the recorded cache states) under different prefetch settings. This does not need a prefetch engine in the app.
- Guided sessions calibrate app-level numbers (page load times, cache states, hover timing). Navigation patterns and scenario weights are assumptions, stated in config.

## 9. Decisions

| # | Question | Decision |
|---|---|---|
| 1 | Targets for NFR-01 to 03 | Relative to the baseline, with a no-regression guardrail (NFR-04). The prefetch budget is provisional (at most 30% extra requests and 25% extra bytes versus no prefetching). Final values are set at the knee of the hit-rate/waste curve once the baseline is measured. |
| 2 | Number of personas | Two: manager (`OWNER` and `ADMIN`) and worker (`MEMBER`). |
| 3 | Source of scenario weights | Assumed values in config; timing checked against the four guided sessions. |
| 4 | Patience model | Not in the first version. Simulated users are passive. |
| 5 | More real sessions | None. Real-user evaluation is out of scope. |
| 6 | Team and organizations | One team across several organizations (default 3). |
| 7 | `staleTime` in comparisons | Today's value, 0, is reported. Prefetch on and off are compared at each swept value. |
