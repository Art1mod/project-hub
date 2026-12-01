import * as path from 'path';
import { createRng } from '../rng';
import { loadConfig, ScenarioId } from '../scenario/config';
import { stepsFor } from './activities';
import { Variant } from './day-plan';
import { SimStep } from './steps';

const cfg = loadConfig(path.join(__dirname, '..', 'scenarios', 'day.json'));
const good = cfg.levels.good;
/** No random extras, so only the scripted shape of a variant is left. */
const plain = { ...good, wrongTurn: 0, breadth: 0, sortUse: 0, filterUse: 0, pageUse: 0 };

const VARIANTS: Record<'manager' | 'worker', [ScenarioId, Variant[]][]> = {
    manager: [['S-M1', [1, 2, 3]], ['S-M2', [1, 2, 3]], ['S-M3', [1, 2, 3]], ['S-X1', [1, 2]], ['S-Q1', [1, 2, 3]]],
    worker: [['S-W1', [1, 2, 3]], ['S-W2', [1, 2, 3]], ['S-W3', [1, 2, 3]], ['S-X1', [1, 2]], ['S-Q1', [1, 2, 3]]],
};
const ALL = (['manager', 'worker'] as const).flatMap((persona) =>
    VARIANTS[persona].flatMap(([scenario, variants]) => variants.map((variant) => ({ persona, scenario, variant }))));

const steps = (c: (typeof ALL)[number], seed = 1, params = good, offScript = 0.12): SimStep[] =>
    stepsFor({ scenario: c.scenario, variant: c.variant, org: 0 }, createRng(seed), c.persona, params, offScript);
const kinds = (s: SimStep[]) => s.map((x) => x.do);
const find = (scenario: ScenarioId, variant: Variant) => ALL.find((c) => c.scenario === scenario && c.variant === variant)!;

describe('stepsFor', () => {
    it.each(ALL)('gives $persona $scenario-$variant a non-empty script unlike its siblings', (c) => {
        const own = steps(c, 1, plain, 0);
        expect(own.length).toBeGreaterThan(0);
        for (const other of ALL.filter((x) => x.persona === c.persona && x.scenario === c.scenario && x.variant !== c.variant)) {
            expect(JSON.stringify(own)).not.toBe(JSON.stringify(steps(other, 1, plain, 0)));
        }
    });

    it('never gives a worker a manager step', () => {
        const forbidden = ['create_project', 'invitations', 'invite', 'rename_org'];
        for (let seed = 0; seed < 300; seed++) {
            for (const c of ALL.filter((x) => x.persona === 'worker')) {
                expect(kinds(steps(c, seed)).filter((k) => forbidden.includes(k))).toEqual([]);
            }
        }
    });

    it('does what each variant is for', () => {
        expect(kinds(steps(find('S-M3', 1)))).toEqual(expect.arrayContaining(['create_project', 'create_task']));
        expect(kinds(steps(find('S-M3', 2)))).toEqual(expect.arrayContaining(['members', 'invite']));
        expect(kinds(steps(find('S-M3', 3)))).toEqual(expect.arrayContaining(['rename_org', 'members']));
        expect(kinds(steps(find('S-W2', 1)))).toEqual(expect.arrayContaining(['open_attention_row', 'attach']));
        expect(steps(find('S-M2', 1))).toContainEqual(expect.objectContaining({ do: 'edit_task', field: 'assignee' }));
        expect(steps(find('S-W1', 3))).toContainEqual(expect.objectContaining({ do: 'edit_task', field: 'status', via: 'row' }));
        expect(steps(find('S-W3', 2))).toContainEqual(expect.objectContaining({ do: 'sort', column: 'status' }));
        expect(kinds(steps(find('S-X1', 1), 1, plain, 0))).toEqual(['switch_org', 'dashboard', 'switch_org']);
    });

    it('keeps quick checks to at most 3 steps, with no detours', () => {
        for (let seed = 0; seed < 300; seed++) {
            for (const c of ALL.filter((x) => x.scenario === 'S-Q1')) {
                const s = steps(c, seed);
                expect(s.length).toBeLessThanOrEqual(3);
                expect(s.some((x) => x.offScript || x.do === 'wrong_turn')).toBe(false);
            }
        }
    });

    it('goes off script in 10-15% of steps', () => {
        let all = 0;
        let off = 0;
        for (let seed = 0; seed < 2000; seed++) {
            const c = ALL.filter((x) => x.scenario !== 'S-Q1')[seed % 22];
            const s = steps(c, seed);
            all += s.length;
            off += s.filter((x) => x.offScript).length;
        }
        expect(off / all).toBeGreaterThan(0.1);
        expect(off / all).toBeLessThan(0.15);
    });

    it('makes more wrong turns and detours when the level says so', () => {
        const count = (wrongTurn: number) => {
            let n = 0;
            for (let seed = 0; seed < 500; seed++) n += kinds(steps(find('S-W1', 1), seed, { ...plain, wrongTurn }, 0)).filter((k) => k === 'wrong_turn').length;
            return n;
        };
        expect(count(0)).toBe(0);
        expect(count(0.12)).toBeGreaterThan(count(0.03) * 2);
    });

    it('uses sort, filter and pagination as often as the level says', () => {
        const share = (key: 'sortUse' | 'filterUse' | 'pageUse', kind: SimStep['do'], c: (typeof ALL)[number], p: number) => {
            let hits = 0;
            for (let seed = 0; seed < 500; seed++) if (kinds(steps(c, seed, { ...plain, [key]: p }, 0)).includes(kind)) hits++;
            return hits / 500;
        };
        expect(share('sortUse', 'sort', find('S-W1', 1), 1)).toBe(1);
        expect(share('sortUse', 'sort', find('S-W1', 1), 0)).toBe(0);
        expect(share('pageUse', 'page', find('S-W1', 1), 1)).toBe(1);
        expect(share('filterUse', 'filter', find('S-M1', 1), 1)).toBe(1);
    });

    it('edits in the side panel or in the row according to the level', () => {
        for (let seed = 0; seed < 200; seed++) {
            const vias = steps(find('S-M2', 2), seed, { ...plain, panelUse: 1 }, 0).flatMap((s) => (s.do === 'edit_task' ? [s.via] : []));
            expect(new Set(vias)).toEqual(new Set(['panel']));
        }
    });

    it('is deterministic for a seed', () => {
        for (const c of ALL) expect(steps(c, 4)).toEqual(steps(c, 4));
    });
});
