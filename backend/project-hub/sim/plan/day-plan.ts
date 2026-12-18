import { shuffle } from '../population';
import { Rng } from '../rng';
import { LevelParams, ScenarioConfig, ScenarioId, TeamPersona } from '../scenario/config';
import { Person } from '../scenario/team';
import { isWeekend, localDayOfWeek, zonedToUtc } from '../time';

export type { ScenarioId };
export type Variant = 1 | 2 | 3;

export interface Activity {
    scenario: ScenarioId;
    variant: Variant;
    /** Index of the organization the activity happens in; the same for all of a visit's activities.
     * Ignored for quick checks, which happen wherever the person already is. */
    org: number;
}

export interface Visit {
    id: string;
    personId: string;
    kind: 'session' | 'quick';
    start: Date;
    /** Planned time in the app. */
    minutes: number;
    dayType: string;
    activityLevel: number;
    activities: Activity[];
    /** Returns to a tab left open earlier today, instead of loading the app fresh. */
    openTab: boolean;
    /** One of a newbie's first sessions. */
    flagged: boolean;
    /** Irregularities applied to this visit or its day. */
    rare: string[];
}

interface Draft {
    kind: Visit['kind'];
    rare: string[];
    minutes: number;
    activities: Activity[];
    minuteOfDay: number;
}

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const MIN_SESSION_MINUTES = 1;
const MAX_ACTIVITIES = 3;
/** A session longer than this usually holds a second activity. */
const SECOND_ACTIVITY_AFTER_MIN = 4;
const LONG_WEEKEND_MINUTES = [5, 20] as const;
const MONTH_END_SCENARIOS: ScenarioId[] = ['S-M1', 'S-M2'];
/** Setting up the team (new project, invitation, rename) is not something done twice in a day. */
const ONCE_A_DAY: ScenarioId[] = ['S-M3'];
const EVENING_MINUTES = [18 * 60 + 5, 21 * 60] as const;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
/** Rounds up or down at random so that the mean stays x. */
const randomRound = (rng: Rng, x: number) => Math.floor(x) + (rng.chance(x - Math.floor(x)) ? 1 : 0);

export function scaleActions(params: LevelParams, activityLevel: number): LevelParams {
    const scale = (n: number) => Math.max(1, Math.round(n * activityLevel));
    return { ...params, actions: [scale(params.actions[0]), scale(params.actions[1])] };
}

/** A newbie's values move to "good" over `learning.over` sessions, after the first `learning.afterSessions`. */
export function effectiveLevelParams(person: Person, sessionsSoFar: number, cfg: ScenarioConfig): LevelParams {
    const own = cfg.levels[person.level];
    if (person.level !== 'newbie') return own;
    const t = clamp((sessionsSoFar - cfg.learning.afterSessions) / cfg.learning.over, 0, 1);
    if (t === 0) return own;
    const good = cfg.levels.good;
    if (t === 1) return good;
    const mix = (a: number, b: number) => a + (b - a) * t;
    return {
        rangePoint: t < 0.5 ? own.rangePoint : good.rangePoint,
        actions: [Math.round(mix(own.actions[0], good.actions[0])), Math.round(mix(own.actions[1], good.actions[1]))],
        sessionLengthFactor: mix(own.sessionLengthFactor, good.sessionLengthFactor),
        dwellFactor: mix(own.dwellFactor, good.dwellFactor),
        wrongTurn: mix(own.wrongTurn, good.wrongTurn),
        linkStart: mix(own.linkStart, good.linkStart),
        hoversPerNav: mix(own.hoversPerNav, good.hoversPerNav),
        breadth: mix(own.breadth, good.breadth),
        sortUse: mix(own.sortUse, good.sortUse),
        filterUse: mix(own.filterUse, good.filterUse),
        pageUse: mix(own.pageUse, good.pageUse),
        panelUse: mix(own.panelUse, good.panelUse),
    };
}

function variantFor(rng: Rng, scenario: ScenarioId, excluded: number[]): Variant | null {
    const all: Variant[] = scenario === 'S-X1' ? [1, 2] : [1, 2, 3];
    const allowed = all.filter((v) => !excluded.includes(v));
    return allowed.length > 0 ? rng.pick(allowed) : null;
}

function orgFor(rng: Rng, cfg: ScenarioConfig): number {
    return rng.weighted(cfg.orgWeights.map((w, i) => [i, w] as const));
}

function activitiesFor(
    rng: Rng, cfg: ScenarioConfig, persona: TeamPersona, draft: Pick<Draft, 'kind' | 'minutes' | 'rare'>,
    favoured: ScenarioId[], params: LevelParams, done = new Set<ScenarioId>(),
): Activity[] {
    const org = orgFor(rng, cfg); // one organization per visit
    const make = (scenario: ScenarioId): Activity[] => {
        const variant = variantFor(rng, scenario, cfg.excludeVariants);
        return variant === null ? [] : [{ scenario, variant, org }];
    };
    if (draft.kind === 'quick') return make('S-Q1');

    const weights = (Object.entries(cfg.activityWeights[persona]) as [ScenarioId, number][])
        .filter(([id]) => !draft.rare.includes('month_end') || MONTH_END_SCENARIOS.includes(id))
        .map(([id, w]) => [id, w * (favoured.includes(id) ? cfg.activityWeights.favouredBoost : 1)] as const);
    const count = Math.min(MAX_ACTIVITIES, 1 + (draft.minutes > SECOND_ACTIVITY_AFTER_MIN ? 1 : 0) + (rng.chance(params.breadth) ? 1 : 0));
    return Array.from({ length: count }, () => {
        const scenario = rng.weighted(weights.filter(([id]) => !(ONCE_A_DAY.includes(id) && done.has(id))));
        done.add(scenario);
        return make(scenario);
    }).flat();
}

/** The last two weekdays of the calendar month. */
function isMonthEnd(date: string): boolean {
    const [y, m] = date.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const workdays = Array.from({ length: daysInMonth }, (_, i) => `${date.slice(0, 8)}${String(i + 1).padStart(2, '0')}`)
        .filter((d) => !isWeekend(d));
    return workdays.slice(-2).includes(date);
}

/** A newbie takes longer over the same work, an experienced person less: `factor` stretches the draw. */
function sessionMinutes(rng: Rng, cfg: ScenarioConfig, factor: number): number {
    const { median, p90, max } = cfg.limits.sessionMinutes;
    return clamp(rng.lognormal(median, p90) * factor, MIN_SESSION_MINUTES, max);
}

const quickMinutes = (rng: Rng, cfg: ScenarioConfig) => rng.uniform(...cfg.limits.quickCheckSeconds) / 60;

function finish(
    r: Rng, person: Person, date: string, cfg: ScenarioConfig, sessionsSoFar: number,
    dayType: string, activityLevel: number, drafts: Draft[],
): Visit[] {
    const tabs = r.fork('tabs');
    let sessions = sessionsSoFar;
    return drafts.map((d, i) => {
        const flagged = d.kind === 'session' && person.level === 'newbie' && sessions < cfg.learning.flagFirst;
        if (d.kind === 'session') sessions++;
        return {
            id: `${person.id}:${date}:${i}`,
            personId: person.id,
            kind: d.kind,
            start: zonedToUtc(date, d.minuteOfDay, cfg.tz),
            minutes: d.minutes,
            dayType,
            activityLevel,
            activities: d.activities,
            openTab: i > 0 && tabs.chance(cfg.openTabShare),
            flagged,
            rare: d.rare,
        };
    });
}

function weekend(r: Rng, person: Person, date: string, cfg: ScenarioConfig, sessionsSoFar: number): Visit[] {
    const params = effectiveLevelParams(person, sessionsSoFar, cfg);
    const mean = ([lo, hi]: [number, number]) => (lo + hi) / 2;
    const weekdayVisits = mean(cfg.limits.sessionsPerDay[person.persona]) + mean(cfg.limits.quickChecksPerDay[person.persona]);
    const count = randomRound(r, cfg.limits.weekendShare * weekdayVisits);
    const long = r.chance(cfg.rare.longWeekend.probability);
    const [open, close] = cfg.limits.workingMinutes;

    const drafts: Draft[] = Array.from({ length: Math.max(count, long ? 1 : 0) }, (_, i) => {
        const isLong = long && i === 0;
        const draft = {
            kind: isLong ? ('session' as const) : ('quick' as const),
            rare: isLong ? ['long_weekend'] : [],
            minutes: isLong ? r.uniform(...LONG_WEEKEND_MINUTES) : quickMinutes(r, cfg),
            minuteOfDay: r.uniform(open, close - 1),
        };
        return { ...draft, activities: activitiesFor(r, cfg, person.persona, draft, [], params) };
    }).sort((a, b) => a.minuteOfDay - b.minuteOfDay);

    const placed: Draft[] = [];
    let free = open;
    for (const d of drafts) {
        const start = Math.max(d.minuteOfDay, free);
        if (start >= close) continue;
        placed.push({ ...d, minuteOfDay: start });
        free = start + d.minutes + cfg.limits.breakMinutes;
    }
    return finish(r, person, date, cfg, sessionsSoFar, 'weekend', cfg.limits.weekendShare, placed);
}

/**
 * One person's visits on one calendar date, sorted by start. The result depends only on the seed of
 * `rng`, the person, the date, the config and the number of longer sessions they have had before.
 */
export function planDay(rng: Rng, person: Person, date: string, cfg: ScenarioConfig, sessionsSoFar: number): Visit[] {
    const r = rng.fork(`day:${person.id}:${date}`);
    if (isWeekend(date)) return weekend(r, person, date, cfg, sessionsSoFar);
    if (r.chance(cfg.irregularity.absence)) return [];

    const { types, byWeekday } = cfg.dayTypes[person.persona];
    const weekday = WEEKDAYS[localDayOfWeek(date)] as keyof typeof byWeekday;
    let dayType = r.weighted(Object.entries(byWeekday[weekday]));
    const swapped = r.chance(cfg.irregularity.dayTypeSwap);
    if (swapped) dayType = r.pick(Object.keys(types).filter((name) => name !== dayType));
    const type = types[dayType];

    const params = effectiveLevelParams(person, sessionsSoFar, cfg);
    const activityLevel = type.activity * r.uniform(...cfg.dailyVariation);
    const busy = r.chance(cfg.rare.busyDay.probability);
    const boost = busy ? cfg.rare.busyDay.factor : 1;

    const draftOf = (kind: Visit['kind'], ...rare: string[]): Draft => ({
        kind,
        rare: [...(swapped ? ['day_swap'] : []), ...(busy ? ['busy_day'] : []), ...rare],
        minutes: 0,
        activities: [],
        minuteOfDay: 0,
    });

    let drafts: Draft[];
    if (type.singleShortSession) {
        drafts = [draftOf('session')];
    } else {
        const [lo, hi] = cfg.limits.sessionsPerDay[person.persona];
        const base = params.rangePoint === 'low' ? lo : params.rangePoint === 'high' ? hi : (lo + hi) / 2;
        const sessions = Math.max(1, randomRound(r, base * activityLevel * boost));
        const quick = randomRound(r, r.int(...cfg.limits.quickChecksPerDay[person.persona]) * activityLevel * boost);
        drafts = [
            ...Array.from({ length: sessions }, () => draftOf('session')),
            ...Array.from({ length: quick }, () => draftOf('quick')),
        ].filter(() => !r.chance(cfg.irregularity.skippedSession));
        for (let i = 0; i < sessions; i++) {
            if (r.chance(cfg.irregularity.extraSession)) drafts.push(draftOf('session', 'extra'));
        }
        if (drafts.length === 0) drafts = [draftOf('session')];
    }
    if (person.persona === 'manager' && isMonthEnd(date)) {
        for (let i = r.int(1, 2); i > 0; i--) drafts.push(draftOf('session', 'month_end'));
    }

    const [open, close] = cfg.limits.workingMinutes;
    const [shiftLo, shiftHi] = cfg.irregularity.dayShiftMinutes;
    const widest = r.uniform(shiftLo, shiftHi);
    const shift = r.uniform(-widest, widest) + person.startShiftMin;
    const jitter = cfg.limits.clusterJitterMinutes;
    const clusters = shuffle(r, cfg.limits.clusterMinutes);
    let nextCluster = 0;
    const done = new Set<ScenarioId>();

    for (const d of drafts) {
        if (d.kind === 'quick') {
            d.minutes = quickMinutes(r, cfg);
            d.minuteOfDay = r.uniform(open, close - 1);
        } else {
            if (!type.singleShortSession && r.chance(cfg.rare.longSession.probability)) {
                d.rare.push('long_session');
                d.minutes = r.uniform(cfg.limits.sessionMinutes.max, cfg.rare.longSession.maxMinutes);
            } else {
                d.minutes = sessionMinutes(r, cfg, params.sessionLengthFactor);
            }
            d.minuteOfDay = clusters[nextCluster++ % clusters.length] + r.uniform(-jitter, jitter);
        }
        d.minuteOfDay = clamp(d.minuteOfDay + shift, open, close - 1);
        d.activities = activitiesFor(r, cfg, person.persona, d, type.favoured, params, done);
    }

    // Place in order of intended time, keeping the break, the working hours and the daily limit.
    const budget = cfg.limits.appMinutesPerDay[person.persona] * boost;
    const placed: Draft[] = [];
    let free = open;
    let used = 0;
    for (const d of drafts.sort((a, b) => a.minuteOfDay - b.minuteOfDay)) {
        const start = Math.max(d.minuteOfDay, free);
        const left = budget - used;
        if (start >= close) continue;
        if (d.minutes > left && (d.kind === 'quick' || left < MIN_SESSION_MINUTES)) continue;
        const minutes = Math.min(d.minutes, left);
        placed.push({ ...d, minutes, minuteOfDay: start });
        used += minutes;
        free = start + minutes + cfg.limits.breakMinutes;
    }

    if (r.chance(cfg.rare.outsideHours.probability)) {
        const early = r.chance(0.5);
        const d = placed[early ? 0 : placed.length - 1];
        if (early) {
            d.minuteOfDay = open - cfg.limits.breakMinutes - d.minutes - r.uniform(0, 60);
        } else {
            const before = placed[placed.length - 2];
            const earliest = before ? before.minuteOfDay + before.minutes + cfg.limits.breakMinutes : 0;
            d.minuteOfDay = Math.max(earliest, r.uniform(...EVENING_MINUTES));
        }
        d.rare = [...d.rare, 'outside_hours'];
    }

    return finish(r, person, date, cfg, sessionsSoFar, dayType, activityLevel, placed);
}
