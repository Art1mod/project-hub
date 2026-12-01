import * as fs from 'fs';
import * as path from 'path';
import { Prisma, PrismaClient } from '@prisma/client';
import { hashId } from '../src/telemetry/nav-event-row';
import { insertRows } from './generate';
import { configHash } from './scenario/config';
import { ScenarioRun } from './scheduler';
import { personNames } from './timeline';
import { runRows } from './trace';

/**
 * One visit, with the invented names and labels that make a day readable. Kept in its own table,
 * never in NavEvent, and never read by a predictor.
 */
export interface SimVisitRow {
    runId: string;
    visitId: string;
    sessionId: string;
    userHash: string;
    person: string;
    persona: string;
    level: string;
    dayType: string;
    activityLevel: number;
    /** Local calendar date. */
    date: string;
    tz: string;
    /** 1, 2, 3 per person and date. */
    visitNo: number;
    /** First and last event of the visit. */
    startedAt: Date;
    endedAt: Date;
    scenarios: string;
    events: number;
}

export function visitRows(run: ScenarioRun, salt: string): SimVisitRow[] {
    const names = personNames(run.team);
    const users = new Map(run.team.users.map((u) => [u.id, u]));
    const sessions = new Map(run.sessions.map((s) => [s.sessionId, s]));
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: run.cfg.tz });
    const used = new Map<string, number>();
    const numbers = new Map<string, number>();

    // run.visits is in start order, so each tab's events are consumed visit after visit.
    return run.visits.map((v) => {
        const from = used.get(v.sessionId) ?? 0;
        used.set(v.sessionId, from + v.events);
        const own = sessions.get(v.sessionId)!.events.slice(from, from + v.events).map((e) => new Date(e.event.clientTs));
        const date = day.format(v.start);
        const key = `${v.personId}:${date}`;
        const visitNo = (numbers.get(key) ?? 0) + 1;
        numbers.set(key, visitNo);
        const user = users.get(v.personId)!;
        return {
            runId: run.runId, visitId: v.visitId, sessionId: v.sessionId, userHash: hashId(salt, 'user', v.personId),
            person: names.get(v.personId)!, persona: user.persona, level: user.level,
            dayType: v.dayType, activityLevel: v.activityLevel, date, tz: run.cfg.tz, visitNo,
            startedAt: own[0] ?? v.start, endedAt: own.at(-1) ?? v.end,
            scenarios: v.activities.map((a) => `${a.scenario}-${a.variant}`).join(' + '),
            events: own.length,
        };
    });
}

const TABLES = [
    `CREATE TABLE IF NOT EXISTS "SimRun" (
        "runId" text NOT NULL, "seed" integer NOT NULL, "configHash" text NOT NULL, "commit" text NOT NULL,
        "staleTimeMs" integer NOT NULL, "predictor" text NOT NULL, "policy" text NOT NULL,
        PRIMARY KEY ("runId", "staleTimeMs", "predictor", "policy"))`,
    `CREATE TABLE IF NOT EXISTS "SimVisit" (
        "runId" text NOT NULL, "visitId" text NOT NULL, "sessionId" text NOT NULL, "userHash" text NOT NULL,
        "person" text NOT NULL, "persona" text NOT NULL, "level" text NOT NULL, "dayType" text NOT NULL,
        "activityLevel" double precision NOT NULL, "date" date NOT NULL, "tz" text NOT NULL, "visitNo" integer NOT NULL,
        "startedAt" timestamp(3) NOT NULL, "endedAt" timestamp(3) NOT NULL, "scenarios" text NOT NULL, "events" integer NOT NULL,
        PRIMARY KEY ("runId", "visitId"))`,
];

const viewStatements = () => fs.readFileSync(path.join(__dirname, 'views.sql'), 'utf8')
    .replace(/^\s*--.*$/gm, '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);

type Tx = Prisma.TransactionClient;

const any = async (db: Tx | PrismaClient, sql: string, ...params: unknown[]) =>
    (await db.$queryRawUnsafe<unknown[]>(sql, ...params)).length > 0;

/** Removes everything an earlier run with this id wrote. */
async function deleteRun(tx: Tx, runId: string): Promise<void> {
    await tx.$executeRawUnsafe(`DELETE FROM "NavEvent" WHERE "sessionId" IN (SELECT "sessionId" FROM "SimVisit" WHERE "runId" = $1)`, runId);
    const users = await tx.user.findMany({
        where: { email: { endsWith: `.${runId.toLowerCase()}@sim.invalid` } },
        select: { id: true, memberships: { select: { organizationId: true } } },
    });
    // Organizations go first: their projects and tasks cascade, and tasks point at the users.
    await tx.organization.deleteMany({ where: { id: { in: [...new Set(users.flatMap((u) => u.memberships.map((m) => m.organizationId)))] } } });
    await tx.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await tx.$executeRawUnsafe(`DELETE FROM "SimVisit" WHERE "runId" = $1`, runId);
    await tx.$executeRawUnsafe(`DELETE FROM "SimRun" WHERE "runId" = $1`, runId);
}

async function insertVisit(tx: Tx, v: SimVisitRow): Promise<void> {
    // The columns hold UTC; converting in SQL keeps the machine's time zone out of it.
    await tx.$executeRawUnsafe(
        `INSERT INTO "SimVisit" ("runId", "visitId", "sessionId", "userHash", "person", "persona", "level", "dayType", "activityLevel", "date", "tz", "visitNo", "startedAt", "endedAt", "scenarios", "events")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::date, $11, $12, ($13::timestamptz AT TIME ZONE 'UTC'), ($14::timestamptz AT TIME ZONE 'UTC'), $15, $16)`,
        v.runId, v.visitId, v.sessionId, v.userHash, v.person, v.persona, v.level, v.dayType, v.activityLevel, v.date, v.tz, v.visitNo,
        v.startedAt.toISOString(), v.endedAt.toISOString(), v.scenarios, v.events,
    );
}

/**
 * Writes one run to the sim database in a single transaction: the starting world, the NavEvent rows,
 * the run record, the visit table and the views. `prisma` must come from `createSimPrisma`, which
 * refuses the main database.
 */
export async function writeRunToDb(
    prisma: PrismaClient, run: ScenarioRun, salt: string, opts: { commit: string; reset?: boolean },
): Promise<void> {
    const migrated = await any(prisma, `SELECT 1 FROM information_schema.columns WHERE table_name = 'NavEvent' AND column_name = 'origin'`);
    if (!migrated) throw new Error('the sim database is behind the schema; run `npx prisma migrate deploy` against SIM_DATABASE_URL first');

    await prisma.$transaction(async (tx) => {
        for (const statement of TABLES) await tx.$executeRawUnsafe(statement);
        if (opts.reset) await deleteRun(tx, run.runId);
        const orgIds = run.team.orgs.map((o) => o.id);
        if (await any(tx, `SELECT 1 FROM "SimRun" WHERE "runId" = $1 LIMIT 1`, run.runId)
            || (await tx.organization.count({ where: { id: { in: orgIds } } })) > 0) {
            throw new Error(`run ${run.runId} is already in the sim database; rerun with --reset to replace it`);
        }

        const { organizations, users, memberships, projects, tasks } = run.worldRows;
        await tx.organization.createMany({ data: organizations });
        await tx.user.createMany({ data: users });
        await tx.membership.createMany({ data: memberships });
        await tx.project.createMany({ data: projects });
        await tx.task.createMany({ data: tasks });
        await insertRows(tx as PrismaClient, runRows(run, salt));
        await tx.$executeRawUnsafe(
            `INSERT INTO "SimRun" ("runId", "seed", "configHash", "commit", "staleTimeMs", "predictor", "policy") VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            run.runId, run.cfg.seed, configHash(run.cfg), opts.commit, run.cfg.staleTimeMs, 'none', 'none',
        );
        for (const visit of visitRows(run, salt)) await insertVisit(tx, visit);
        for (const statement of viewStatements()) await tx.$executeRawUnsafe(statement);
    }, { timeout: 120_000 });
}
