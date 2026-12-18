import * as fs from 'fs';
import * as path from 'path';
import { parseArgs } from 'util';
import { SIM_ROOT } from './config';
import { analyze } from './analysis/compute';
import { loadRun, RunData } from './analysis/dataset';
import { renderReport } from './analysis/report';
import { toCsv } from './analysis/transitions';

export const ANALYZE_USAGE = 'usage: npm run sim -- analyze [--runs <prefix>] [--train 1-5] [--validate 6-7] [--test 8-10] [--out <dir>]';
const DEFAULT_PREFIX = 'week-2026-12-07-mixed';

export interface AnalyzeDeps { runsRoot?: string; log?: (msg: string) => void }

/** Seeds as a list or ranges: "1-5", "1,3,5" or "1-3,6". */
export function parseSeeds(text: string, flag: string): number[] {
    const seeds: number[] = [];
    for (const part of text.split(',')) {
        const m = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
        if (!m) throw new Error(`${flag} must be seeds like 1-5 or 1,3,5, not ${text}`);
        const from = Number(m[1]);
        const to = m[2] === undefined ? from : Number(m[2]);
        if (to < from) throw new Error(`${flag} has a range that runs backwards: ${part}`);
        for (let s = from; s <= to; s++) seeds.push(s);
    }
    return seeds;
}

export async function analyzeCommand(argv: string[], deps: AnalyzeDeps = {}): Promise<number> {
    const { values } = parseArgs({ args: argv, options: { runs: { type: 'string' }, train: { type: 'string' }, validate: { type: 'string' }, test: { type: 'string' }, out: { type: 'string' } } });
    const log = deps.log ?? console.log;
    const root = deps.runsRoot ?? path.join(SIM_ROOT, 'runs');
    const prefix = values.runs ?? DEFAULT_PREFIX;
    const train = parseSeeds(values.train ?? '1-5', '--train');
    const validate = parseSeeds(values.validate ?? '6-7', '--validate');
    const test = parseSeeds(values.test ?? '8-10', '--test');

    const seen = new Map<number, string>();
    for (const [name, seeds] of [['train', train], ['validate', validate], ['test', test]] as const) {
        for (const s of seeds) {
            if (seen.has(s)) throw new Error(`seed ${s} is in both ${seen.get(s)} and ${name}; the sets must not overlap`);
            seen.set(s, name);
        }
    }

    const load = (seed: number): RunData => {
        const dir = path.join(root, `${prefix}-s${seed}`);
        if (!fs.existsSync(dir)) throw new Error(`run folder not found: ${dir}`);
        return loadRun(dir, seed);
    };
    const sets = {
        train: train.map(load), validate: validate.map(load), test: test.map(load),
        extra: (fs.existsSync(root) ? fs.readdirSync(root) : []).filter((n) => n.startsWith('day-')).sort().map((n) => loadRun(path.join(root, n), Number(/-s(\d+)$/.exec(n)?.[1] ?? 0))),
    };

    const result = analyze(sets);
    const out = values.out ?? path.join(root, `analysis-${prefix}`);
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'report.md'), renderReport(result, { prefix, train, validate, test, extraDays: sets.extra.length }));
    fs.writeFileSync(path.join(out, 'transitions.csv'), toCsv(result.transitions));
    log(`analysis of ${prefix} written to ${out} (report.md, transitions.csv)`);
    return 0;
}
