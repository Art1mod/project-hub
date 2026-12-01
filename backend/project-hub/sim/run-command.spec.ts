import 'reflect-metadata'; // the DTO module's class-validator decorators need it
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runCommand } from './run-command';
import { readTrace } from './trace';

const DAY = path.join(__dirname, 'scenarios', 'day.json');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-run-'));
const logs: string[] = [];
const deps = { runsRoot: root, salt: 's'.repeat(32), log: (m: string) => { logs.push(m); } };
const run = (...args: string[]) => runCommand(['--scenario', DAY, ...args], deps);

describe('run command', () => {
    it('writes a run folder named after the scenario, date, day type and seed', () => {
        expect(run()).toBe(0);
        const dir = path.join(root, 'day-2026-12-07-mixed-s1');
        expect(fs.readdirSync(dir).sort()).toEqual(['config.json', 'events.jsonl', 'labels.jsonl', 'timeline.md', 'world.json']);
        expect(logs.at(-1)).toContain(dir);
    });

    it('takes a date, a seed and a run id', () => {
        expect(run('--date', '2026-12-09', '--seed', '3', '--run', 'mine')).toBe(0);
        const trace = readTrace(path.join(root, 'mine'));
        expect(trace.config).toMatchObject({ startDate: '2026-12-09', seed: 3 });
        expect(trace.events[0].clientTs.toISOString().slice(0, 10)).toBe('2026-12-09');
    });

    it.each(['regular', 'monday', 'meeting', 'light', 'friday'])('forces the %s day type for everyone whose role has it', (dayType) => {
        expect(run('--day-type', dayType, '--run', `t-${dayType}`)).toBe(0);
        const trace = readTrace(path.join(root, `t-${dayType}`));
        const roleHas = { manager: dayType !== 'light', worker: dayType !== 'monday' };
        const managerId = trace.labels.find((l) => l.scenario.startsWith('S-M'))?.personId;
        let checked = 0;
        for (const l of trace.labels) {
            if (!roleHas[l.personId === managerId ? 'manager' : 'worker']) continue;
            expect(l.dayType).toBe(dayType);
            checked++;
        }
        expect(checked).toBeGreaterThan(0);
    });

    it('rejects an unknown day type and lists the valid ones', () => {
        expect(() => run('--day-type', 'holiday')).toThrow(/holiday.*friday.*light.*meeting.*monday.*regular/);
    });

    it('rejects a weekend date together with a day type', () => {
        expect(() => run('--date', '2026-12-12', '--day-type', 'regular')).toThrow(/weekend/);
    });

    it('rejects a date that is not YYYY-MM-DD', () => {
        expect(() => run('--date', '7.12.2026')).toThrow(/date/);
    });

    it('repeats a run, but refuses to replace one made with other settings', () => {
        expect(run('--run', 'again')).toBe(0);
        expect(run('--run', 'again')).toBe(0);
        expect(() => run('--run', 'again', '--seed', '9')).toThrow(/--reset/);
        expect(run('--run', 'again', '--seed', '9', '--reset')).toBe(0);
    });

    it('needs a scenario file', () => {
        expect(() => runCommand([], deps)).toThrow(/--scenario/);
    });
});
