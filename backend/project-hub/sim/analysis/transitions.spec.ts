import { build } from './fixture';
import { toCsv, transitionRows } from './transitions';

const a = build('a', [
    { t: 0, type: 'route_change', toRoute: '/d' },
    { t: 1, type: 'link_hover', toRoute: '/p' },
    { t: 2, type: 'route_change', toRoute: '/p' },
    { t: 3, type: 'route_change', toRoute: '/d' },
], { role: 'ADMIN' });
const b = build('b', [{ t: 0, type: 'route_change', toRoute: '/d' }, { t: 1, type: 'route_change', toRoute: '/p' }], { role: 'MEMBER' });

describe('transitionRows', () => {
    it('counts page changes from the page before, by role, with ^ for the first page of a tab', () => {
        expect(transitionRows([a, b])).toEqual([
            { role: 'ADMIN', from: '/d', to: '/p', n: 1 },
            { role: 'ADMIN', from: '/p', to: '/d', n: 1 },
            { role: 'ADMIN', from: '^', to: '/d', n: 1 },
            { role: 'MEMBER', from: '/d', to: '/p', n: 1 },
            { role: 'MEMBER', from: '^', to: '/d', n: 1 },
        ]);
    });

    it('writes a csv with a header', () => {
        expect(toCsv(transitionRows([b]))).toBe('role,from,to,count\nMEMBER,/d,/p,1\nMEMBER,^,/d,1\n');
    });
});
