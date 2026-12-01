import { SimSession } from './engine/session';
import { newMemory, PersonMemory, TabState } from './engine/tab';
import { composeSteps, runVisit, VisitResult } from './engine/visit';
import { WorldState } from './engine/world-state';
import { CAL } from './calibration';
import { effectiveLevelParams, planDay, scaleActions, ScenarioId, Variant, Visit } from './plan/day-plan';
import { createRng, Rng } from './rng';
import { Level, ScenarioConfig } from './scenario/config';
import { seedWorld } from './scenario/seed-world';
import { buildTeam, Person, Team } from './scenario/team';
import { WorldRows } from './world-db';

/** One browser tab's events. */
export type TabSession = Pick<SimSession, 'sessionId' | 'userId' | 'events'>;

/** A visit as it actually happened. */
export interface VisitRecord {
    visitId: string;
    sessionId: string;
    personId: string;
    kind: Visit['kind'];
    dayType: string;
    activityLevel: number;
    activities: Visit['activities'];
    openTab: boolean;
    rare: string[];
    flagged: boolean;
    start: Date;
    end: Date;
    taken: VisitResult['taken'];
    skipped: VisitResult['skipped'];
    events: number;
}

/** Ground truth about one activity, kept apart from the events and never shown to a predictor. */
export interface Label {
    visitId: string;
    sessionId: string;
    personId: string;
    scenario: ScenarioId;
    variant: Variant;
    dayType: string;
    activityLevel: number;
    level: Level;
    flagged: boolean;
    kind: Visit['kind'];
    start: Date;
    end: Date;
}

export interface ScenarioRun {
    runId: string;
    cfg: ScenarioConfig;
    team: Team;
    /** The world before anyone changed it. */
    worldRows: WorldRows;
    sessions: TabSession[];
    visits: VisitRecord[];
    labels: Label[];
}

/** History of the app before the simulated days. */
const HISTORY_MS = 31 * 86_400_000;
/** A person's next visit starts at least this long after the previous one really ended. */
const MIN_PAUSE_MS = 1000;

/**
 * Advances several walkers on one clock: each yields the time of its next step, and the earliest is
 * resumed first (ties by key). A walker therefore never reads something that has not happened yet.
 */
export function interleave(walkers: { key: string; gen: Generator<number, void, void> }[]): void {
    const waiting = walkers.flatMap((w) => {
        const first = w.gen.next();
        return first.done ? [] : [{ ...w, at: first.value }];
    });
    const earlier = (a: (typeof waiting)[number], b: (typeof waiting)[number]) =>
        a.at - b.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    while (waiting.length > 0) {
        let next = 0;
        for (let i = 1; i < waiting.length; i++) if (earlier(waiting[i], waiting[next]) < 0) next = i;
        const step = waiting[next].gen.next();
        if (step.done) waiting.splice(next, 1);
        else waiting[next].at = step.value;
    }
}

interface Shared {
    cfg: ScenarioConfig;
    rng: Rng;
    team: Team;
    world: WorldState;
    sessions: TabSession[];
    visits: VisitRecord[];
}

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** One person's whole run, visit after visit, as a single walker. */
function* personRun(person: Person, shared: Shared): Generator<number, void, void> {
    const { cfg, rng, team, world } = shared;
    const orgIds = team.orgs.map((o) => o.id);
    const assignees = team.users.filter((u) => u.persona === 'worker').map((u) => u.id);
    const memory: PersonMemory = newMemory();
    let open: { tab: TabState; session: TabSession } | null = null;
    let longerSessions = 0;
    let free = 0;

    for (let day = 0; day < cfg.horizonDays; day++) {
        const visits = planDay(rng, person, addDays(cfg.startDate, day), cfg, longerSessions);
        for (const [i, planned] of visits.entries()) {
            const visit = { ...planned, start: new Date(Math.max(planned.start.getTime(), free)) };
            yield visit.start.getTime(); // wait until this visit's turn before looking at anything

            const params = scaleActions(effectiveLevelParams(person, longerSessions, cfg), visit.activityLevel);
            const r = rng.fork(`visit:${visit.id}`);
            const reused = visit.openTab && open !== null && !open.tab.ended;
            if (!reused) {
                const sessionId = r.uuid();
                const session: TabSession = { sessionId, userId: person.id, events: [] };
                shared.sessions.push(session);
                open = { tab: new TabState(sessionId, orgIds[0], memory), session };
            }
            const { tab, session } = open!;

            const steps = composeSteps(visit.activities, r, person.persona, params, cfg.irregularity.offScript);
            const last = i === visits.length - 1;
            if (last && r.chance(CAL.sessionEndShare)) steps.push({ do: 'leave', logout: true });

            const before = session.events.length;
            const result = yield* runVisit({
                visit, person, orgIds, assignees, tab, world, steps, params, rng: r,
                sink: { event: (_, e) => session.events.push(e) },
            });
            free = result.endedAt + MIN_PAUSE_MS;
            if (visit.kind === 'session') longerSessions++;

            shared.visits.push({
                visitId: visit.id, sessionId: session.sessionId, personId: person.id, kind: visit.kind, dayType: visit.dayType,
                activityLevel: visit.activityLevel, activities: visit.activities, openTab: reused, rare: visit.rare,
                flagged: visit.flagged, start: visit.start, end: new Date(result.endedAt),
                taken: result.taken, skipped: result.skipped, events: session.events.length - before,
            });
        }
    }
}

/** Simulates the whole team on one clock. The same config and run id give the same result. */
export function runScenario(cfg: ScenarioConfig, runId: string): ScenarioRun {
    const rng = createRng(cfg.seed).fork(`run:${runId}`);
    const team = buildTeam(rng, cfg, runId);
    const history = new Date(Date.parse(`${cfg.startDate}T00:00:00Z`) - HISTORY_MS);
    const worldRows = seedWorld(rng, team, history);
    const shared: Shared = { cfg, rng, team, world: new WorldState(worldRows), sessions: [], visits: [] };

    interleave(team.users.map((person) => ({ key: person.id, gen: personRun(person, shared) })));

    const visits = shared.visits.sort((a, b) => a.start.getTime() - b.start.getTime() || a.visitId.localeCompare(b.visitId));
    const levelOf = new Map(team.users.map((u) => [u.id, u.level]));
    const labels: Label[] = visits.flatMap((v) => v.activities.map((a) => ({
        visitId: v.visitId, sessionId: v.sessionId, personId: v.personId, scenario: a.scenario, variant: a.variant,
        dayType: v.dayType, activityLevel: v.activityLevel, level: levelOf.get(v.personId)!, flagged: v.flagged,
        kind: v.kind, start: v.start, end: v.end,
    })));
    return { runId, cfg, team, worldRows, sessions: shared.sessions, visits, labels };
}
