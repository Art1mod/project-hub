import { lastPages, mostCommon } from './last-pages';
import { PredictorEvent } from './types';

let clock = 0;
const nav = (sessionId: string, toRoute: string, role = 'MEMBER'): PredictorEvent => ({
    sessionId, userHash: 'u', tenantHash: 't', role, type: 'route_change', fromRoute: null, toRoute,
    entityType: null, entityHash: null, trigger: null, position: null, page: null, action: null, clientTs: ++clock,
});
const hover = (sessionId: string, toRoute: string): PredictorEvent => ({ ...nav(sessionId, toRoute), type: 'link_hover' });
const session = (id: string, routes: string[], role = 'MEMBER') => routes.map((r) => nav(id, r, role));
const top = (p: ReturnType<typeof lastPages>, id: string) => p.predict(id)[0]?.route;

describe('most common page', () => {
    it('always names the page that follows most often', () => {
        const p = mostCommon();
        p.train([session('a', ['/d', '/p', '/m']), session('b', ['/d', '/p', '/m']), session('c', ['/d', '/p', '/x'])]);
        p.observe(nav('s', '/d'));
        expect(p.predict('s').map((c) => c.route)).toEqual(['/p', '/m', '/x']);
        p.observe(nav('s', '/m'));
        expect(top(p, 's')).toBe('/p');
    });
});

describe('last pages', () => {
    it('uses the current page with order 1', () => {
        const p = lastPages({ order: 1 });
        p.train([session('a', ['/d', '/p', '/t']), session('b', ['/d', '/p', '/t']), session('c', ['/d', '/m'])]);
        p.observe(nav('s', '/d'));
        expect(p.predict('s')).toEqual([{ route: '/p', p: 2 / 3 }, { route: '/m', p: 1 / 3 }]);
        p.observe(nav('s', '/p'));
        expect(top(p, 's')).toBe('/t');
    });

    it('separates two contexts with order 2 that order 1 cannot', () => {
        const train = [...Array(5)].flatMap((_, i) => [session(`x${i}`, ['/x', '/b', '/c']), session(`y${i}`, ['/y', '/b', '/d'])]);
        const one = lastPages({ order: 1 });
        const two = lastPages({ order: 2 });
        one.train(train);
        two.train(train);
        for (const p of [one, two]) { p.observe(nav('s1', '/x')); p.observe(nav('s1', '/b')); p.observe(nav('s2', '/y')); p.observe(nav('s2', '/b')); }
        expect(one.predict('s1')[0].p).toBeCloseTo(0.5);
        expect([top(two, 's1'), top(two, 's2')]).toEqual(['/c', '/d']);
        expect(two.predict('s1')[0].p).toBe(1);
    });

    it('falls back to one page, then to the most common, for a history it has not seen', () => {
        const p = lastPages({ order: 2 });
        p.train([session('a', ['/d', '/p', '/t']), session('b', ['/d', '/p', '/t'])]);
        p.observe(nav('s', '/never'));
        p.observe(nav('s', '/p'));
        expect(top(p, 's')).toBe('/t');
        p.observe(nav('q', '/unknown'));
        expect(p.predict('q').length).toBeGreaterThan(0);
    });

    it('can keep roles apart', () => {
        const train = [...Array(4)].flatMap((_, i) => [session(`w${i}`, ['/b', '/c'], 'MEMBER'), session(`m${i}`, ['/b', '/d'], 'OWNER')]);
        const plain = lastPages({ order: 1 });
        const roles = lastPages({ order: 1, byRole: true });
        plain.train(train);
        roles.train(train);
        plain.observe(nav('s', '/b', 'OWNER'));
        roles.observe(nav('s', '/b', 'OWNER'));
        roles.observe(nav('t', '/b', 'MEMBER'));
        expect(plain.predict('s')[0].p).toBeCloseTo(0.5);
        expect(top(roles, 's')).toBe('/d');
        expect(top(roles, 't')).toBe('/c');
    });

    it('lists the most likely first with probabilities of at most 1 in total', () => {
        const p = lastPages({ order: 1 });
        p.train([session('a', ['/d', '/z']), session('b', ['/d', '/a']), session('c', ['/d', '/a']), session('e', ['/d', '/m'])]);
        p.observe(nav('s', '/d'));
        const out = p.predict('s');
        expect(out.map((c) => c.route)).toEqual(['/a', '/m', '/z']); // ties are broken by name
        expect(out.map((c) => c.p)).toEqual([...out.map((c) => c.p)].sort((x, y) => y - x));
        expect(out.reduce((n, c) => n + c.p, 0)).toBeLessThanOrEqual(1 + 1e-9);
    });

    it('predicts the first page of a tab from how tabs start', () => {
        const p = lastPages({ order: 1 });
        p.train([session('a', ['/d', '/p']), session('b', ['/d', '/p']), session('c', ['/p'])]);
        expect(top(p, 'fresh')).toBe('/d');
    });

    it('raises the hovered page with a hover boost, until the page changes', () => {
        const p = lastPages({ order: 1, hoverBoost: 0.5 });
        p.train([session('a', ['/d', '/p']), session('b', ['/d', '/p']), session('c', ['/d', '/m'])]);
        p.observe(nav('s', '/d'));
        const before = p.predict('s');
        p.observe(hover('s', '/m'));
        const after = p.predict('s');
        expect(before[0].route).toBe('/p');
        expect(after[0].route).toBe('/m');
        expect(after.reduce((n, c) => n + c.p, 0)).toBeLessThanOrEqual(1 + 1e-9);
        p.observe(nav('s', '/p'));
        expect(p.predict('s').some((c) => c.route === '/m' && c.p > 0.9)).toBe(false);
    });

    it('does not learn from the sessions it watches, and can forget them', () => {
        const p = lastPages({ order: 1 });
        p.train([session('a', ['/d', '/p'])]);
        for (let i = 0; i < 5; i++) { p.observe(nav(`w${i}`, '/d')); p.observe(nav(`w${i}`, '/x')); }
        p.observe(nav('s', '/d'));
        expect(p.predict('s')).toEqual([{ route: '/p', p: 1 }]);
        p.forget();
        expect(top(p, 's')).toBe('/d'); // a fresh tab again
    });
});
