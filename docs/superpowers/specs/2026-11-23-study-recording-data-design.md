# Study recording: test data and task sheets

Date: 2026-11-23 · Branch: `feat/study-recording-data` · Status: design, awaiting approval

## 1. Intent

Two real people (dolphin and penguin) will be recorded again, this time following a sheet of steps for their role. The result must be clean `real` telemetry in which every tracking point added by the telemetry extension is exercised. The same data and sheets are the base for the next phase of the thesis: scenarios per role (manager, worker), functional and non-functional requirements tied to those scenarios, and AI-generated logs (a 3-day simulation first).

## 2. Goals, non-goals, anti-goals

**Goals**
- Four organizations, seeded through the bulk endpoint, so each participant has an `ADMIN` org and a `MEMBER` org with identical starting data.
- Two printed sheets, one per role, with the steps in a shuffled but reproducible order.
- Every new tracking point reachable from the sheets (section 6).
- Everything regenerable from one seed.

**Non-goals (this phase)**
- Defining FR/NR, the role scenarios in general, or generating logs with AI. This design only prepares the data they will reuse.
- Changing application code.

**Anti-goals (failure even if it works)**
- Recording under `TELEMETRY_ORIGIN=pilot`, or mixing test clicks into `real` data.
- The two participants seeing or changing each other's data.
- A sheet step that is destructive in a way that breaks the next step or the second participant.
- Passwords or tokens stored in the repo.

## 3. Constraints found in the code

- `POST /organizations/bulk` makes the caller the `OWNER`. Listed members can only be `ADMIN` or `MEMBER`, must already be registered, and the call needs `STUDY_MODE=true`.
- A task can only be assigned to the caller or to a listed member.
- Limits per request: 5 organizations, 20 members and 20 projects per organization, 100 tasks per project, 500 tasks in total.
- The task table pages at 10, and the Needs attention modal pages at 10, so paging needs more than 10 tasks, and more than 10 urgent or high unfinished tasks.
- `OWNER`/`ADMIN` can create projects and see Invitations and Members actions. `MEMBER` cannot.
- New events carry the origin of the backend that receives them (`TELEMETRY_ORIGIN`), and `schemaVersion = 2`.

## 4. Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | Two shared organizations, roles swapped between the participants | Looks like a real team. The second session starts from changed data, so recordings are not comparable. | Rejected |
| **B** | **A separate copy for each participant: four organizations with identical data** | Identical starting state, can run at the same time. Twice the data, and participants never meet. | **Chosen** |

## 5. Layout

Tiger owns all four organizations and sends the bulk request. Koala, fox and eagle fill the teams. Type A is the admin-role org and type B the member-role org.

| Organization | Participant's role | Other members |
|---|---|---|
| A1 (dolphin) | dolphin `ADMIN` | koala `ADMIN`, fox `MEMBER`, eagle `MEMBER` |
| B1 (dolphin) | dolphin `MEMBER` | koala `ADMIN`, fox `MEMBER`, eagle `MEMBER` |
| A2 (penguin) | penguin `ADMIN` | koala `ADMIN`, fox `MEMBER`, eagle `MEMBER` |
| B2 (penguin) | penguin `MEMBER` | koala `ADMIN`, fox `MEMBER`, eagle `MEMBER` |

Session order is counterbalanced: dolphin does A then B, penguin does B then A. Each participant can switch between their two organizations, which gives the `org_switch` step.

## 6. Data

Same content in every type A org and in every type B org (calls marked as mine in section 9).

- **Type A (admin):** three projects, about 30 tasks in total, one project with more than 10 tasks. At least 12 tasks are urgent or high and unfinished, so the Needs attention modal pages. A mix of statuses and priorities, assigned across tiger, koala, fox, eagle and the participant, a few unassigned.
- **Type B (member):** three projects, about 30 tasks, one project over 10 tasks. About 8 tasks assigned to the participant, in different statuses, and enough urgent or high tasks (at least 11) for the modal to page.
- Task and project titles are plausible work items, and contain no personal data.

## 7. The sheets

Two sheets, 8 to 10 steps each, every step one short instruction. Each step is tagged for the researcher with the tracking point it exercises. The order of the steps is shuffled with a fixed seed, so the printed sheet is reproducible. Steps that depend on another step are kept in order.

| Admin sheet (type A) | Tracking point |
|---|---|
| Open the dashboard, pick one project, then all projects | `project_filter_change` |
| Open Needs attention, show all, go to the next page, open one task from the list | `attention_modal_*`, `entity_open` |
| Sort a project's tasks by priority, then by status | `sort_change` |
| Reassign one task to another member | `task_update` (assignee) |
| Create a project and one task in it | `project_create`, `task_create` |
| Invite one person as member | `invitation_create` |
| Go to the other organization and back | `org_switch` |
| Rename the organization | `org_update` |

| Member sheet (type B) | Tracking point |
|---|---|
| Open your tasks and change the status of two of them | `task_update` (status) |
| Change a priority | `task_update` (priority) |
| Open a task and attach a file | `attachment_upload` |
| Open Needs attention, click a row | `attention_row` trigger |
| Page through a task table, then use the browser back button | `pagination`, `browser_history` |
| Sort by status | `sort_change` |
| Go to the other organization and back | `org_switch` |
| Create a task | `task_create` |

Not on any sheet: deleting an organization or a project, and removing a member. They destroy data, and the second step of a recording depends on that data.

## 8. Outputs and how they are made

- `study/generate-study-data.mjs`: from a seed, writes the bulk request body (`study/seed/orgs.bulk.json`) and both sheets (`study/sheets/admin-sheet.md`, `study/sheets/member-sheet.md`) plus the counterbalanced order (`study/sheets/order.md`). No network access, no database access, no passwords.
- Running the request is a manual step: send `orgs.bulk.json` from Postman, logged in as tiger, to the backend started with `STUDY_MODE=true` and `TELEMETRY_ORIGIN=real`.
- Before running it: check that all six users are registered, and take a database backup.

## 9. Calls I made (mark any you disagree with)

- Sheets are in English, because the app's interface is in English. A Czech translation can follow.
- All four organizations have the same names, because the participants never share an organization. The script prints which id belongs to whom.
- The shuffle is seeded, and dependent steps stay in order, so the result is reproducible.
- The script produces files only. Sending them is manual, so it never needs a password.
- The files live under `study/` in the repo. The users are test accounts and the data contains no personal information.

## 10. Left to the builder

- Exact titles and descriptions of the tasks and projects.
- Wording of each step.
- The seed value and the shuffle implementation.
