import { TelemetryEventDto } from '../../src/telemetry/dto/create-telemetry-batch.dto';
import { CAL } from '../calibration';
import { canSeeRoute, isManager } from '../permissions';
import { roleIn } from '../population';
import { stepsFor } from '../plan/activities';
import { Activity, Visit } from '../plan/day-plan';
import { ProjectSelector, SimStep, TaskSelector } from '../plan/steps';
import { Rng } from '../rng';
import { LevelParams, TeamPersona } from '../scenario/config';
import { Person } from '../scenario/team';
import { CacheContext, PageRoute } from './cache-model';
import { AMBIENT_HOVER_P, clamp, EventClock, EventFields, latencyMs, MAX_DWELL_MS, SimEvent, thinkMs } from './emit';
import { attentionTarget, donutTarget, HoverTarget, hoverTargets, navTarget, projectRowTarget } from './hover';
import { TabState } from './tab';
import { StateTask, WorldState } from './world-state';

export interface Sink {
    event(personId: string, e: SimEvent): void;
}

export interface VisitInput {
    visit: Visit;
    person: Person;
    orgIds: string[];
    /** Who a task can be given to. */
    assignees: string[];
    tab: TabState;
    world: WorldState;
    steps: SimStep[];
    params: LevelParams;
    rng: Rng;
    sink: Sink;
}

export interface VisitResult {
    taken: SimStep['do'][];
    /** Steps with nothing to act on, or left out because the visit ran out of time. */
    skipped: SimStep['do'][];
    endedAt: number;
}

/** A visit stops starting new steps once it is this far past its planned length. */
const OVERRUN = 1.25;
const MODAL_PAGE_SIZE = 10;
const HOVERS_P90_FACTOR = 2.5;
/** Chance of reaching a filtered project through the dashboard chart instead of the projects list. */
const VIA_CHART_P = 0.4;
const RECENT_KEPT = 20;
const NEXT_STATUS = { TODO: 'IN_PROGRESS', IN_PROGRESS: 'DONE', DONE: 'IN_PROGRESS' } as const;
/** Priorities are mostly raised; an urgent task can only go down. */
const NEXT_PRIORITY = { LOW: 'MEDIUM', MEDIUM: 'HIGH', HIGH: 'URGENT', URGENT: 'HIGH' } as const;
const WRONG_TURN_ROUTES: PageRoute[] = ['/dashboard', '/projects', '/members', '/settings', '/profile'];

/** The steps of a visit: go to the activity's organization, then do it. A quick check stays put. */
export function composeSteps(activities: Activity[], rng: Rng, persona: TeamPersona, params: LevelParams, offScript: number): SimStep[] {
    return activities.flatMap((a) => {
        const steps = stepsFor(a, rng, persona, params, offScript);
        return a.scenario === 'S-Q1' ? steps : [{ do: 'switch_org', to: a.org } as SimStep, ...steps];
    });
}

/** Steps that take time on the current page first, and are counted as taken or skipped. */
const isTimed = (s: SimStep) => s.do !== 'switch_org' && s.do !== 'leave';

type Gen<T = void> = Generator<number, T, void>;

interface ClickOptions {
    /** Runs after the click, before the page changes (a modal closing as it unmounts). */
    leaving?: () => void;
}

/**
 * Walks one visit on a simulated clock. It yields the time of its next look at shared data, and reads
 * or changes anything only after it is resumed, so several visits can be advanced in time order.
 */
class VisitRunner {
    private readonly clock: EventClock;
    private readonly tab: TabState;
    private readonly rng: Rng;
    private readonly world: WorldState;
    private sent = 0;
    private hoverBudget = 1;
    private hoversUsed = 0;

    constructor(private readonly input: VisitInput) {
        this.tab = input.tab;
        this.rng = input.rng;
        this.world = input.world;
        const start = Math.max(input.visit.start.getTime(), this.tab.lastActiveAt ?? 0);
        const session = this.tab.started ? null : ({ type: 'session_start', detail: { viewport: 'lg', connection: 'fast' } } as EventFields);
        this.clock = new EventClock(start, session);
    }

    private get t() {
        return this.clock.t;
    }

    private get role() {
        return roleIn(this.input.person, this.tab.orgId);
    }

    private get filter(): string | undefined {
        const id = this.tab.memory.filterByOrg.get(this.tab.orgId);
        return id && this.world.project(id) ? id : undefined;
    }

    private ctx(): CacheContext {
        return { orgId: this.tab.orgId, projectId: this.tab.projectId, dashboardFilter: this.filter };
    }

    private emit(fields: Partial<TelemetryEventDto>): void {
        this.clock.emit(this.tab.orgId, fields as EventFields);
        for (const e of this.clock.events.slice(this.sent)) this.input.sink.event(this.input.person.id, e);
        this.sent = this.clock.events.length;
    }

    private action(action: TelemetryEventDto['action'], extra: Partial<TelemetryEventDto> = {}): void {
        this.emit({ type: 'action', action, ...extra });
        this.tab.cache.invalidate(action!, this.ctx(), this.t);
    }

    // ---- time (every advance yields, so nothing is read at a time that has not come) ----

    private *wait(ms: number): Gen {
        this.clock.wait(ms);
        yield this.t;
    }

    private *think(scale = 1): Gen {
        yield* this.wait(thinkMs(this.rng, scale * this.input.params.dwellFactor));
    }

    /** Reading the current page: silent time, with a hover now and then. */
    private *dwell(ms: number): Gen {
        const end = this.t + Math.round(ms);
        const p = this.tab.route ? AMBIENT_HOVER_P[this.tab.route] ?? 0.3 : 0;
        for (;;) {
            const gap = clamp(this.rng.lognormal(CAL.gapMs.median, CAL.gapMs.p90), 150, 60_000);
            if (this.t + gap >= end) break;
            yield* this.wait(gap);
            // Keep one hover of the budget for the link that is eventually clicked.
            if (this.hoversUsed < this.hoverBudget - 1 && this.rng.chance(p)) this.ambientHover();
        }
        if (end > this.t) yield* this.wait(end - this.t);
    }

    // ---- hovers and navigation ----

    private hoverNow(target: HoverTarget): void {
        const event = this.tab.hovers.hover(target, this.tab.route, this.t);
        if (!event) return;
        this.clock.t = Math.max(this.t, Date.parse(event.clientTs));
        const { clientTs: _, ...fields } = event;
        this.emit(fields);
        this.hoversUsed++;
    }

    /** Hovers `target`, waiting out its cooldown first. */
    private *hover(target: HoverTarget): Gen {
        const ready = Math.ceil(this.tab.hovers.readyAt(target.to));
        if (ready > this.t) yield* this.wait(ready - this.t);
        this.hoverNow(target);
    }

    private ambientHover(): void {
        if (!this.tab.route) return;
        const view = { orgId: this.tab.orgId, role: this.role, projectId: this.tab.projectId, dashboardFilter: this.filter };
        const targets = hoverTargets(this.tab.route, this.world, view).filter((h) => h.toRoute !== this.tab.route);
        if (targets.length > 0) this.hoverNow(this.rng.pick(targets));
    }

    private *click(target: HoverTarget, opts: ClickOptions = {}): Gen {
        for (let i = this.hoversUsed; i < this.hoverBudget - 1; i++) {
            yield* this.wait(this.rng.uniform(200, 1200));
            this.ambientHover();
        }
        yield* this.wait(this.rng.uniform(150, 900));
        yield* this.hover(target);
        yield* this.wait(clamp(this.rng.lognormal(CAL.hoverLagMs.median, CAL.hoverLagMs.p90), 100, 1500));
        if (opts.leaving) {
            opts.leaving();
            yield* this.wait(this.rng.uniform(1, 8)); // the old page unmounts before the new one reports
        }
        const task = target.entity?.entityType === 'task' ? target.entity.entityId : undefined;
        const projectId = target.toRoute !== '/projects/:id' ? undefined
            : task ? this.world.task(task)?.projectId : target.entity?.entityId;
        yield* this.arrive(target.toRoute, { trigger: target.trigger, projectId, page: target.entity?.page, task });
    }

    private *arrive(
        toRoute: PageRoute,
        opts: { trigger?: TelemetryEventDto['trigger']; projectId?: string; page?: number; task?: string } = {},
    ): Gen {
        const { tab } = this;
        const at = this.t;
        this.emit({
            type: 'route_change',
            fromRoute: tab.route ?? undefined,
            toRoute,
            dwellMs: tab.lastRouteAt === null ? undefined : Math.min(at - tab.lastRouteAt, MAX_DWELL_MS),
            trigger: opts.trigger,
            detail: tab.route ? { hiddenMs: Math.min(Math.round(tab.hiddenMs), MAX_DWELL_MS) } : undefined,
        });
        tab.hiddenMs = 0;
        tab.route = toRoute;
        tab.lastRouteAt = at;
        tab.projectId = toRoute === '/projects/:id' ? opts.projectId : undefined;
        tab.page = opts.page ?? 1;
        tab.sort = null;
        tab.openTask = undefined;
        this.hoversUsed = 0;
        const mean = this.input.params.hoversPerNav;
        this.hoverBudget = clamp(Math.round(this.rng.lognormal(mean, mean * HOVERS_P90_FACTOR)), 1, CAL.hoversPerNav.max);

        if (tab.projectId) {
            this.remember(tab.memory.recentProjects, tab.projectId);
            this.emit({ type: 'entity_open', entityType: 'project', entityId: tab.projectId });
        }
        const state = tab.cache.mount(toRoute, this.ctx(), at);
        if (state) {
            const latency = latencyMs(this.rng, state);
            yield* this.wait(latency);
            this.emit({ type: 'page_ready', toRoute, latencyMs: latency, cacheState: state, detail: { result: 'ok' } });
        }
        if (opts.task) this.openPanel(opts.task, opts.trigger);
    }

    private remember(list: string[], id: string): void {
        const at = list.indexOf(id);
        if (at >= 0) list.splice(at, 1);
        list.push(id);
        if (list.length > RECENT_KEPT) list.shift();
    }

    private openPanel(taskId: string, trigger: TelemetryEventDto['trigger']): void {
        this.emit({ type: 'entity_open', entityType: 'task', entityId: taskId, trigger });
        this.tab.cache.taskPanelOpened(this.ctx(), this.t);
        this.tab.openTask = taskId;
        this.remember(this.tab.memory.recentTasks, taskId);
    }

    private *goNav(route: PageRoute): Gen {
        if (this.tab.route !== route) yield* this.click(navTarget(route));
    }

    // ---- choosing targets from the data as it is now ----

    private myTasks(tasks: StateTask[]): StateTask[] {
        return tasks.filter((t) => t.assigneeId === this.input.person.id);
    }

    private focusProject(): string | undefined {
        const { orgId, memory } = this.tab;
        const known = memory.focusByOrg.get(orgId);
        if (known && this.world.project(known)) return known;
        const score = (id: string) => {
            const tasks = this.world.tasksOf(id);
            return this.myTasks(tasks).length * 1000 + tasks.length;
        };
        const best = this.world.projectsOf(orgId).map((p) => p.id).sort((a, b) => score(b) - score(a))[0];
        if (best) memory.focusByOrg.set(orgId, best);
        return best;
    }

    private project(selector: ProjectSelector): string | undefined {
        const here = this.world.projectsOf(this.tab.orgId).map((p) => p.id);
        if (typeof selector === 'object') return here.includes(selector.projectId) ? selector.projectId : undefined;
        const focus = this.focusProject();
        if (selector === 'focus') return focus;
        if (selector === 'recent') return [...this.tab.memory.recentProjects].reverse().find((id) => here.includes(id)) ?? focus;
        const others = here.filter((id) => id !== (this.tab.projectId ?? focus));
        return others.length > 0 ? this.rng.pick(others) : focus;
    }

    private visibleTasks(): StateTask[] {
        if (this.tab.route !== '/projects/:id' || !this.tab.projectId) return [];
        const from = (this.tab.page - 1) * CAL.tasksPerPage;
        return this.world.tasksOf(this.tab.projectId, this.tab.sort).slice(from, from + CAL.tasksPerPage);
    }

    private pickFrom(...pools: (() => StateTask[])[]): StateTask | undefined {
        for (const pool of pools) {
            const tasks = pool();
            if (tasks.length > 0) return this.rng.pick(tasks);
        }
        return undefined;
    }

    private task(selector: TaskSelector): StateTask | undefined {
        const here = this.world.projectsOf(this.tab.orgId);
        const inOrg = (t: StateTask | undefined): t is StateTask => !!t && here.some((p) => p.id === t.projectId);
        if (typeof selector === 'object') {
            const t = this.world.task(selector.taskId);
            return inOrg(t) ? t : undefined;
        }
        const current = this.tab.route === '/projects/:id' && this.tab.projectId ? this.world.tasksOf(this.tab.projectId) : [];
        switch (selector) {
            case 'recent':
                return [...this.tab.memory.recentTasks].reverse().map((id) => this.world.task(id)).find(inOrg) ?? this.task('any');
            case 'mine':
                return this.pickFrom(
                    () => this.myTasks(current),
                    () => this.myTasks(here.flatMap((p) => this.world.tasksOf(p.id))),
                );
            case 'urgent': {
                const urgent = this.world.attention(this.tab.orgId, undefined, Number.MAX_SAFE_INTEGER).map((a) => this.world.task(a.taskId)!);
                return this.pickFrom(
                    () => urgent.filter((t) => current.some((c) => c.id === t.id)),
                    () => urgent.slice(0, CAL.attentionTake),
                );
            }
            case 'any': {
                const focus = this.focusProject();
                return this.pickFrom(
                    () => this.visibleTasks(),
                    () => (focus ? this.world.tasksOf(focus).slice(0, CAL.tasksPerPage) : []),
                );
            }
        }
    }

    private *openProject(projectId: string): Gen {
        if (this.tab.route === '/projects/:id' && this.tab.projectId === projectId) return;
        if (this.tab.route === '/dashboard' && this.filter === projectId && this.rng.chance(VIA_CHART_P)) {
            yield* this.click(donutTarget(this.filter));
            return;
        }
        if (this.tab.route !== '/projects') {
            yield* this.goNav('/projects');
            yield* this.think(0.2);
        }
        yield* this.click(projectRowTarget(projectId));
    }

    /** Stays on a project page, or opens the focus project first. False if there is none. */
    private *onProjectPage(): Gen<boolean> {
        if (this.tab.route === '/projects/:id' && this.tab.projectId && this.world.project(this.tab.projectId)) return true;
        const focus = this.focusProject();
        if (!focus) return false;
        yield* this.openProject(focus);
        return true;
    }

    private *goToPage(page: number): Gen {
        yield* this.wait(clamp(this.rng.lognormal(CAL.pageChangeGapMs.median, CAL.pageChangeGapMs.p90), 150, 20_000));
        this.emit({ type: 'page_change', page, entityType: 'project', entityId: this.tab.projectId, trigger: 'pagination' });
        this.tab.page = page;
        this.tab.openTask = undefined;
    }

    /** Brings the task's row into view, without opening the task. */
    private *showTask(task: StateTask): Gen {
        yield* this.openProject(task.projectId);
        const page = this.world.pageOf(task.id, this.tab.sort);
        if (page !== this.tab.page) yield* this.goToPage(page);
    }

    private *openTask(task: StateTask): Gen {
        yield* this.showTask(task);
        if (this.tab.openTask === task.id) return;
        yield* this.think(0.4);
        this.openPanel(task.id, 'table_row');
    }

    // ---- changes ----

    private *editTask(s: Extract<SimStep, { do: 'edit_task' }>): Gen<boolean> {
        const task = this.task(s.task) ?? this.task('any');
        if (!task) return false;
        // The table row has status and priority only; the assignee is changed in the side panel.
        if (s.field === 'assignee' || s.via === 'panel') yield* this.openTask(task);
        else yield* this.showTask(task);
        yield* this.think(1);
        if (!this.world.task(task.id)) return false;
        const at = new Date(this.t);
        if (s.field === 'assignee') {
            const others = this.input.assignees.filter((id) => id !== task.assigneeId);
            if (others.length === 0) return false;
            this.world.assign(task.id, this.rng.pick(others), at);
        } else {
            const change = s.field === 'status' ? { status: NEXT_STATUS[task.status] } : { priority: NEXT_PRIORITY[task.priority] };
            this.world.apply({ action: 'task_update', taskId: task.id, at, rng: this.rng, ...change });
        }
        this.action('task_update', { entityType: 'task', entityId: task.id, detail: { field: s.field } });
        // A task that moved to another page takes its open panel with it.
        if (this.world.pageOf(task.id, this.tab.sort) !== this.tab.page) this.tab.openTask = undefined;
        return true;
    }

    private *createTask(): Gen<boolean> {
        if (!(yield* this.onProjectPage())) return false;
        yield* this.think(1.5);
        const id = this.rng.uuid();
        this.world.apply({ action: 'task_create', projectId: this.tab.projectId!, taskId: id, title: 'New task', at: new Date(this.t), rng: this.rng });
        this.remember(this.tab.memory.recentTasks, id);
        this.action('task_create', { entityType: 'task', entityId: id });
        return true;
    }

    private *createProject(): Gen<boolean> {
        if (!isManager(this.role)) return false;
        yield* this.goNav('/projects');
        yield* this.think(1.5);
        const id = this.rng.uuid();
        this.world.apply({ action: 'project_create', orgId: this.tab.orgId, projectId: id, name: 'New project', at: new Date(this.t), rng: this.rng });
        this.remember(this.tab.memory.recentProjects, id);
        this.action('project_create', { entityType: 'project', entityId: id });
        return true;
    }

    private *attach(): Gen<boolean> {
        const open = this.tab.openTask ? this.world.task(this.tab.openTask) : undefined;
        const task = open ?? this.task('recent');
        if (!task) return false;
        if (!open) yield* this.openTask(task);
        yield* this.think(1.2);
        const latency = this.rng.int(CAL.uploadLatencyMs.min, CAL.uploadLatencyMs.max);
        yield* this.wait(latency);
        if (!this.world.task(task.id)) return false;
        const bytes = this.rng.int(CAL.uploadBytes.min, CAL.uploadBytes.max);
        this.world.apply({
            action: 'attachment_upload', taskId: task.id, attachmentId: this.rng.uuid(), uploaderId: this.input.person.id,
            bytes, at: new Date(this.t), rng: this.rng,
        });
        this.action('attachment_upload', { entityType: 'task', entityId: task.id, latencyMs: latency, bytes });
        return true;
    }

    /** The invite form and the rename form, both for managers only. */
    private *managerForm(route: '/invitations' | '/settings', action: 'invitation_create' | 'org_update'): Gen<boolean> {
        if (!isManager(this.role)) return false;
        yield* this.goNav(route);
        yield* this.think(1.5);
        this.action(action);
        return true;
    }

    /** A wrong click, noticed after a moment and undone with the browser's back button. */
    private *wrongTurn(): Gen<boolean> {
        const { route, projectId, page, sort } = this.tab;
        if (!route) return false;
        yield* this.click(navTarget(this.rng.pick(WRONG_TURN_ROUTES.filter((r) => r !== route))));
        yield* this.wait(this.rng.uniform(800, 3000));
        if (projectId && !this.world.project(projectId)) return true;
        yield* this.arrive(route, { trigger: 'browser_history', projectId, page });
        this.tab.sort = sort;
        return true;
    }

    // ---- steps ----

    /** Returns false when there is nothing the step could act on. */
    private *step(s: SimStep): Gen<boolean> {
        switch (s.do) {
            case 'dashboard':
                yield* this.goNav('/dashboard');
                for (let i = this.rng.int(0, 2); i > 0; i--) {
                    yield* this.wait(this.rng.uniform(300, 2000));
                    this.ambientHover();
                }
                return true;
            case 'filter':
                return yield* this.filterDashboard(s.project);
            case 'hover_urgent': {
                yield* this.goNav('/dashboard');
                const rows = this.world.attention(this.tab.orgId, this.filter);
                if (rows.length === 0) return false;
                for (let i = 0; i < Math.min(s.count, rows.length); i++) {
                    yield* this.wait(this.rng.uniform(400, 2000));
                    yield* this.hover(attentionTarget(rows[i], 'attention_row', i + 1));
                }
                return true;
            }
            case 'open_attention_row': {
                yield* this.goNav('/dashboard');
                yield* this.think(0.4);
                const rows = this.world.attention(this.tab.orgId, this.filter);
                const row = this.pickRow(rows.map((r) => r.taskId), s.task);
                if (row < 0) return false;
                yield* this.click(attentionTarget(rows[row], 'attention_row', row + 1));
                return true;
            }
            case 'attention_all':
                return yield* this.showAll(s.pages, s.open);
            case 'projects':
                yield* this.goNav('/projects');
                return true;
            case 'open_project': {
                const id = this.project(s.project);
                if (!id) return false;
                yield* this.openProject(id);
                return true;
            }
            case 'page': {
                if (!(yield* this.onProjectPage())) return false;
                const last = this.world.pageCount(this.tab.projectId!);
                // "Next" on the last page: a person browsing pages back instead.
                const page = s.to !== 'next' ? s.to : this.tab.page < last ? this.tab.page + 1 : this.tab.page - 1;
                if (page < 1 || page > last || page === this.tab.page) return false;
                yield* this.goToPage(page);
                return true;
            }
            case 'sort': {
                if (!(yield* this.onProjectPage())) return false;
                for (let i = 0; i < s.clicks; i++) {
                    yield* this.think(0.4);
                    const sort = this.tab.sort;
                    // The column header cycles off -> ascending -> descending -> off.
                    const order = sort?.by !== s.column ? 'asc' : sort.order === 'asc' ? 'desc' : 'default';
                    this.action('sort_change', { detail: { sortBy: s.column, order } });
                    this.tab.sort = order === 'default' ? null : { by: s.column, order };
                    this.tab.page = 1;
                    this.tab.openTask = undefined;
                }
                return true;
            }
            case 'open_task': {
                const task = this.task(s.task);
                if (!task) return false;
                yield* this.openTask(task);
                return true;
            }
            case 'members':
                yield* this.goNav('/members');
                return true;
            case 'settings':
                yield* this.goNav('/settings');
                return true;
            case 'profile':
                yield* this.goNav('/profile');
                return true;
            case 'invitations':
                if (!canSeeRoute(this.role, '/invitations')) return false;
                yield* this.goNav('/invitations');
                return true;
            case 'edit_task':
                return yield* this.editTask(s);
            case 'create_task':
                return yield* this.createTask();
            case 'create_project':
                return yield* this.createProject();
            case 'attach':
                return yield* this.attach();
            case 'invite':
                return yield* this.managerForm('/invitations', 'invitation_create');
            case 'rename_org':
                return yield* this.managerForm('/settings', 'org_update');
            case 'wrong_turn':
                return yield* this.wrongTurn();
            case 'switch_org':
                yield* this.switchOrg(s.to);
                return true;
            case 'leave':
                if (s.logout) {
                    yield* this.think(0.3);
                    this.emit({ type: 'session_end' });
                    this.tab.ended = true;
                }
                return true;
        }
    }

    private *filterDashboard(selector: ProjectSelector | 'all'): Gen<boolean> {
        const id = selector === 'all' ? undefined : this.project(selector);
        if (selector !== 'all' && !id) return false;
        yield* this.goNav('/dashboard');
        yield* this.think(0.5);
        if (id === this.filter) return true; // the select does not change
        if (id) this.tab.memory.filterByOrg.set(this.tab.orgId, id);
        else this.tab.memory.filterByOrg.delete(this.tab.orgId);
        this.tab.cache.observe('/dashboard', this.ctx(), this.t);
        yield* this.wait(latencyMs(this.rng, 'miss')); // the app reports the change once the numbers load
        const size = id ? this.world.tasksOf(id).length : 0;
        const projectSize = !id ? 'all' : size === 0 ? 'empty' : size < 10 ? 'small' : size < 50 ? 'medium' : 'large';
        this.action('project_filter_change', { ...(id && { entityType: 'project', entityId: id }), detail: { projectSize } });
        return true;
    }

    private pickRow(taskIds: string[], selector: TaskSelector): number {
        if (taskIds.length === 0) return -1;
        if (typeof selector === 'object') return taskIds.indexOf(selector.taskId);
        const indexes = taskIds.map((_, i) => i);
        if (selector === 'mine') {
            const mine = indexes.filter((i) => this.world.task(taskIds[i])!.assigneeId === this.input.person.id);
            return mine.length > 0 ? this.rng.pick(mine) : -1;
        }
        if (selector === 'recent') {
            const known = indexes.find((i) => this.tab.memory.recentTasks.includes(taskIds[i]));
            if (known !== undefined) return known;
        }
        // The list is ordered most pressing first, so the top rows are picked more often.
        return this.rng.weighted(indexes.map((i) => [i, 1 / (i + 1)] as const));
    }

    /** The dashboard's "show all" modal. */
    private *showAll(pages: number, open: boolean): Gen<boolean> {
        yield* this.goNav('/dashboard');
        yield* this.think(0.4);
        const rows = () => this.world.attention(this.tab.orgId, this.filter, Number.MAX_SAFE_INTEGER);
        if (rows().length === 0) return false;
        const openedAt = this.t;
        let page = 1;
        const shown = () => rows().slice((page - 1) * MODAL_PAGE_SIZE, page * MODAL_PAGE_SIZE);
        const close = () =>
            this.action('attention_modal_close', { dwellMs: Math.min(this.t - openedAt, MAX_DWELL_MS), detail: { pagesViewed: page } });
        this.action('attention_modal_open');
        for (;;) {
            for (let i = this.rng.int(1, 2); i > 0; i--) {
                yield* this.wait(this.rng.uniform(500, 2500));
                const list = shown();
                if (list.length === 0) break;
                const k = this.rng.int(0, list.length - 1);
                this.hoverNow(attentionTarget(list[k], 'attention_modal', k + 1));
            }
            if (page >= pages || page * MODAL_PAGE_SIZE >= rows().length) break;
            yield* this.think(0.5);
            page++;
            this.action('attention_modal_page', { detail: { modalPage: page } });
        }
        yield* this.think(0.5);
        const list = shown();
        if (open && list.length > 0) {
            const k = this.rng.int(0, list.length - 1);
            yield* this.click(attentionTarget(list[k], 'attention_modal', k + 1), { leaving: close });
        } else {
            close();
        }
        return true;
    }

    private *switchOrg(to: number | 'other' | 'back'): Gen {
        const { tab } = this;
        const others = this.input.orgIds.filter((id) => id !== tab.orgId);
        const target = to === 'other' ? (others.length > 0 ? this.rng.pick(others) : undefined)
            : to === 'back' ? tab.previousOrgId
                : this.input.orgIds[to];
        if (!target || target === tab.orgId) return;
        yield* this.think(0.5);
        tab.previousOrgId = tab.orgId;
        tab.orgId = target;
        tab.openTask = undefined;
        this.action('org_switch'); // attributed to the organization switched to
        if (tab.route === '/projects/:id') {
            yield* this.wait(this.rng.uniform(100, 400));
            yield* this.arrive('/projects', { trigger: 'redirect' });
        } else if (tab.route) {
            tab.cache.observe(tab.route, this.ctx(), this.t);
        }
    }

    // ---- the visit ----

    private *open(): Gen {
        yield this.t;
        const { tab } = this;
        if (!tab.started) {
            tab.started = true;
            yield* this.arrive('/dashboard'); // "/" redirects to the dashboard
            return;
        }
        // Back to a tab left open: the page still shows, and its data refetches.
        tab.hiddenMs += Math.max(0, this.t - (tab.lastActiveAt ?? this.t));
        if (tab.route) tab.cache.observe(tab.route, this.ctx(), this.t);
        if (tab.route === '/projects/:id' && !this.world.project(tab.projectId!)) {
            yield* this.arrive('/projects', { trigger: 'redirect' });
        }
    }

    *run(): Gen<VisitResult> {
        const { visit, steps } = this.input;
        const start = this.t;
        const length = visit.minutes * 60_000;
        const end = start + length;
        const result: VisitResult = { taken: [], skipped: [], endedAt: start };
        yield* this.open();

        let left = steps.filter(isTimed).length;
        for (const s of steps) {
            if (!isTimed(s)) {
                yield* this.step(s);
                continue;
            }
            // Each step first gets its share of the remaining time on the current page.
            const share = Math.max(0, end - this.t) / (left + 1);
            left--;
            if (result.taken.length > 0 && this.t > start + length * OVERRUN) {
                result.skipped.push(s.do);
                continue;
            }
            yield* this.dwell(share * this.rng.uniform(0.5, 1.3));
            const done = yield* this.step(s);
            (done ? result.taken : result.skipped).push(s.do);
        }
        if (!this.tab.ended) yield* this.dwell(Math.max(0, end - this.t) * this.rng.uniform(0.85, 1));

        this.tab.lastActiveAt = this.t;
        result.endedAt = this.t;
        return result;
    }
}

export function runVisit(input: VisitInput): Generator<number, VisitResult, void> {
    return new VisitRunner(input).run();
}
