import * as path from 'path';
import { roleIn } from '../population';
import { createRng } from '../rng';
import { loadConfig } from './config';
import { buildTeam } from './team';

const cfg = loadConfig(path.join(__dirname, '..', 'scenarios', 'day.json'));
const team = (seed = 1, runId = 'day-1') => buildTeam(createRng(seed), cfg, runId);

describe('buildTeam', () => {
    it('builds 1 manager and 5 workers in 3 organizations', () => {
        const t = team();
        expect(t.orgs).toHaveLength(3);
        expect(t.users.map((u) => u.persona)).toEqual(['manager', 'worker', 'worker', 'worker', 'worker', 'worker']);
        expect(t.users.map((u) => u.level)).toEqual(['good', 'newbie', 'newbie', 'good', 'good', 'experienced']);
    });

    it('makes the manager owner of the first organization and admin in the others', () => {
        const t = team();
        expect(t.orgs.map((o) => roleIn(t.users[0], o.id))).toEqual(['OWNER', 'ADMIN', 'ADMIN']);
    });

    it('makes every worker a member of every organization', () => {
        const t = team();
        for (const u of t.users.slice(1)) {
            expect(t.orgs.map((o) => roleIn(u, o.id))).toEqual(['MEMBER', 'MEMBER', 'MEMBER']);
        }
    });

    it('starts everyone in the first organization', () => {
        const t = team();
        for (const u of t.users) {
            expect(u.homeOrgId).toBe(t.orgs[0].id);
            expect(u.memberships[0].orgId).toBe(t.orgs[0].id);
        }
    });

    it('gives each person a lasting start-time habit within 30 minutes', () => {
        const shifts = team().users.map((u) => u.startShiftMin);
        for (const s of shifts) expect(Math.abs(s)).toBeLessThanOrEqual(30);
        expect(new Set(shifts).size).toBeGreaterThan(1);
    });

    it('is identical for the same seed and run id', () => {
        expect(team()).toEqual(team());
    });

    it('gives another run id different ids and emails', () => {
        const a = team(1, 'day-1');
        const b = team(1, 'day-2');
        const ids = (t: typeof a) => [...t.orgs.map((o) => o.id), ...t.users.map((u) => u.id)];
        expect(ids(a).filter((x) => ids(b).includes(x))).toEqual([]);
        const emails = new Set(a.users.map((u) => u.email));
        expect(b.users.filter((u) => emails.has(u.email))).toEqual([]);
        for (const u of a.users) expect(u.email).toMatch(/@sim\.invalid$/);
    });
});
