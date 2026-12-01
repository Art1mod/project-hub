import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { parseArgs } from 'util';
import { PrismaClient } from '@prisma/client';
import { SIM_ROOT } from './config';
import { createSimPrisma } from './db';
import { writeRunToDb } from './db-output';
import { configHash, loadConfig, ScenarioConfig } from './scenario/config';
import { runScenario } from './scheduler';
import { toStatRows } from './stats';
import { isWeekend } from './time';
import { runRows, writeTrace } from './trace';
import { hardChecks } from './validate/hard-checks';

export interface RunCommandDeps {
    salt: string;
    runsRoot?: string;
    log?: (msg: string) => void;
    /** The sim database; by default `createSimPrisma`, which refuses the main one. */
    openDb?: () => PrismaClient;
}

function currentCommit(): string {
    try {
        return execSync('git rev-parse --short HEAD', { cwd: SIM_ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
        return 'unknown';
    }
}

export const RUN_USAGE = 'usage: npm run sim -- run --scenario <file> [--date YYYY-MM-DD] [--day-type <name>] [--seed n] [--run <id>] [--reset] [--no-db]';

/** Gives everyone whose role has `dayType` that day type, on every weekday. */
function forceDayType(cfg: ScenarioConfig, dayType: string): ScenarioConfig {
    const forced = structuredClone(cfg);
    const valid = [...new Set([...Object.keys(cfg.dayTypes.manager.types), ...Object.keys(cfg.dayTypes.worker.types)])].sort();
    if (!valid.includes(dayType)) throw new Error(`unknown day type ${dayType}; valid: ${valid.join(', ')}`);
    for (const persona of ['manager', 'worker'] as const) {
        const days = forced.dayTypes[persona];
        if (!days.types[dayType]) continue;
        for (const weekday of Object.keys(days.byWeekday) as (keyof typeof days.byWeekday)[]) days.byWeekday[weekday] = { [dayType]: 1 };
    }
    forced.irregularity.dayTypeSwap = 0;
    return forced;
}

export async function runCommand(argv: string[], deps: RunCommandDeps): Promise<number> {
    const { values } = parseArgs({
        args: argv,
        options: {
            scenario: { type: 'string' }, date: { type: 'string' }, 'day-type': { type: 'string' }, seed: { type: 'string' },
            run: { type: 'string' }, reset: { type: 'boolean' }, 'no-db': { type: 'boolean' },
        },
    });
    if (!values.scenario) throw new Error(`--scenario is required. ${RUN_USAGE}`);
    const log = deps.log ?? console.log;

    let cfg = loadConfig(values.scenario);
    if (values.date !== undefined) {
        const parsed = new Date(`${values.date}T00:00:00Z`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date) || Number.isNaN(parsed.getTime())) {
            throw new Error(`--date must be a date as YYYY-MM-DD, not ${values.date}`);
        }
        cfg = { ...cfg, startDate: values.date };
    }
    if (values.seed !== undefined) {
        if (!/^\d+$/.test(values.seed)) throw new Error(`--seed must be a whole number, not ${values.seed}`);
        cfg = { ...cfg, seed: Number(values.seed) };
    }
    const dayType = values['day-type'];
    if (dayType !== undefined) {
        cfg = forceDayType(cfg, dayType);
        if (cfg.horizonDays === 1 && isWeekend(cfg.startDate)) {
            throw new Error(`${cfg.startDate} is a weekend day, which has no day type; choose a weekday with --date`);
        }
    }

    const runId = values.run ?? `${cfg.name}-${cfg.startDate}-${dayType ?? 'mixed'}-s${cfg.seed}`;
    // The id names a folder and is part of the simulated logins, which are lowercase. --reset finds a run's
    // users with a LIKE on that suffix, so "_" (any character there) and capitals (lowercased) are not allowed.
    if (!/^[a-z0-9-]+$/.test(runId)) throw new Error(`run id may hold only lowercase letters, digits and -, not ${runId}`);
    const dir = path.join(deps.runsRoot ?? path.join(SIM_ROOT, 'runs'), runId);
    const saved = path.join(dir, 'config.json');
    if (!values.reset && fs.existsSync(saved) && JSON.parse(fs.readFileSync(saved, 'utf8')).configHash !== configHash(cfg)) {
        throw new Error(`run ${runId} already exists with other settings; use another --run, or --reset to replace it`);
    }

    const run = runScenario(cfg, runId);
    writeTrace(dir, run, deps.salt);

    const checks = hardChecks(toStatRows(runRows(run, deps.salt)));
    const failed = checks.filter((c) => c.failures.length > 0);
    for (const c of failed) log(`FAILED ${c.name}: ${c.failures.length} (first: ${c.failures[0]})`);
    const events = run.sessions.reduce((n, s) => n + s.events.length, 0);
    log(`${runId}: ${run.visits.length} visits, ${run.sessions.length} sessions, ${events} events, ${failed.length === 0 ? 'all checks pass' : 'CHECKS FAILED'}`);
    if (values['no-db'] || failed.length > 0) {
        log(`written to ${dir} (nothing written to a database)`);
        return failed.length === 0 ? 0 : 1;
    }
    const prisma = (deps.openDb ?? createSimPrisma)();
    try {
        await writeRunToDb(prisma, run, deps.salt, { commit: currentCommit(), reset: values.reset });
    } finally {
        await prisma.$disconnect();
    }
    log(`written to the sim database and to ${dir}`);
    return 0;
}
