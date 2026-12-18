import { Candidate, Predictor } from '../predict/types';
import { build } from './fixture';
import { groupUsed, hoveredFirstShare, judgeHovers, leadShare } from './hover';

const stub: Predictor = {
    name: 'stub', train: () => undefined, observe: () => undefined, forget: () => undefined,
    predict: (): Candidate[] => [{ route: '/p', p: 0.5 }, { route: '/q', p: 0.2 }],
};

const s = build('s', [
    { t: 0, type: 'link_hover', toRoute: '/p', trigger: 'nav' },
    { t: 300, type: 'route_change', toRoute: '/p' },
    { t: 1000, type: 'link_hover', toRoute: '/m', trigger: 'nav' }, // never opened
    { t: 2000, type: 'link_hover', toRoute: '/q', trigger: 'row', entityType: 'task', entityHash: 'h1' },
    { t: 2500, type: 'entity_open', entityType: 'task', entityHash: 'h1' },
    { t: 10000, type: 'link_hover', toRoute: '/p', trigger: 'nav' }, // opened 7 s later: too late
    { t: 17000, type: 'route_change', toRoute: '/p' },
]);

describe('judgeHovers', () => {
    const js = judgeHovers(stub, [s]);

    it('judges every hover at its moment', () => {
        expect(js.map((j) => j.used)).toEqual([true, false, true, false]);
        expect(js.map((j) => j.leadMs)).toEqual([300, null, 500, null]);
    });

    it('uses the entity for entity hovers and the page for page hovers', () => {
        expect(js[2]).toMatchObject({ trigger: 'row', entityType: 'task', used: true });
    });

    it('buckets each hover by how likely the model thought the page was before it', () => {
        expect(js.map((j) => j.bucket)).toEqual(['likely', 'unlikely', 'possible', 'likely']);
    });
});

describe('summaries', () => {
    const js = judgeHovers(stub, [s]);

    it('groups the used share by a key', () => {
        expect(groupUsed(js, (j) => j.trigger)).toEqual([
            { key: 'nav', n: 3, usedShare: 1 / 3 },
            { key: 'row', n: 1, usedShare: 1 },
        ]);
    });

    it('measures the share of used hovers with enough warning time', () => {
        expect(leadShare(js, 200)).toBe(1);
        expect(leadShare(js, 400)).toBe(0.5);
        expect(leadShare(js, 1000)).toBe(0);
    });

    it('measures the share of page changes that were hovered first', () => {
        // The first page change of a tab is skipped; the second (t=17000) had a hover 7 s before (too early), so none.
        expect(hoveredFirstShare([s])).toBe(0);
        const t = build('t', [
            { t: 0, type: 'route_change', toRoute: '/a' },
            { t: 100, type: 'link_hover', toRoute: '/b' }, { t: 200, type: 'route_change', toRoute: '/b' },
            { t: 300, type: 'route_change', toRoute: '/c' },
        ]);
        expect(hoveredFirstShare([t])).toBe(0.5);
    });
});
