import { Rng } from '../rng';
import { LevelParams, TeamPersona } from '../scenario/config';
import { Activity } from './day-plan';
import { SimStep, TaskSelector } from './steps';

const MANAGER_ONLY: ReadonlySet<SimStep['do']> = new Set<SimStep['do']>(['create_project', 'invitations', 'invite', 'rename_org']);
/** Steps after which a person can end up somewhere they did not mean to go. */
const NAVIGATIONS: ReadonlySet<SimStep['do']> = new Set<SimStep['do']>(['dashboard', 'projects', 'open_project', 'members']);
const MAX_NEW_TASKS = 4;

interface Context {
    rng: Rng;
    params: LevelParams;
    /** How many times the activity's main action is repeated. */
    repeats: number;
}

const times = (n: number, make: (i: number) => SimStep[]): SimStep[] => Array.from({ length: n }, (_, i) => make(i)).flat();

function edit(c: Context, task: TaskSelector, field: 'status' | 'priority' | 'assignee', via?: 'row'): SimStep {
    return { do: 'edit_task', task, field, via: via ?? (c.rng.chance(c.params.panelUse) ? 'panel' : 'row') };
}

const dashboard: SimStep = { do: 'dashboard' };
const projects: SimStep = { do: 'projects' };
const focus: SimStep = { do: 'open_project', project: 'focus' };
const nextPage: SimStep = { do: 'page', to: 'next' };

/** The scripted shape of each scenario variant (requirements, section 6). */
const SCRIPTS: Record<string, (c: Context) => SimStep[]> = {
    'S-M1-1': (c) => [dashboard, { do: 'hover_urgent', count: c.rng.int(2, 4) }],
    'S-M1-2': () => [dashboard, { do: 'filter', project: 'focus' }, focus],
    'S-M1-3': () => [dashboard, { do: 'open_attention_row', task: 'urgent' }, dashboard],
    'S-M2-1': (c) => [dashboard, { do: 'attention_all', pages: 2, open: true }, ...times(c.repeats, (i) => [edit(c, i === 0 ? 'recent' : 'urgent', 'assignee')])],
    'S-M2-2': (c) => [projects, focus, { do: 'sort', column: 'priority', clicks: 2 }, ...times(c.repeats, () => [edit(c, 'urgent', 'assignee')])],
    'S-M2-3': (c) => [dashboard, { do: 'filter', project: 'focus' }, { do: 'open_attention_row', task: 'urgent' }, edit(c, 'recent', 'priority'), ...times(c.repeats - 1, () => [edit(c, 'urgent', 'priority')])],
    'S-M3-1': (c) => [projects, { do: 'create_project' }, { do: 'open_project', project: 'recent' }, ...times(Math.min(c.repeats, MAX_NEW_TASKS), () => [{ do: 'create_task' }])],
    'S-M3-2': () => [{ do: 'members' }, { do: 'invitations' }, { do: 'invite' }],
    'S-M3-3': () => [{ do: 'rename_org' }, { do: 'members' }],
    'S-W1-1': (c) => [projects, focus, ...times(Math.ceil(c.repeats / 2), () => [{ do: 'open_task', task: 'mine' }, edit(c, 'recent', 'status')]), ...(c.rng.chance(0.3) ? [edit(c, 'mine', 'priority')] : [])],
    'S-W1-2': (c) => [dashboard, { do: 'open_attention_row', task: 'mine' }, edit(c, 'recent', 'status')],
    'S-W1-3': (c) => [projects, focus, nextPage, ...times(c.repeats, () => [edit(c, 'any', 'status', 'row')])],
    'S-W2-1': () => [dashboard, { do: 'open_attention_row', task: 'urgent' }, { do: 'attach' }],
    'S-W2-2': () => [dashboard, { do: 'attention_all', pages: 2, open: true }],
    'S-W2-3': () => [projects, focus, { do: 'sort', column: 'priority', clicks: 2 }, { do: 'open_task', task: 'urgent' }],
    'S-W3-1': (c) => [projects, focus, ...times(c.repeats, () => [nextPage]), { do: 'open_task', task: 'any' }],
    'S-W3-2': (c) => [projects, focus, { do: 'sort', column: 'status', clicks: 1 }, ...times(Math.min(c.repeats, 3), () => [nextPage])],
    'S-W3-3': () => [projects, focus, nextPage, projects, { do: 'open_project', project: 'other' }, nextPage],
    'S-X1-1': () => [{ do: 'switch_org', to: 'other' }, dashboard, { do: 'switch_org', to: 'back' }],
    'S-X1-2': (c) => [{ do: 'switch_org', to: 'other' }, dashboard, projects, focus, { do: 'open_task', task: c.rng.chance(0.5) ? 'mine' : 'any' }],
    'S-Q1-1': () => [dashboard],
    'S-Q1-2': (c) => [dashboard, { do: 'hover_urgent', count: c.rng.int(1, 3) }],
    'S-Q1-3': () => [projects, focus],
};

/** Habits of the experience level: filtering, sorting, paging, extra pages and wrong clicks. */
function withHabits(script: SimStep[], c: Context): SimStep[] {
    const { rng, params } = c;
    const out: SimStep[] = [];
    script.forEach((step, i) => {
        out.push(step);
        const next = script[i + 1]?.do;
        if (step.do === 'dashboard' && next !== 'filter' && rng.chance(params.filterUse)) {
            out.push({ do: 'filter', project: rng.chance(0.8) ? 'focus' : 'all' });
        }
        if (step.do === 'open_project') {
            if (next !== 'sort' && rng.chance(params.sortUse)) {
                out.push({ do: 'sort', column: rng.pick(['status', 'priority'] as const), clicks: rng.pick([1, 2, 3] as const) });
            }
            if (next !== 'page' && rng.chance(params.pageUse)) out.push(nextPage);
        }
        if (NAVIGATIONS.has(step.do) && rng.chance(params.wrongTurn)) out.push({ do: 'wrong_turn' });
    });
    if (rng.chance(params.breadth)) out.push(rng.pick<SimStep>([{ do: 'members' }, projects, { do: 'profile' }]));
    return out;
}

function detour(rng: Rng, persona: TeamPersona): SimStep {
    const options: SimStep[] = [
        projects,
        { do: 'members' },
        { do: 'settings' },
        { do: 'profile' },
        { do: 'open_project', project: 'other' },
        { do: 'open_task', task: 'any' },
        ...(persona === 'manager' ? [{ do: 'invitations' } as SimStep] : []),
    ];
    return { ...rng.pick(options), offScript: true };
}

/** Adds detours so that about `share` of all steps are off script. */
function withDetours(steps: SimStep[], rng: Rng, persona: TeamPersona, share: number): SimStep[] {
    const perStep = share / (1 - share);
    return steps.flatMap((step) => (rng.chance(perStep) ? [step, detour(rng, persona)] : [step]));
}

export function stepsFor(activity: Activity, rng: Rng, persona: TeamPersona, params: LevelParams, offScript: number): SimStep[] {
    const name = `${activity.scenario}-${activity.variant}`;
    const script = SCRIPTS[name];
    if (!script) throw new Error(`no script for ${name}`);
    const c: Context = { rng, params, repeats: rng.int(...params.actions) };
    const core = script(c);
    // A quick check is looking at one thing and leaving: no habits, no detours.
    const steps = activity.scenario === 'S-Q1' ? core : withDetours(withHabits(core, c), rng, persona, offScript);
    return persona === 'manager' ? steps : steps.filter((s) => !MANAGER_ONLY.has(s.do));
}
