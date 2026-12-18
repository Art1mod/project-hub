import 'reflect-metadata'; // the DTO module's class-validator decorators need it
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadConfig } from '../scenario/config';
import { runScenario } from '../scheduler';
import { writeTrace } from '../trace';
import { dayTypeAt, loadRun, sessionsOf } from './dataset';

const cfg = loadConfig(path.join(__dirname, '..', 'scenarios', 'day.json'));
const run = runScenario(cfg, 'ds-1');
const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sim-ds-')), 'ds-1');
writeTrace(dir, run, 's'.repeat(32));
const data = loadRun(dir, 7);

describe('loadRun', () => {
    it('finds every session with its events in order', () => {
        expect(data.seed).toBe(7);
        expect(data.sessions).toHaveLength(run.sessions.length);
        expect(data.sessions.reduce((n, s) => n + s.events.length, 0)).toBe(run.sessions.reduce((n, s) => n + s.events.length, 0));
        for (const s of data.sessions) {
            expect(s.raw).toHaveLength(s.events.length);
            for (let i = 1; i < s.events.length; i++) expect(s.events[i].clientTs).toBeGreaterThanOrEqual(s.events[i - 1].clientTs);
        }
    });

    it('hands predictors only predictor fields', () => {
        const e = data.sessions[0].events[0] as unknown as Record<string, unknown>;
        expect(e).not.toHaveProperty('latencyMs');
        expect(e).not.toHaveProperty('cacheState');
    });

    it('knows each visit, its day type and its variants', () => {
        expect(data.visits).toHaveLength(run.visits.length);
        const v = data.visits[0];
        const labels = run.labels.filter((l) => l.visitId === v.visitId);
        expect(v.dayType).toBe(labels[0].dayType);
        expect([...v.variants].sort()).toEqual(labels.map((l) => l.variant).sort());
    });

    it('finds the day type at the time of an event', () => {
        const s = data.sessions.find((x) => x.events.length > 3)!;
        const e = s.events[2];
        const visit = data.visits.find((v) => v.sessionId === s.sessionId && v.start <= e.clientTs && e.clientTs <= v.end)!;
        expect(dayTypeAt(data, s.sessionId, e.clientTs)).toBe(visit.dayType);
    });
});

describe('sessionsOf', () => {
    it('groups rows by session and keeps their order', () => {
        const at = (n: number) => new Date(1_000 * n);
        const rows = [
            { sessionId: 'a', type: 'x', clientTs: at(1) }, { sessionId: 'b', type: 'x', clientTs: at(2) },
            { sessionId: 'a', type: 'y', clientTs: at(3) },
        ] as never[];
        const sessions = sessionsOf(rows);
        expect(sessions.map((s) => s.sessionId)).toEqual(['a', 'b']);
        expect(sessions[0].events.map((e) => e.type)).toEqual(['x', 'y']);
    });
});
