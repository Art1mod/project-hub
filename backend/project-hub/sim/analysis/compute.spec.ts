import 'reflect-metadata';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadConfig } from '../scenario/config';
import { runScenario } from '../scheduler';
import { writeTrace } from '../trace';
import { analyze, RunSets, withoutVariant } from './compute';
import { loadRun, RunData } from './dataset';

const cfg = loadConfig(path.join(__dirname, '..', 'scenarios', 'day.json'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-an-'));
function make(seed: number): RunData {
    const id = `an-${seed}`;
    const dir = path.join(tmp, id);
    writeTrace(dir, runScenario({ ...cfg, seed }, id), 's'.repeat(32));
    return loadRun(dir, seed);
}
const runs = [1, 2, 3, 4, 5].map(make);
const sets: RunSets = { train: runs.slice(0, 2), validate: [runs[2]], test: runs.slice(3), extra: [] };
const result = analyze(sets);

describe('analyze', () => {
    it('compares the four predictors on the test seeds with a range over seeds', () => {
        expect(result.predictors.map((p) => p.name)).toEqual(['most common page', 'current page', 'current page + role', 'last two pages']);
        for (const p of result.predictors) {
            expect(p.test.n).toBeGreaterThan(0);
            expect(p.perSeedTop1.min).toBeLessThanOrEqual(p.test.top1);
            expect(p.perSeedTop1.max).toBeGreaterThanOrEqual(p.test.top1);
        }
        expect(result.predictors.map((p) => p.name)).toContain(result.best);
    });

    it('splits every cache miss into exactly one cause', () => {
        const c = result.missCauses;
        expect(c.entry + c.hovered + c.unwarned).toBe(c.total);
        expect(c.total).toBeGreaterThan(0);
    });

    it('chooses the threshold on validation and reports the same thresholds on test', () => {
        expect(result.curve.test.map((p) => p.threshold)).toEqual(result.curve.validation.map((p) => p.threshold));
        if (result.threshold !== null) expect(result.curve.validation.find((p) => p.threshold === result.threshold)!.precision).toBeGreaterThanOrEqual(0.6);
    });

    it('gives the same answer twice', () => {
        expect(analyze(sets)).toEqual(result);
    });

    it('keeps every group of the breakdown inside the test predictions', () => {
        const n = result.predictors.find((p) => p.name === result.best)!.test.n;
        expect(result.byRole.reduce((a, g) => a + g.n, 0)).toBe(n);
        expect(result.byDayType.reduce((a, g) => a + g.n, 0)).toBe(n);
    });
});

describe('withoutVariant', () => {
    it('drops the events of visits that hold the variant and keeps the others', () => {
        const run = runs[0];
        const all = run.sessions.reduce((n, s) => n + s.events.length, 0);
        const kept = withoutVariant(run, 3).reduce((n, s) => n + s.events.length, 0);
        const dropped = run.visits.some((v) => v.variants.includes(3));
        expect(kept).toBeLessThanOrEqual(all);
        if (dropped) expect(kept).toBeLessThan(all); else expect(kept).toBe(all);
    });
});
