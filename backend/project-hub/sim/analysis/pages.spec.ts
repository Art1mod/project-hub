import { build } from './fixture';
import { firstHoverBefore, gapsByPage, missCauses, pageWaits } from './pages';

const s1 = build('s1', [
    { t: 0, type: 'session_start' },
    { t: 10, type: 'route_change', toRoute: '/d' },
    { t: 30, type: 'page_ready', toRoute: '/d', cacheState: 'miss', latencyMs: 50 }, // first page of the tab
    { t: 1000, type: 'link_hover', toRoute: '/p' },
    { t: 1300, type: 'route_change', toRoute: '/p' },
    { t: 1320, type: 'page_ready', toRoute: '/p', cacheState: 'miss', latencyMs: 100 }, // hovered 300 ms before: in time
    { t: 5000, type: 'route_change', toRoute: '/m' },
    { t: 5020, type: 'page_ready', toRoute: '/m', cacheState: 'miss', latencyMs: 60 }, // no hover
    { t: 6000, type: 'link_hover', toRoute: '/p' }, // the wrong page
    { t: 6100, type: 'route_change', toRoute: '/d' },
    { t: 6120, type: 'page_ready', toRoute: '/d', cacheState: 'hit', latencyMs: 5 },
    { t: 10000, type: 'link_hover', toRoute: '/p' }, // 7 s before the click: too early
    { t: 17000, type: 'route_change', toRoute: '/p' },
    { t: 17020, type: 'page_ready', toRoute: '/p', cacheState: 'stale', latencyMs: 4 },
    { t: 60000, type: 'route_change', toRoute: '/d' },
]);
// A hover that is too slow to matter: the click comes 20 ms later and loading takes 100 ms.
const s2 = build('s2', [
    { t: 0, type: 'route_change', toRoute: '/d' },
    { t: 5, type: 'page_ready', toRoute: '/d', cacheState: 'hit', latencyMs: 5 },
    { t: 2000, type: 'link_hover', toRoute: '/p' },
    { t: 2020, type: 'route_change', toRoute: '/p' },
    { t: 2030, type: 'page_ready', toRoute: '/p', cacheState: 'miss', latencyMs: 100 },
]);

describe('pageWaits', () => {
    it('counts loads by cache state and adds up the waiting of the misses', () => {
        const waits = pageWaits([s1]);
        expect(waits).toEqual([
            { route: '/d', loads: 2, miss: 1, stale: 0, hit: 1, waitMs: 50 },
            { route: '/m', loads: 1, miss: 1, stale: 0, hit: 0, waitMs: 60 },
            { route: '/p', loads: 2, miss: 1, stale: 1, hit: 0, waitMs: 100 },
        ]);
    });
});

describe('missCauses', () => {
    it('splits misses into the first page of a tab, hovered page changes and unwarned ones', () => {
        expect(missCauses([s1])).toEqual({ total: 3, entry: 1, hovered: 1, unwarned: 1, hoveredInTime: 1 });
    });

    it('does not count a warning that is shorter than the load time as in time', () => {
        expect(missCauses([s2])).toEqual({ total: 1, entry: 0, hovered: 1, unwarned: 0, hoveredInTime: 0 });
    });

    it('adds up over sessions', () => {
        expect(missCauses([s1, s2])).toEqual({ total: 4, entry: 1, hovered: 2, unwarned: 1, hoveredInTime: 1 });
    });
});

describe('firstHoverBefore', () => {
    it('finds the earliest hover of the same page inside the window', () => {
        const s = build('h', [
            { t: 0, type: 'link_hover', toRoute: '/p' }, { t: 1500, type: 'link_hover', toRoute: '/p' },
            { t: 2000, type: 'link_hover', toRoute: '/m' }, { t: 2200, type: 'route_change', toRoute: '/p' },
        ]);
        expect(firstHoverBefore(s.events, 3, 5000)?.clientTs).toBe(0);
        expect(firstHoverBefore(s.events, 3, 1000)?.clientTs).toBe(1500);
        expect(firstHoverBefore(s.events, 3, 100)).toBeNull();
    });
});

describe('gapsByPage', () => {
    it('measures the time from one page change to the next, by the page being left', () => {
        const gaps = gapsByPage([s1]);
        expect(gaps.find((g) => g.route === '/p')).toEqual({ route: '/p', n: 2, medianMs: 3700, p90Ms: 43000, within30s: 0.5, within5min: 1 });
        expect(gaps.find((g) => g.route === '/d')).toEqual({ route: '/d', n: 2, medianMs: 1290, p90Ms: 10900, within30s: 1, within5min: 1 });
        expect(gaps.map((g) => g.route)).toEqual(['/d', '/m', '/p']);
    });
});
