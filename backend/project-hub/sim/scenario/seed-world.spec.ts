import * as path from 'path';
import { createRng } from '../rng';
import { NO_LOGIN_PASSWORD } from '../world-db';
import { loadConfig } from './config';
import { seedWorld } from './seed-world';
import { buildTeam } from './team';

const cfg = loadConfig(path.join(__dirname, '..', 'scenarios', 'day.json'));
const BASE = new Date('2026-11-01T00:00:00Z');

const build = (seed = 1, runId = 'day-1') => {
    const team = buildTeam(createRng(seed), cfg, runId);
    return { team, rows: seedWorld(createRng(seed), team, BASE) };
};

const isUrgentOpen = (t: { status?: string; priority?: string }) =>
    (t.status === 'TODO' || t.status === 'IN_PROGRESS') && (t.priority === 'HIGH' || t.priority === 'URGENT');

describe.each([1, 2, 3, 4, 5])('seedWorld with seed %i', (seed) => {
    const { team, rows } = build(seed);
    const projectsOf = (orgId: string) => rows.projects.filter((p) => p.organizationId === orgId);
    const tasksOf = (orgId: string) => {
        const ids = new Set(projectsOf(orgId).map((p) => p.id));
        return rows.tasks.filter((t) => ids.has(t.projectId));
    };

    it('gives every organization 4 projects, one of them longer than two pages', () => {
        for (const org of team.orgs) {
            expect(projectsOf(org.id)).toHaveLength(4);
            const sizes = projectsOf(org.id).map((p) => rows.tasks.filter((t) => t.projectId === p.id).length);
            expect(Math.max(...sizes)).toBeGreaterThan(20);
            expect(Math.min(...sizes)).toBeGreaterThan(0);
        }
    });

    it('has more than 10 open high or urgent tasks per organization', () => {
        for (const org of team.orgs) expect(tasksOf(org.id).filter(isUrgentOpen).length).toBeGreaterThan(10);
    });

    it('assigns every worker at least 3 tasks in every organization', () => {
        for (const org of team.orgs) {
            for (const worker of team.users.filter((u) => u.persona === 'worker')) {
                expect(tasksOf(org.id).filter((t) => t.assigneeId === worker.id).length).toBeGreaterThanOrEqual(3);
            }
        }
    });

    it('only assigns members of the organization', () => {
        const member = new Set(rows.memberships.map((m) => `${m.organizationId}:${m.userId}`));
        for (const org of team.orgs) {
            for (const t of tasksOf(org.id)) if (t.assigneeId) expect(member.has(`${org.id}:${t.assigneeId}`)).toBe(true);
        }
    });

    it('uses unique ids and unique task titles within a project', () => {
        const ids = [...rows.organizations, ...rows.users, ...rows.memberships, ...rows.projects, ...rows.tasks].map((r) => r.id);
        expect(new Set(ids).size).toBe(ids.length);
        const titles = rows.tasks.map((t) => `${t.projectId}|${t.title}`);
        expect(new Set(titles).size).toBe(titles.length);
    });
});

describe('seedWorld', () => {
    it('creates the team with logins that cannot be used', () => {
        const { team, rows } = build();
        expect(rows.users.map((u) => u.id)).toEqual(team.users.map((u) => u.id));
        expect(new Set(rows.users.map((u) => u.password))).toEqual(new Set([NO_LOGIN_PASSWORD]));
        expect(rows.organizations.map((o) => o.id)).toEqual(team.orgs.map((o) => o.id));
        expect(rows.memberships).toHaveLength(18);
    });

    it('is identical for the same seed', () => {
        expect(build().rows).toEqual(build().rows);
    });

    it('differs for another seed', () => {
        const titles = (seed: number) => build(seed).rows.tasks.map((t) => `${t.title}|${t.status}|${t.priority}`);
        expect(titles(2)).not.toEqual(titles(1));
    });

    it('gives another run id different project and task ids', () => {
        const ids = (runId: string) => {
            const { rows } = build(1, runId);
            return [...rows.projects, ...rows.tasks, ...rows.memberships].map((r) => r.id);
        };
        const other = new Set(ids('day-2'));
        expect(ids('day-1').filter((id) => other.has(id))).toEqual([]);
    });

    it('dates everything within the 30 days of history', () => {
        const { rows } = build();
        for (const t of rows.tasks) {
            const age = new Date(t.createdAt!).getTime() - BASE.getTime();
            expect(age).toBeGreaterThanOrEqual(0);
            expect(age).toBeLessThan(30 * 86_400_000);
        }
    });
});
