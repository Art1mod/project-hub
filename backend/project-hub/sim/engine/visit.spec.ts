import 'reflect-metadata'; // the DTO module's class-validator decorators need it
import * as path from 'path';
import { TelemetryEventDto } from '../../src/telemetry/dto/create-telemetry-batch.dto';
import { sessionsToRows } from '../generate';
import { Activity, Visit } from '../plan/day-plan';
import { SimStep } from '../plan/steps';
import { createRng } from '../rng';
import { loadConfig } from '../scenario/config';
import { seedWorld } from '../scenario/seed-world';
import { buildTeam, Person } from '../scenario/team';
import { toStatRows } from '../stats';
import { hardChecks } from '../validate/hard-checks';
import { SimEvent } from './emit';
import { SimSession } from './session';
import { newMemory, PersonMemory, TabState } from './tab';
import { composeSteps, runVisit, VisitResult } from './visit';
import { WorldState } from './world-state';

const cfg = loadConfig(path.join(__dirname, '..', 'scenarios', 'day.json'));
const team = buildTeam(createRng(1), cfg, 'day-1');
const rows = seedWorld(createRng(1), team, new Date('2026-11-01T00:00:00Z'));
const orgIds = team.orgs.map((o) => o.id);
const [manager, , , worker] = team.users;
const assignees = team.users.filter((u) => u.persona === 'worker').map((u) => u.id);
const START = new Date('2026-12-07T08:00:00Z');
const SALT = 's'.repeat(32);
const MIN = 60_000;

const visit = (person: Person, over: Partial<Visit> = {}): Visit => ({
    id: 'v1', personId: person.id, kind: 'session', start: START, minutes: 4, dayType: 'regular', activityLevel: 1,
    activities: [], openTab: false, flagged: false, rare: [], ...over,
});

interface Run {
    events: SimEvent[];
    result: VisitResult;
    yields: number[];
}

function run(person: Person, steps: SimStep[], opts: { tab?: TabState; memory?: PersonMemory; world?: WorldState; visit?: Partial<Visit>; seed?: number } = {}): Run & { tab: TabState; world: WorldState } {
    const world = opts.world ?? new WorldState(rows);
    const memory = opts.memory ?? newMemory();
    const tab = opts.tab ?? new TabState('11111111-1111-4111-8111-111111111111', orgIds[0], memory);
    const events: SimEvent[] = [];
    const gen = runVisit({
        visit: visit(person, opts.visit), person, orgIds, assignees, tab, world, steps,
        params: cfg.levels[person.level], rng: createRng(opts.seed ?? 7), sink: { event: (_, e) => events.push(e) },
    });
    const yields: number[] = [];
    let next = gen.next();
    while (!next.done) {
        yields.push(next.value);
        next = gen.next();
    }
    return { events, result: next.value, yields, tab, world };
}

const ev = (r: Run): TelemetryEventDto[] => r.events.map((e) => e.event);
const of = (r: Run, type: string) => ev(r).filter((e) => e.type === type);
const actions = (r: Run, action: string) => ev(r).filter((e) => e.action === action);
const at = (e: TelemetryEventDto) => Date.parse(e.clientTs);

/** The checks every generated session must pass, through the server's own row builder. */
function problems(person: Person, events: SimEvent[]) {
    const session = { sessionId: '11111111-1111-4111-8111-111111111111', userId: person.id, events } as SimSession;
    const built = sessionsToRows([session], team, SALT, createRng(1));
    return hardChecks(toStatRows(built)).filter((c) => c.failures.length > 0);
}

const BROWSE: SimStep[] = [
    { do: 'dashboard' }, { do: 'filter', project: 'focus' }, { do: 'hover_urgent', count: 2 },
    { do: 'open_attention_row', task: 'urgent' }, { do: 'projects' }, { do: 'open_project', project: 'focus' },
    { do: 'sort', column: 'priority', clicks: 3 }, { do: 'page', to: 'next' }, { do: 'open_task', task: 'any' },
    { do: 'members' }, { do: 'settings' }, { do: 'profile' }, { do: 'dashboard' },
    { do: 'filter', project: 'all' }, { do: 'attention_all', pages: 2, open: false },
    { do: 'attention_all', pages: 2, open: true },
];

describe('runVisit: a fresh visit', () => {
    const r = run(worker, [{ do: 'projects' }]);

    it('starts a session on the dashboard in the first organization with an empty cache', () => {
        const [first, second, third] = ev(r);
        expect(first).toMatchObject({ type: 'session_start', detail: { viewport: 'lg', connection: 'fast' } });
        expect(second).toMatchObject({ type: 'route_change', toRoute: '/dashboard' });
        expect(second.fromRoute).toBeUndefined();
        expect(third).toMatchObject({ type: 'page_ready', toRoute: '/dashboard', cacheState: 'miss', detail: { result: 'ok' } });
        expect(at(first)).toBeGreaterThanOrEqual(START.getTime());
        expect(r.events.every((e) => e.orgId === orgIds[0])).toBe(true);
    });

    it('hovers the link, then changes route with its trigger and hidden time', () => {
        const change = ev(r).findIndex((e) => e.type === 'route_change' && e.toRoute === '/projects');
        expect(ev(r)[change]).toMatchObject({ trigger: 'sidebar', fromRoute: '/dashboard', detail: { hiddenMs: 0 } });
        expect(ev(r).slice(0, change)).toContainEqual(expect.objectContaining({ type: 'link_hover', toRoute: '/projects', trigger: 'sidebar' }));
        expect(ev(r)[change + 1]).toMatchObject({ type: 'page_ready', toRoute: '/projects' });
        expect(['hit', 'stale', 'miss']).toContain(ev(r)[change + 1].cacheState);
    });
});

describe('runVisit: organizations', () => {
    it('switches when the activity is in another organization', () => {
        const r = run(worker, composeSteps(
            [{ scenario: 'S-W3', variant: 1, org: 2 }], createRng(3), 'worker', cfg.levels.good, cfg.irregularity.offScript,
        ));
        const [switched] = actions(r, 'org_switch');
        expect(switched).toBeDefined();
        expect(r.events.find((e) => e.event === switched)!.orgId).toBe(orgIds[2]);
        expect(r.tab.orgId).toBe(orgIds[2]);
    });

    it('redirects from a project page when the organization changes, and switches back', () => {
        const r = run(worker, [{ do: 'projects' }, { do: 'open_project', project: 'focus' }, { do: 'switch_org', to: 1 }, { do: 'switch_org', to: 'back' }]);
        expect(of(r, 'route_change').map((e) => [e.toRoute, e.trigger])).toContainEqual(['/projects', 'redirect']);
        expect(actions(r, 'org_switch')).toHaveLength(2);
        expect(r.tab.orgId).toBe(orgIds[0]);
    });

    it('does nothing when already in the organization asked for', () => {
        expect(actions(run(worker, [{ do: 'switch_org', to: 0 }]), 'org_switch')).toEqual([]);
    });
});

describe('runVisit: returning to an open tab', () => {
    const memory = newMemory();
    const world = new WorldState(rows);
    const first = run(worker, [{ do: 'projects' }], { memory, world, visit: { minutes: 1 } });
    const later = new Date(START.getTime() + 20 * MIN);
    const second = run(worker, [{ do: 'dashboard' }], { tab: first.tab, memory, world, visit: { start: later, openTab: true, minutes: 1 }, seed: 8 });

    it('keeps the session, the page and the organization, and records the hidden time', () => {
        expect(of(second, 'session_start')).toEqual([]);
        const [change] = of(second, 'route_change');
        expect(change).toMatchObject({ fromRoute: '/projects', toRoute: '/dashboard' });
        expect((change.detail as { hiddenMs: number }).hiddenMs).toBeGreaterThan(15 * MIN);
        expect(change.dwellMs).toBeGreaterThan(15 * MIN);
    });

    it('is a valid session across both visits', () => {
        expect(problems(worker, [...first.events, ...second.events])).toEqual([]);
    });
});

describe('runVisit: dashboard filter', () => {
    it('emits the project size bucket and remembers the choice in a new tab', () => {
        const memory = newMemory();
        const a = run(worker, [{ do: 'filter', project: 'focus' }], { memory });
        const [change] = actions(a, 'project_filter_change');
        expect(change).toMatchObject({ entityType: 'project' });
        expect(['empty', 'small', 'medium', 'large']).toContain((change.detail as { projectSize: string }).projectSize);
        const b = run(worker, [{ do: 'filter', project: 'focus' }], { memory, seed: 9 });
        expect(actions(b, 'project_filter_change')).toEqual([]); // already selected: the select does not change
        const c = run(worker, [{ do: 'filter', project: 'all' }], { memory, seed: 10 });
        expect(actions(c, 'project_filter_change')[0]).toMatchObject({ detail: { projectSize: 'all' } });
        expect(actions(c, 'project_filter_change')[0].entityId).toBeUndefined();
    });
});

describe('runVisit: the dashboard lists and the task table', () => {
    const r = run(manager, BROWSE, { visit: { minutes: 12 } });

    it('gives attention rows a position and a trigger', () => {
        const rowHovers = of(r, 'link_hover').filter((e) => e.trigger === 'attention_row');
        expect(rowHovers.length).toBeGreaterThan(0);
        for (const h of rowHovers) expect(h.position).toBeGreaterThanOrEqual(1);
        expect(of(r, 'route_change').some((e) => e.trigger === 'attention_row' && e.toRoute === '/projects/:id')).toBe(true);
        expect(of(r, 'entity_open').some((e) => e.entityType === 'task' && e.trigger === 'attention_row')).toBe(true);
    });

    it('records the modal opening, paging and closing', () => {
        expect(actions(r, 'attention_modal_open')).toHaveLength(2);
        expect(actions(r, 'attention_modal_page')[0]).toMatchObject({ detail: { modalPage: 2 } });
        const closes = actions(r, 'attention_modal_close');
        expect(closes).toHaveLength(2);
        for (const c of closes) {
            expect((c.detail as { pagesViewed: number }).pagesViewed).toBe(2);
            expect(c.dwellMs).toBeGreaterThan(0);
        }
        expect(of(r, 'route_change').some((e) => e.trigger === 'attention_modal')).toBe(true);
    });

    it('records sorting through its three states and paging', () => {
        expect(actions(r, 'sort_change').map((e) => e.detail)).toEqual([
            { sortBy: 'priority', order: 'asc' }, { sortBy: 'priority', order: 'desc' }, { sortBy: 'priority', order: 'default' },
        ]);
        expect(of(r, 'page_change')[0]).toMatchObject({ page: 2, entityType: 'project', trigger: 'pagination' });
        expect(of(r, 'entity_open').some((e) => e.trigger === 'table_row')).toBe(true);
    });

    it('reaches every page asked for and passes every hard check', () => {
        const routes = new Set(of(r, 'route_change').map((e) => e.toRoute));
        expect(routes).toEqual(new Set(['/dashboard', '/projects', '/projects/:id', '/members', '/settings', '/profile']));
        expect(r.result.skipped).toEqual([]);
        expect(problems(manager, r.events)).toEqual([]);
    });
});

describe('runVisit: timing', () => {
    it.each([1, 4, 12])('lasts within 30%% of a planned %i minutes', (minutes) => {
        for (let seed = 1; seed <= 10; seed++) {
            const r = run(worker, [{ do: 'projects' }, { do: 'open_project', project: 'focus' }, { do: 'dashboard' }], { visit: { minutes }, seed });
            const lasted = (r.result.endedAt - START.getTime()) / MIN;
            expect(lasted).toBeGreaterThan(minutes * 0.7);
            expect(lasted).toBeLessThan(minutes * 1.3);
        }
    });

    it('gives up on remaining steps instead of running far over time', () => {
        const long: SimStep[] = Array.from({ length: 60 }, (_, i) => ({ do: i % 2 ? 'projects' : 'members' }));
        const r = run(worker, long, { visit: { minutes: 1 } });
        expect((r.result.endedAt - START.getTime()) / MIN).toBeLessThan(1.6);
        expect(r.result.skipped.length).toBeGreaterThan(0);
        expect(r.result.taken.length + r.result.skipped.length).toBe(60);
    });

    it('yields before every event, in non-decreasing time order', () => {
        const r = run(manager, BROWSE, { visit: { minutes: 12 } });
        expect(r.yields).toEqual([...r.yields].sort((a, b) => a - b));
        expect(r.yields[0]).toBe(START.getTime());
        expect(r.yields.length).toBeGreaterThan(r.events.length / 3);
    });

    it('is deterministic for a seed', () => {
        const again = () => run(manager, BROWSE, { visit: { minutes: 12 }, world: new WorldState(rows) }).events;
        expect(again()).toEqual(again());
    });
});

describe('runVisit: steps without a target', () => {
    it('skips them and carries on', () => {
        const empty = new WorldState({ ...rows, tasks: [] });
        const r = run(worker, [
            { do: 'hover_urgent', count: 2 }, { do: 'open_attention_row', task: 'mine' }, { do: 'attention_all', pages: 2, open: true },
            { do: 'projects' }, { do: 'open_project', project: 'focus' }, { do: 'page', to: 'next' }, { do: 'open_task', task: 'mine' }, { do: 'members' },
        ], { world: empty });
        expect(r.result.skipped).toEqual(['hover_urgent', 'open_attention_row', 'attention_all', 'page', 'open_task']);
        expect(of(r, 'route_change').at(-1)).toMatchObject({ toRoute: '/members' });
        expect(problems(worker, r.events)).toEqual([]);
    });

    it('skips project steps when the organization has no projects, and invitations for a worker', () => {
        const none = new WorldState({ ...rows, projects: [], tasks: [] });
        const r = run(worker, [{ do: 'open_project', project: 'focus' }, { do: 'filter', project: 'focus' }, { do: 'invitations' }], { world: none });
        expect(r.result.skipped).toEqual(['open_project', 'filter', 'invitations']);
    });

    it('moves off a project page that has disappeared', () => {
        const memory = newMemory();
        const world = new WorldState(rows);
        const first = run(worker, [{ do: 'projects' }, { do: 'open_project', project: 'focus' }], { memory, world });
        world.apply({ action: 'project_delete', projectId: first.tab.projectId!, at: START, rng: createRng(1) });
        const second = run(worker, [{ do: 'members' }], { tab: first.tab, memory, world, visit: { start: new Date(START.getTime() + 30 * MIN), openTab: true } });
        expect(of(second, 'route_change')[0]).toMatchObject({ toRoute: '/projects', trigger: 'redirect' });
    });
});

describe('runVisit: paging', () => {
    const tasksIn = (id: string) => rows.tasks.filter((t) => t.projectId === id).length;
    const projects = rows.projects.filter((p) => p.organizationId === orgIds[0]);
    const open = (projectId: string): SimStep[] => [{ do: 'open_project', project: { projectId } }];
    const next: SimStep = { do: 'page', to: 'next' };

    it('pages back from the last page instead of doing nothing', () => {
        const big = projects.find((p) => tasksIn(p.id!) > 20)!;
        const r = run(worker, [...open(big.id!), next, next, next, next], { visit: { minutes: 8 } });
        expect(of(r, 'page_change').map((e) => e.page)).toEqual([2, 3, 2, 3]);
        expect(r.result.skipped).toEqual([]);
    });

    it('skips paging in a table with one page', () => {
        const small = projects.find((p) => tasksIn(p.id!) <= 10)!;
        const r = run(worker, [...open(small.id!), next]);
        expect(of(r, 'page_change')).toEqual([]);
        expect(r.result.skipped).toEqual(['page']);
    });
});

describe('runVisit: editing', () => {
    const open: SimStep[] = [{ do: 'projects' }, { do: 'open_project', project: 'focus' }];
    const edit = (field: 'status' | 'priority' | 'assignee', via: 'panel' | 'row'): SimStep => ({ do: 'edit_task', task: 'any', field, via });
    const long = { visit: { minutes: 8 } };
    const firstProject = rows.projects[0].id!;

    it('saves status and priority from the row without opening the task', () => {
        const r = run(worker, [...open, edit('status', 'row'), edit('priority', 'row')], long);
        expect(actions(r, 'task_update').map((e) => e.detail)).toEqual([{ field: 'status' }, { field: 'priority' }]);
        for (const e of actions(r, 'task_update')) expect(e.entityType).toBe('task');
        expect(of(r, 'entity_open').filter((e) => e.entityType === 'task')).toEqual([]);
        expect(problems(worker, r.events)).toEqual([]);
    });

    it('changes the data it edits', () => {
        const world = new WorldState(rows);
        const task = world.tasksOf(firstProject).find((t) => t.status === 'TODO')!;
        const before = { status: task.status, priority: task.priority };
        run(worker, [
            { do: 'edit_task', task: { taskId: task.id }, field: 'status', via: 'panel' },
            { do: 'edit_task', task: { taskId: task.id }, field: 'priority', via: 'panel' },
        ], { world, ...long });
        expect(world.task(task.id)!.status).not.toBe(before.status);
        expect(world.task(task.id)!.priority).not.toBe(before.priority);
    });

    it('reassigns in the panel to another worker, even when asked for the row', () => {
        const world = new WorldState(rows);
        const task = world.tasksOf(firstProject)[0];
        const before = task.assigneeId;
        const r = run(manager, [{ do: 'edit_task', task: { taskId: task.id }, field: 'assignee', via: 'row' }], { world, ...long });
        expect(actions(r, 'task_update')[0].detail).toEqual({ field: 'assignee' });
        expect(of(r, 'entity_open').some((e) => e.entityId === task.id)).toBe(true);
        expect(assignees).toContain(world.task(task.id)!.assigneeId);
        expect(world.task(task.id)!.assigneeId).not.toBe(before);
    });

    it('creates a task and a project, and opens the new project', () => {
        const world = new WorldState(rows);
        const before = world.projectsOf(orgIds[0]).length;
        const r = run(manager, [{ do: 'projects' }, { do: 'create_project' }, { do: 'open_project', project: 'recent' }, { do: 'create_task' }], { world, ...long });
        expect(world.projectsOf(orgIds[0])).toHaveLength(before + 1);
        const [project] = actions(r, 'project_create');
        const [task] = actions(r, 'task_create');
        expect(project.entityType).toBe('project');
        expect(task.entityType).toBe('task');
        expect(world.task(task.entityId!)!.projectId).toBe(project.entityId);
        expect(problems(manager, r.events)).toEqual([]);
    });

    it('attaches a file to the open task with its size and upload time', () => {
        const r = run(worker, [{ do: 'open_attention_row', task: 'urgent' }, { do: 'attach' }], long);
        const [upload] = actions(r, 'attachment_upload');
        expect(upload).toMatchObject({ entityType: 'task' });
        expect(upload.bytes).toBeGreaterThan(0);
        expect(upload.latencyMs).toBeGreaterThan(0);
        expect(r.world.hasAttachment(upload.entityId!)).toBe(true);
    });

    it('invites from the invitations page and renames from settings', () => {
        const r = run(manager, [{ do: 'invite' }, { do: 'rename_org' }], long);
        expect(actions(r, 'invitation_create')).toHaveLength(1);
        expect(actions(r, 'org_update')).toHaveLength(1);
        expect(of(r, 'route_change').map((e) => e.toRoute)).toEqual(['/dashboard', '/invitations', '/settings']);
        expect(problems(manager, r.events)).toEqual([]);
    });

    it('never lets a worker create a project, invite or rename', () => {
        const world = new WorldState(rows);
        const before = world.projectsOf(orgIds[0]).length;
        const r = run(worker, [{ do: 'create_project' }, { do: 'invite' }, { do: 'rename_org' }], { world, ...long });
        expect(r.result.skipped).toEqual(['create_project', 'invite', 'rename_org']);
        expect(ev(r).filter((e) => e.type === 'action')).toEqual([]);
        expect(world.projectsOf(orgIds[0])).toHaveLength(before);
    });

    it('goes somewhere by mistake and comes back with the browser', () => {
        const r = run(worker, [...open, { do: 'wrong_turn' }], long);
        const changes = of(r, 'route_change');
        const back = changes.at(-1)!;
        expect(back).toMatchObject({ trigger: 'browser_history', toRoute: '/projects/:id' });
        expect(back.fromRoute).toBe(changes.at(-2)!.toRoute);
        expect(r.tab.projectId).toBeDefined();
        expect(problems(worker, r.events)).toEqual([]);
    });

    it('ends the session only on logout', () => {
        expect(of(run(worker, [{ do: 'leave', logout: false }]), 'session_end')).toEqual([]);
        const r = run(worker, [{ do: 'leave', logout: true }]);
        expect(of(r, 'session_end')).toHaveLength(1);
        expect(r.tab.ended).toBe(true);
    });
});

describe('composeSteps', () => {
    const plain = { ...cfg.levels.good, wrongTurn: 0, breadth: 0, sortUse: 0, filterUse: 0, pageUse: 0 };

    it('goes to the activity organization before a session activity', () => {
        const activities: Activity[] = [{ scenario: 'S-W3', variant: 1, org: 1 }];
        const steps = composeSteps(activities, createRng(1), 'worker', plain, 0);
        expect(steps[0]).toEqual({ do: 'switch_org', to: 1 });
        expect(steps.filter((s) => s.do === 'switch_org')).toHaveLength(1);
    });

    it('leaves a quick check where the person already is', () => {
        const activities: Activity[] = [{ scenario: 'S-Q1', variant: 1, org: 2 }];
        expect(composeSteps(activities, createRng(1), 'worker', plain, 0)).toEqual([{ do: 'dashboard' }]);
    });
});
