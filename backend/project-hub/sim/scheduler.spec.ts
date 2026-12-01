import 'reflect-metadata'; // the DTO module's class-validator decorators need it
import * as path from 'path';
import { sessionsToRows } from './generate';
import { createRng } from './rng';
import { loadConfig, ScenarioConfig } from './scenario/config';
import { interleave, runScenario } from './scheduler';
import { toStatRows } from './stats';
import { hardChecks } from './validate/hard-checks';

const cfg = loadConfig(path.join(__dirname, 'scenarios', 'day.json'));
const run = runScenario(cfg, 'day-1');
const times = (s: (typeof run.sessions)[number]) => s.events.map((e) => Date.parse(e.event.clientTs));
const localDate = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: cfg.tz }).format(d);

describe('interleave', () => {
    const log: string[] = [];
    function* walker(name: string, stamps: number[]): Generator<number, void, void> {
        for (const t of stamps) {
            yield t;
            log.push(`${name}@${t}`);
        }
    }

    it('always advances whoever acts next, ties by key', () => {
        interleave([
            { key: 'b', gen: walker('b', [1, 5, 9]) },
            { key: 'a', gen: walker('a', [2, 5, 6]) },
        ]);
        expect(log).toEqual(['b@1', 'a@2', 'a@5', 'b@5', 'a@6', 'b@9']);
    });
});

describe('runScenario: one day', () => {
    it('gives every person visits on the start date', () => {
        expect(new Set(run.visits.map((v) => v.personId))).toEqual(new Set(run.team.users.map((u) => u.id)));
        expect(run.visits.length).toBeGreaterThan(15);
        for (const v of run.visits) expect(localDate(v.start)).toBe(cfg.startDate);
    });

    it('lets the people overlap in time, as one team', () => {
        const overlaps = run.visits.filter((a) =>
            run.visits.some((b) => b.personId !== a.personId && b.start < a.end && a.start < b.end));
        expect(overlaps.length).toBeGreaterThan(0);
    });

    it('never overlaps two visits of one person', () => {
        for (const person of run.team.users) {
            const own = run.visits.filter((v) => v.personId === person.id);
            for (let i = 1; i < own.length; i++) expect(own[i].start.getTime()).toBeGreaterThan(own[i - 1].end.getTime());
        }
    });

    it('keeps one session per tab: open-tab visits share it, fresh ones start a new one', () => {
        expect(new Set(run.sessions.map((s) => s.sessionId)).size).toBe(run.sessions.length);
        expect(run.sessions.length).toBeLessThan(run.visits.length);
        for (const s of run.sessions) {
            expect(times(s)).toEqual([...times(s)].sort((a, b) => a - b));
            expect(s.events.filter((e) => e.event.type === 'session_start')).toHaveLength(1);
            const visits = run.visits.filter((v) => v.sessionId === s.sessionId);
            expect(visits[0].openTab).toBe(false);
            for (const v of visits.slice(1)) expect(v.openTab).toBe(true);
        }
    });

    it('labels every activity of every visit', () => {
        expect(run.labels).toHaveLength(run.visits.reduce((n, v) => n + v.activities.length, 0));
        for (const l of run.labels) {
            const visit = run.visits.find((v) => v.visitId === l.visitId)!;
            expect(l).toMatchObject({ sessionId: visit.sessionId, personId: visit.personId, dayType: visit.dayType, kind: visit.kind });
            expect(l.end.getTime()).toBeGreaterThanOrEqual(l.start.getTime());
        }
    });

    it('passes every hard check through the server row builder', () => {
        const rows = sessionsToRows(run.sessions, run.team, 's'.repeat(32), createRng(1));
        expect(hardChecks(toStatRows(rows)).filter((c) => c.failures.length > 0)).toEqual([]);
        expect(rows.length).toBeGreaterThan(200);
    });

    it('is identical for the same config and run id, and differs for another run id', () => {
        const again = runScenario(cfg, 'day-1');
        expect(again.sessions).toEqual(run.sessions);
        expect(again.labels).toEqual(run.labels);
        expect(again.worldRows).toEqual(run.worldRows);
        expect(runScenario(cfg, 'day-2').sessions[0].sessionId).not.toBe(run.sessions[0].sessionId);
    });

    it('keeps the starting world as it was before anyone changed it', () => {
        expect(run.worldRows.tasks.length).toBeGreaterThan(80);
        expect(run.worldRows.tasks.filter((t) => t.title === 'New task')).toEqual([]);
    });
});

describe('runScenario: longer horizons', () => {
    it('runs a week, ending sessions only by logout', () => {
        const week: ScenarioConfig = { ...cfg, horizonDays: 7 };
        const r = runScenario(week, 'week-1');
        expect(new Set(r.visits.map((v) => localDate(v.start))).size).toBe(7);
        const rows = sessionsToRows(r.sessions, r.team, 's'.repeat(32), createRng(1));
        expect(hardChecks(toStatRows(rows)).filter((c) => c.failures.length > 0)).toEqual([]);
        for (const s of r.sessions) {
            const end = s.events.findIndex((e) => e.event.type === 'session_end');
            if (end >= 0) expect(end).toBe(s.events.length - 1);
        }
        expect(r.sessions.some((s) => s.events.some((e) => e.event.type === 'session_end'))).toBe(true);
    });
});
