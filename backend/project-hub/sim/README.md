# Simulated telemetry

Generates realistic `NavEvent` rows from AI-planned simulated users into a **separate** database,
`taskforge_sim`, for Metabase dashboards. Design: `docs/superpowers/specs/2026-11-15-ai-simulated-telemetry-design.md`.

The real `taskforge` database is never written. The CLI refuses to run if `SIM_DATABASE_URL`
points at the same database as `DATABASE_URL`.

## One-time setup

1. Create the sim database on the existing Postgres container:

   ```bash
   docker exec taskforge_postgres createdb -U postgres taskforge_sim
   ```

2. Add to `backend/project-hub/.env`:

   ```
   SIM_DATABASE_URL="postgresql://postgres:<password>@localhost:5432/taskforge_sim"
   ```

3. Apply the app's migrations to it (from `backend/project-hub`):

   ```bash
   DATABASE_URL="$SIM_DATABASE_URL" npx prisma migrate deploy
   ```

4. In Metabase (http://localhost:3001): Admin → Databases → Add database → PostgreSQL,
   host `postgres` (the compose service name), port `5432`, database `taskforge_sim`.
   Keep it separate from the real `taskforge` data source.

5. Claude API credentials, only needed for `--ai anthropic`: either `ANTHROPIC_API_KEY` in the
   environment or `ant auth login`.

`TELEMETRY_SALT` (at least 32 characters) is read from `.env`, the same way the backend reads it.

## Running

All commands run from `backend/project-hub`.

```bash
# once: snapshot the two real sessions from Metabase (used by the report)
npm run sim -- fetch-ground-truth

# offline dry run: no API calls, deterministic stub plans
npm run sim -- all --ai stub --run dry-stub --reset

# the real 3-day trial (Claude Sonnet 5.5 via the Batch API; ends yesterday by default)
npm run sim -- all --run trial-2026-11-14 --end 2026-11-14 --seed 42 --reset

# re-check a run from what is in the database
npm run sim -- validate --run trial-2026-11-14 --end 2026-11-14 --seed 42
```

Options: `--days` (default 3), `--end` (last day, default yesterday), `--seed` (default 42), `--tz`
(default this machine's), `--run` (run folder name), `--reset` (replace earlier simulated data in
`taskforge_sim`), `--replan` (ask the AI again instead of reusing saved worlds/plans), `--ai anthropic|stub`.

Stages `world` and `plan` run only the AI parts. Everything lands in `sim/runs/<run>/`: `config.json`,
`world/`, `plans/`, `manifest.json` (what `--reset` deletes) and `report.md`. A rerun with the same
seed reuses the saved worlds and plans, makes no API calls, and writes identical rows.

## Scenario runs (one simulated day)

A team of one manager and five workers, driven by `sim/scenarios/day.json`. No AI calls. Design:
`docs/superpowers/specs/2026-12-01-usage-simulation-design.md`.

```bash
npm run sim -- run --scenario sim/scenarios/day.json
npm run sim -- run --scenario sim/scenarios/day.json --date 2026-12-11 --day-type friday --seed 2
```

`--day-type` forces `monday`, `regular`, `meeting`, `light` or `friday` for everyone whose role has it.
Each run is written to `sim/runs/<name>-<date>-<day type>-s<seed>/`:

| File | Content |
|---|---|
| `timeline.md` | each person's day, readable |
| `events.jsonl` | the events, as `NavEvent` rows with `origin = synthetic` |
| `labels.jsonl` | scenario, variant, day type and level per visit |
| `world.json` | the organizations, projects and tasks before the day started |
| `config.json` | the settings used, with their hash |

The same settings, run id and `TELEMETRY_SALT` give identical files.

The run is also written to `taskforge_sim` (`SIM_DATABASE_URL`) unless `--no-db` is given; `--reset`
replaces an earlier run with the same id. Apply the migrations there first (PowerShell, from
`backend/project-hub`; check that the output names `taskforge_sim`):

```powershell
$env:DATABASE_URL = "<SIM_DATABASE_URL>"; npx prisma migrate deploy; Remove-Item Env:DATABASE_URL
```

In Metabase, open the views of that database and filter by `date` and `person`:

| View | One row per |
|---|---|
| `sim_days` | person and day |
| `sim_events` | event; sort by `local_time` |

Person names such as `worker 1 (newbie)` are invented and live only in the `SimVisit` table.


## Usage analysis

Reads run folders in `sim/runs/` (no database) and answers which pages to prefetch, what comes next, how sure to be, whether hover is a good trigger, which project, the time to the next page, and whether it holds.

```bash
npm run sim -- analyze
npm run sim -- analyze --runs week-2026-12-07-mixed --train 1-5 --validate 6-7 --test 8-10
```

- Runs are read from `<prefix>-s<seed>` folders (default prefix `week-2026-12-07-mixed`). Seeds learn (`--train`), choose the threshold (`--validate`) and are reported (`--test`); the sets must not overlap.
- Single-day runs (folders starting `day-`) are an extra test, grouped by day type.
- Output goes to `sim/runs/analysis-<prefix>/` (or `--out`): `report.md` and `transitions.csv`. They hold counts, shares and route patterns only. The same folders give the same files.
- Predictors see only route changes and hovers (`sim/predict/types.ts`); labels such as day type only group the results.
