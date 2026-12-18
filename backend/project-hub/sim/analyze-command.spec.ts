import 'reflect-metadata';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { analyzeCommand, parseSeeds } from './analyze-command';
import { loadConfig } from './scenario/config';
import { runScenario } from './scheduler';
import { writeTrace } from './trace';

const cfg = loadConfig(path.join(__dirname, 'scenarios', 'day.json'));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-ac-'));
for (const seed of [1, 2, 3, 4, 5]) writeTrace(path.join(root, `t-s${seed}`), runScenario({ ...cfg, seed }, `t-s${seed}`), 's'.repeat(32));
const args = (out: string) => ['--runs', 't', '--train', '1-2', '--validate', '3', '--test', '4-5', '--out', out];
const quiet = { runsRoot: root, log: () => undefined };

describe('parseSeeds', () => {
    it('reads ranges and lists', () => {
        expect(parseSeeds('1-3,6', '--x')).toEqual([1, 2, 3, 6]);
        expect(() => parseSeeds('a', '--x')).toThrow('--x must be seeds');
        expect(() => parseSeeds('5-2', '--x')).toThrow('backwards');
    });
});

describe('analyzeCommand', () => {
    it('writes report.md and transitions.csv, and the same folders give the same files', async () => {
        const a = path.join(root, 'out-a');
        const b = path.join(root, 'out-b');
        expect(await analyzeCommand(args(a), quiet)).toBe(0);
        expect(await analyzeCommand(args(b), quiet)).toBe(0);
        for (const f of ['report.md', 'transitions.csv']) expect(fs.readFileSync(path.join(a, f), 'utf8')).toBe(fs.readFileSync(path.join(b, f), 'utf8'));
        const report = fs.readFileSync(path.join(a, 'report.md'), 'utf8');
        for (const h of ['Which pages are worth prefetching', 'What comes next', 'How sure to be', 'hover a good trigger', 'Which project or task', 'Time to the next page', 'Does it hold', 'Limits']) expect(report).toContain(h);
        expect(report).not.toMatch(/[0-9a-f]{32}/);
    });

    it('refuses sets that share a seed', async () => {
        await expect(analyzeCommand(['--runs', 't', '--train', '1-3', '--validate', '3', '--test', '4'], quiet)).rejects.toThrow('must not overlap');
    });

    it('names a missing run folder', async () => {
        await expect(analyzeCommand(['--runs', 't', '--train', '1', '--validate', '2', '--test', '9'], quiet)).rejects.toThrow('run folder not found');
    });
});
