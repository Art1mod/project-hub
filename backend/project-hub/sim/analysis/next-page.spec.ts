import { lastPages } from '../predict/last-pages';
import { PredictorEvent } from '../predict/types';
import { RunData, Session } from './dataset';
import { accuracy, annotate, chooseThreshold, predictions, thresholdCurve } from './next-page';

let clock = 0;
const ev = (sessionId: string, type: string, toRoute: string | null, role = 'MEMBER'): PredictorEvent => ({
    sessionId, userHash: 'u', tenantHash: 't', role, type, fromRoute: null, toRoute, entityType: null, entityHash: null,
    trigger: null, position: null, page: null, action: null, clientTs: (clock += 100),
});
const session = (id: string, routes: string[], role = 'MEMBER'): Session => ({
    sessionId: id, raw: [], events: [ev(id, 'session_start', null, role), ...routes.map((r) => ev(id, 'route_change', r, role))],
});
const events = (ss: Session[]) => ss.map((s) => s.events);

const train = [session('a', ['/d', '/p', '/t']), session('b', ['/d', '/p', '/t']), session('c', ['/d', '/p', '/t']), session('e', ['/d', '/p', '/m'])];
const test = [session('x', ['/d', '/p', '/t']), session('y', ['/d', '/p', '/m'])];
const model = () => {
    const m = lastPages({ order: 1 });
    m.train(events(train));
    return m;
};

describe('predictions', () => {
    it('predicts every page change except the first of a tab, before seeing it', () => {
        const preds = predictions(model(), test);
        expect(preds.map((p) => [p.sessionId, p.actual])).toEqual([['x', '/p'], ['x', '/t'], ['y', '/p'], ['y', '/m']]);
        expect(preds[1].ranked).toEqual([{ route: '/t', p: 0.75 }, { route: '/m', p: 0.25 }]);
        expect(preds[0].role).toBe('MEMBER');
    });

    it('gives the same answer when asked twice', () => {
        const m = model();
        expect(predictions(m, test)).toEqual(predictions(m, test));
    });

    it('adds the seed, day type and variants of the visit', () => {
        const run = {
            runId: 'r', seed: 9, sessions: test,
            visits: [{ visitId: 'v', sessionId: 'x', dayType: 'friday', variants: [3], start: 0, end: 1e9 }],
        } as RunData;
        const [first] = annotate(predictions(model(), test), run);
        expect(first).toMatchObject({ seed: 9, dayType: 'friday', variants: [3] });
    });
});

describe('accuracy', () => {
    it('counts the best guess and the best three', () => {
        expect(accuracy(predictions(model(), test))).toEqual({ n: 4, top1: 0.75, top3: 1 });
    });

    it('is empty for nothing', () => {
        expect(accuracy([])).toEqual({ n: 0, top1: 0, top3: 0 });
    });
});

describe('threshold curve', () => {
    const preds = predictions(model(), test);

    it('counts what would be fetched at each probability, and how much of it is used', () => {
        const [low, mid, high] = thresholdCurve(preds, [0.2, 0.5, 0.9]);
        expect(low).toMatchObject({ threshold: 0.2, issued: 6, used: 4, coverage: 1 });
        expect(low.precision).toBeCloseTo(4 / 6);
        expect(mid).toMatchObject({ threshold: 0.5, issued: 4, used: 3, coverage: 0.75, precision: 0.75 });
        expect(high).toMatchObject({ threshold: 0.9, issued: 2, used: 2, coverage: 0.5, precision: 1 });
    });

    it('picks the lowest threshold whose prefetches are used often enough', () => {
        const curve = thresholdCurve(preds, [0.2, 0.5, 0.9]);
        expect(chooseThreshold(curve, 0.7)).toBe(0.5);
        expect(chooseThreshold(curve, 0.95)).toBe(0.9);
        expect(chooseThreshold(curve, 1.1)).toBeNull();
    });
});
