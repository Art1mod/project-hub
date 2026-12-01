import 'reflect-metadata'; // the DTO module's class-validator decorators need it
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { visitRows, writeRunToDb } from './db-output';
import { loadConfig } from './scenario/config';
import { runScenario } from './scheduler';
import { runRows } from './trace';

const cfg = loadConfig(path.join(__dirname, 'scenarios', 'day.json'));
const SALT = 's'.repeat(32);
const run = runScenario(cfg, 'db-1');
const events = runRows(run, SALT);
const visits = visitRows(run, SALT);

/** Records every write; answers reads as an empty, migrated sim database would unless told otherwise. */
function fakeDb(opts: { existingRun?: boolean; migrated?: boolean } = {}) {
    const writes: string[] = [];
    const created: Record<string, number> = {};
    const many = (model: string) => ({
        createMany: async ({ data }: { data: unknown[] }) => {
            writes.push(`create ${model}`);
            created[model] = (created[model] ?? 0) + data.length;
            return { count: data.length };
        },
        count: async () => 0,
        findMany: async () => [],
        deleteMany: async () => { writes.push(`delete ${model}`); return { count: 0 }; },
    });
    const client = {
        organization: many('organization'), user: many('user'), membership: many('membership'),
        project: many('project'), task: many('task'), navEvent: many('navEvent'),
        $queryRawUnsafe: async (sql: string) => {
            if (sql.includes('information_schema')) return opts.migrated === false ? [] : [{ ok: 1 }];
            return opts.existingRun ? [{ ok: 1 }] : [];
        },
        $executeRawUnsafe: async (sql: string) => {
            writes.push(sql.trim().split(/\s+/).slice(0, 6).join(' '));
            return 1;
        },
        $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(client),
    };
    return { prisma: client as unknown as PrismaClient, writes, created };
}

describe('visitRows', () => {
    it('describes every visit with an invented person name', () => {
        expect(visits).toHaveLength(run.visits.length);
        expect(new Set(visits.map((v) => v.person))).toEqual(new Set([
            'manager', 'worker 1 (newbie)', 'worker 2 (newbie)', 'worker 3 (good)', 'worker 4 (good)', 'worker 5 (experienced)',
        ]));
        for (const v of visits) {
            expect(v).toMatchObject({ runId: 'db-1', date: cfg.startDate, tz: cfg.tz });
            expect(v.scenarios).toMatch(/^S-\w\w-\d( \+ S-\w\w-\d)*$/);
        }
    });

    it('numbers each person\'s visits per day', () => {
        for (const person of new Set(visits.map((v) => v.person))) {
            const own = visits.filter((v) => v.person === person).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
            expect(own.map((v) => v.visitNo)).toEqual(own.map((_, i) => i + 1));
        }
    });

    it('covers exactly the visit\'s own events, matching their session and user hashes', () => {
        let matched = 0;
        for (const v of visits) {
            const own = events.filter((e) => e.sessionId === v.sessionId && e.clientTs >= v.startedAt && e.clientTs <= v.endedAt);
            expect(own).toHaveLength(v.events);
            for (const e of own) expect(e.userHash).toBe(v.userHash);
            matched += own.length;
        }
        expect(matched).toBe(events.length);
    });

    it('keeps visits that share a tab apart in time', () => {
        const shared = visits.filter((v) => visits.some((o) => o !== v && o.sessionId === v.sessionId));
        expect(shared.length).toBeGreaterThan(0);
        for (const a of shared) {
            for (const b of shared.filter((x) => x !== a && x.sessionId === a.sessionId)) {
                expect(a.endedAt < b.startedAt || b.endedAt < a.startedAt).toBe(true);
            }
        }
    });

    it('puts none of its labels into the NavEvent rows', () => {
        for (const e of events) {
            for (const field of ['runId', 'visitId', 'person', 'persona', 'level', 'dayType', 'scenarios']) expect(e).not.toHaveProperty(field);
        }
    });
});

describe('writeRunToDb', () => {
    const record = { commit: 'abc1234' };

    it('writes the starting world, the events, the run record, the visits and the views', async () => {
        const db = fakeDb();
        await writeRunToDb(db.prisma, run, SALT, record);
        expect(db.created).toMatchObject({ organization: 3, user: 6, membership: 18, project: 12, navEvent: events.length });
        expect(db.created.task).toBe(run.worldRows.tasks.length);
        expect(db.writes.filter((w) => w.startsWith('INSERT INTO "SimVisit"'))).toHaveLength(visits.length);
        expect(db.writes.filter((w) => w.startsWith('INSERT INTO "SimRun"'))).toHaveLength(1);
        expect(db.writes.filter((w) => w.startsWith('CREATE OR REPLACE VIEW'))).toHaveLength(2);
        expect(db.writes.filter((w) => w.startsWith('DROP VIEW IF EXISTS'))).toHaveLength(2);
    });

    it('refuses a run id that is already there, before writing any data', async () => {
        const db = fakeDb({ existingRun: true });
        await expect(writeRunToDb(db.prisma, run, SALT, record)).rejects.toThrow(/db-1.*--reset/);
        expect(db.writes.filter((w) => /^(create|delete|INSERT)/.test(w))).toEqual([]);
    });

    it('replaces an existing run when asked to', async () => {
        const db = fakeDb();
        await writeRunToDb(db.prisma, run, SALT, { ...record, reset: true });
        expect(db.writes.some((w) => w.startsWith('DELETE FROM "SimVisit"'))).toBe(true);
        expect(db.created.navEvent).toBe(events.length);
    });

    it('asks for the migrations when the database is behind', async () => {
        const db = fakeDb({ migrated: false });
        await expect(writeRunToDb(db.prisma, run, SALT, record)).rejects.toThrow(/prisma migrate deploy/);
        expect(db.writes).toEqual([]);
    });
});

describe('views.sql', () => {
    const sql = fs.readFileSync(path.join(__dirname, 'views.sql'), 'utf8');

    it('defines the two views over this run\'s own tables, converting to local time', () => {
        expect(sql).toContain('CREATE OR REPLACE VIEW sim_events');
        expect(sql).toContain('CREATE OR REPLACE VIEW sim_days');
        expect(sql).toContain(`AT TIME ZONE 'UTC'`);
        expect(sql).toContain('"SimVisit"');
        expect(sql).toContain('v."persona"');
        expect(sql).not.toContain('AS role');
    });

    it('shows every NavEvent column in sim_events', () => {
        const columns = ['id', 'sessionId', 'userHash', 'tenantHash', 'role', 'variant', 'type', 'fromRoute', 'toRoute', 'entityType',
            'entityHash', 'dwellMs', 'latencyMs', 'clientTs', 'createdAt', 'page', 'bytes', 'cacheState', 'action', 'trigger',
            'position', 'origin', 'schemaVersion', 'detail'];
        const view = sql.slice(sql.indexOf('CREATE OR REPLACE VIEW sim_events'), sql.indexOf('CREATE OR REPLACE VIEW sim_days'));
        for (const c of columns) expect(view).toContain(`n."${c}"`);
    });
});
