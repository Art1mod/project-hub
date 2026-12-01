import 'reflect-metadata'; // the DTO module's class-validator decorators need it
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { configHash, loadConfig } from './scenario/config';
import { runScenario } from './scheduler';
import { personNames, timeline } from './timeline';
import { readTrace, writeTrace } from './trace';

const cfg = loadConfig(path.join(__dirname, 'scenarios', 'day.json'));
const SALT = 's'.repeat(32);
const run = runScenario(cfg, 'trace-1');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sim-trace-'));
const FILES = ['config.json', 'world.json', 'events.jsonl', 'labels.jsonl', 'timeline.md'];
const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), 'utf8');

describe('writeTrace and readTrace', () => {
    const dir = tmp();
    writeTrace(dir, run, SALT);
    const trace = readTrace(dir);

    it('round-trips the config, world, events and labels', () => {
        expect(trace.runId).toBe('trace-1');
        expect(trace.config).toEqual(cfg);
        expect(trace.configHash).toBe(configHash(cfg));
        expect(trace.world.tasks).toHaveLength(run.worldRows.tasks.length);
        expect(trace.events).toHaveLength(run.sessions.reduce((n, s) => n + s.events.length, 0));
        expect(trace.events[0].clientTs).toBeInstanceOf(Date);
        expect(trace.labels).toEqual(run.labels);
    });

    it('stores events as synthetic NavEvent rows without labels or raw ids', () => {
        for (const row of trace.events) expect(row).toMatchObject({ origin: 'synthetic', variant: 'control', schemaVersion: 2 });
        const events = read(dir, 'events.jsonl');
        for (const word of ['scenario', 'variant":1', 'dayType', 'S-W1', 'S-M1', 'flagged']) expect(events).not.toContain(word);
        const rawIds = [...run.team.users, ...run.team.orgs, ...run.worldRows.projects, ...run.worldRows.tasks].map((x) => x.id as string);
        expect(rawIds.filter((id) => events.includes(id))).toEqual([]);
    });

    it('writes byte-identical files for the same run', () => {
        const again = tmp();
        writeTrace(again, runScenario(cfg, 'trace-1'), SALT);
        for (const file of FILES) expect(read(again, file)).toBe(read(dir, file));
    });
});

describe('timeline', () => {
    const text = timeline(run);

    it('names the people by role and level', () => {
        expect([...personNames(run.team).values()]).toEqual([
            'manager', 'worker 1 (newbie)', 'worker 2 (newbie)', 'worker 3 (good)', 'worker 4 (good)', 'worker 5 (experienced)',
        ]);
        for (const name of personNames(run.team).values()) expect(text).toContain(`## ${name}`);
    });

    it('lists every visit with its scenarios and event count', () => {
        const rows = text.split('\n').filter((l) => /^\| \d\d:\d\d \|/.test(l));
        expect(rows).toHaveLength(run.visits.length);
        for (const l of run.labels) expect(text).toContain(`${l.scenario}-${l.variant}`);
        const events = rows.reduce((n, r) => n + Number(r.split('|')[6]), 0);
        expect(events).toBe(run.sessions.reduce((n, s) => n + s.events.length, 0));
    });
});
