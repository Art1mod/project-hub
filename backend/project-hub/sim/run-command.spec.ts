import 'reflect-metadata'; // the DTO module's class-validator decorators need it
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runCommand } from './run-command';
import { readTrace } from './trace';

const DAY = path.join(__dirname, 'scenarios', 'day.json');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-run-'));
const logs: string[] = [];
let opened = 0;
const deps = {
    runsRoot: root, salt: 's'.repeat(32), log: (m: string) => { logs.push(m); },
    openDb: () => { opened++; throw new Error('database opened'); },
};
const run = (...args: string[]) => runCommand(['--scenario', DAY, '--no-db', ...args], deps);

describe('run command', () => {
    it('writes a run folder named after the scenario, date, day type and seed', async () => {
        expect(await run()).toBe(0);
        const dir = path.join(root, 'day-2026-12-07-mixed-s1');
        expect(fs.readdirSync(dir).sort()).toEqual(['config.json', 'events.jsonl', 'labels.jsonl', 'timeline.md', 'world.json']);
        expect(logs.at(-1)).toContain(dir);
    });

    it('takes a date, a seed and a run id', async () => {
        expect(await run('--date', '2026-12-09', '--seed', '3', '--run', 'mine')).toBe(0);
        const trace = readTrace(path.join(root, 'mine'));
        expect(trace.config).toMatchObject({ startDate: '2026-12-09', seed: 3 });
        expect(trace.events[0].clientTs.toISOString().slice(0, 10)).toBe('2026-12-09');
    });

    it.each(['regular', 'monday', 'meeting', 'light', 'friday'])('forces the %s day type for everyone whose role has it', async (dayType) => {
        expect(await run('--day-type', dayType, '--run', `t-${dayType}`)).toBe(0);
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

    it('rejects an unknown day type and lists the valid ones', async () => {
        await expect(run('--day-type', 'holiday')).rejects.toThrow(/holiday.*friday.*light.*meeting.*monday.*regular/);
    });

    it('rejects a weekend date together with a day type', async () => {
        await expect(run('--date', '2026-12-12', '--day-type', 'regular')).rejects.toThrow(/weekend/);
    });

    it('rejects a date that is not YYYY-MM-DD', async () => {
        await expect(run('--date', '7.12.2026')).rejects.toThrow(/date/);
    });

    it('repeats a run, but refuses to replace one made with other settings', async () => {
        expect(await run('--run', 'again')).toBe(0);
        expect(await run('--run', 'again')).toBe(0);
        await expect(run('--run', 'again', '--seed', '9')).rejects.toThrow(/--reset/);
        expect(await run('--run', 'again', '--seed', '9', '--reset')).toBe(0);
    });

    it('needs a scenario file', async () => {
        await expect(runCommand([], deps)).rejects.toThrow(/--scenario/);
    });

    it('opens the database only without --no-db', async () => {
        expect(opened).toBe(0);
        await expect(runCommand(['--scenario', DAY, '--run', 'with-db'], deps)).rejects.toThrow('database opened');
        expect(opened).toBe(1);
    });

    it('rejects a run id with characters that could not name a folder or a login', async () => {
        await expect(run('--run', '../x')).rejects.toThrow(/run id/);
    });

    it.each(['day_1', 'Day-1'])('rejects run id %s, which --reset could confuse with another run\'s logins', async (id) => {
        // The reset finds a run's users by an email suffix: "_" would match any character, and logins are lowercase.
        await expect(run('--run', id)).rejects.toThrow(/run id/);
    });
});
