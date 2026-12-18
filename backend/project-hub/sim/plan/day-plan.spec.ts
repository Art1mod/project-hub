import * as path from 'path';
import { createRng } from '../rng';
import { loadConfig, ScenarioConfig } from '../scenario/config';
import { buildTeam, Person } from '../scenario/team';
import { effectiveLevelParams, planDay, scaleActions, Visit } from './day-plan';

const cfg = loadConfig(path.join(__dirname, '..', 'scenarios', 'day.json'));
const team = buildTeam(createRng(1), cfg, 'day-1');
const [manager, newbie, , good] = team.users;
const MONDAY = '2026-12-07';
const WEEK = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];
const WEEKEND = ['2026-12-12', '2026-12-13'];

const plan = (seed: number, person: Person, date: string, c: ScenarioConfig = cfg, done = 0) =>
    planDay(createRng(seed), person, date, c, done);

const localMinute = (d: Date) => {
    const [h, m, s] = new Intl.DateTimeFormat('en-GB', { timeZone: cfg.tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
        .format(d).split(':').map(Number);
    return h * 60 + m + s / 60;
};
const end = (v: Visit) => v.start.getTime() + v.minutes * 60_000;
const has = (v: Visit, tag: string) => v.rare.includes(tag);

/** Many person-days: every person, every weekday, many seeds. */
const SAMPLE: { person: Person; visits: Visit[] }[] = [];
for (let seed = 0; seed < 700; seed++) {
    for (const person of team.users) {
        const date = WEEK[seed % WEEK.length];
        SAMPLE.push({ person, visits: plan(seed, person, date) });
    }
}
const weekdayVisits = SAMPLE.flatMap((s) => s.visits);

describe('planDay limits', () => {
    it('starts inside working hours unless the visit is marked as outside them', () => {
        for (const v of weekdayVisits) {
            if (has(v, 'outside_hours')) continue;
            expect(localMinute(v.start)).toBeGreaterThanOrEqual(480);
            expect(localMinute(v.start)).toBeLessThan(1080);
        }
    });

    it('leaves at least 10 minutes between visits and never overlaps them', () => {
        for (const { visits } of SAMPLE) {
            for (let i = 1; i < visits.length; i++) {
                expect(visits[i].start.getTime() - end(visits[i - 1])).toBeGreaterThanOrEqual(10 * 60_000 - 1000);
            }
        }
    });

    it('keeps app time within the daily limit except on a busy day', () => {
        for (const { person, visits } of SAMPLE) {
            const busy = visits.some((v) => has(v, 'busy_day'));
            const limit = (person.persona === 'manager' ? 60 : 45) * (busy ? 1.5 : 1);
            expect(visits.reduce((s, v) => s + v.minutes, 0)).toBeLessThanOrEqual(limit + 1e-6);
        }
    });

    it('keeps sessions to 30 minutes unless marked long, and quick checks to 15-60 s', () => {
        for (const v of weekdayVisits) {
            if (v.kind === 'quick') {
                expect(v.minutes * 60).toBeGreaterThanOrEqual(15 - 1e-6);
                expect(v.minutes * 60).toBeLessThanOrEqual(60 + 1e-6);
            } else if (!has(v, 'long_session')) {
                expect(v.minutes).toBeLessThanOrEqual(30);
            }
        }
    });

    it('gives a working day a plausible number of quick checks', () => {
        for (const { person, visits } of SAMPLE) {
            const quick = visits.filter((v) => v.kind === 'quick').length;
            const busy = visits.some((v) => has(v, 'busy_day')) ? 1.5 : 1;
            const level = visits[0]?.activityLevel ?? 1;
            const max = person.persona === 'manager' ? 4 : 3;
            expect(quick).toBeLessThanOrEqual(Math.ceil(max * level * busy) + 1);
        }
    });
});

describe('planDay rates', () => {
    const days = 20_000;
    const sample = Array.from({ length: days }, (_, i) => ({
        i,
        visits: plan(10_000 + i, team.users[i % 6], WEEK[i % 5]),
    }));
    const share = (n: number, of: number, rate: number) => {
        expect(n / of).toBeGreaterThan(rate / 1.5);
        expect(n / of).toBeLessThan(rate * 1.5);
    };
    const working = sample.filter((s) => s.visits.length > 0);

    it('has an absence on about 2.5% of working days, and a visit on all others', () => {
        share(days - working.length, days, 0.025);
    });

    it('swaps the day type, has busy days and works outside hours at the configured rates', () => {
        share(working.filter((s) => s.visits.some((v) => has(v, 'day_swap'))).length, working.length, 0.05);
        share(working.filter((s) => s.visits.some((v) => has(v, 'busy_day'))).length, working.length, 0.03);
        share(working.filter((s) => s.visits.some((v) => has(v, 'outside_hours'))).length, working.length, 0.03);
    });

    it('has long sessions and extra sessions at the configured rates', () => {
        const sessions = working.flatMap((s) => s.visits).filter((v) => v.kind === 'session');
        share(sessions.filter((v) => has(v, 'long_session')).length, sessions.length, 0.02);
        share(sessions.filter((v) => has(v, 'extra')).length, sessions.length, 0.05);
    });

    it('skips sessions when told to, but never the whole working day', () => {
        const all: ScenarioConfig = { ...cfg, irregularity: { ...cfg.irregularity, skippedSession: 1, extraSession: 0, absence: 0 } };
        for (let seed = 0; seed < 100; seed++) expect(plan(seed, good, MONDAY, all)).toHaveLength(1);
    });
});

describe('planDay weekends', () => {
    it('has only quick checks, at 10-20% of weekday activity, and rarely a longer visit', () => {
        let weekend = 0;
        let weekday = 0;
        let long = 0;
        const n = 6000;
        for (let i = 0; i < n; i++) {
            const person = team.users[i % 6];
            const v = plan(i, person, WEEKEND[i % 2]);
            weekend += v.length;
            weekday += plan(i, person, WEEK[i % 5]).length;
            if (v.some((x) => has(x, 'long_weekend'))) long++;
            for (const x of v) {
                if (!has(x, 'long_weekend')) expect(x.kind).toBe('quick');
                expect(x.dayType).toBe('weekend');
            }
        }
        expect(weekend / weekday).toBeGreaterThan(0.1);
        expect(weekend / weekday).toBeLessThan(0.2);
        expect(long / n).toBeGreaterThan(0.02 / 1.5);
        expect(long / n).toBeLessThan(0.02 * 1.5);
    });
});

describe('planDay activities', () => {
    it('gives quick checks S-Q1 and sessions scenarios of the right persona', () => {
        for (const { person, visits } of SAMPLE) {
            for (const v of visits) {
                expect(v.activities.length).toBeGreaterThan(0);
                for (const a of v.activities) {
                    if (v.kind === 'quick') expect(a.scenario).toBe('S-Q1');
                    else expect(a.scenario).toMatch(person.persona === 'manager' ? /^S-(M[123]|X1)$/ : /^S-(W[123]|X1)$/);
                    expect(a.org).toBeGreaterThanOrEqual(0);
                    expect(a.org).toBeLessThan(3);
                    if (a.scenario === 'S-X1') expect(a.variant).not.toBe(3);
                }
            }
        }
    });

    it('reaches every variant and honors excluded variants', () => {
        const seen = new Set(weekdayVisits.flatMap((v) => v.activities.map((a) => `${a.scenario}-${a.variant}`)));
        expect(seen.size).toBe(23);
        const without: ScenarioConfig = { ...cfg, excludeVariants: [3] };
        for (let seed = 0; seed < 200; seed++) {
            for (const v of plan(seed, team.users[seed % 6], MONDAY, without)) {
                for (const a of v.activities) expect(a.variant).not.toBe(3);
            }
        }
    });

    it('sets up the team (S-M3) at most once a day', () => {
        let days = 0;
        for (let seed = 0; seed < 1500; seed++) {
            const visits = plan(seed, manager, MONDAY);
            const setups = visits.flatMap((v) => v.activities).filter((a) => a.scenario === 'S-M3').length;
            expect(setups).toBeLessThanOrEqual(1);
            days += setups;
            for (const v of visits) expect(v.activities.length).toBeGreaterThan(0);
        }
        expect(days).toBeGreaterThan(300); // still happens, just not repeatedly
    });

    it('keeps a session to one organization, and uses all of them across sessions', () => {
        const used = new Set<number>();
        for (const v of weekdayVisits) {
            const orgs = new Set(v.activities.map((a) => a.org));
            expect(orgs.size).toBe(1);
            used.add(v.activities[0].org);
        }
        expect(used).toEqual(new Set([0, 1, 2]));
    });

    it('opens the app fresh first, then about half of the time returns to the open tab', () => {
        for (const { visits } of SAMPLE) if (visits.length) expect(visits[0].openTab).toBe(false);
        const later = SAMPLE.flatMap((s) => s.visits.slice(1));
        expect(later.filter((v) => v.openTab).length / later.length).toBeGreaterThan(0.45);
        expect(later.filter((v) => v.openTab).length / later.length).toBeLessThan(0.55);
    });

    it('adds one or two review sessions for the manager at month end', () => {
        let checked = 0;
        for (let seed = 0; seed < 100; seed++) {
            for (const date of ['2026-12-30', '2026-12-31']) {
                const v = plan(seed, manager, date);
                if (v.length === 0) continue;
                const extra = v.filter((x) => has(x, 'month_end'));
                expect(extra.length).toBeLessThanOrEqual(2);
                for (const x of extra) for (const a of x.activities) expect(a.scenario).toMatch(/^S-M[12]$/);
                checked += extra.length;
                expect(plan(seed, good, date).some((x) => has(x, 'month_end'))).toBe(false);
            }
            expect(plan(seed, manager, '2026-12-17').some((x) => has(x, 'month_end'))).toBe(false);
        }
        expect(checked).toBeGreaterThan(150);
    });
});

describe('planDay activity level', () => {
    it('stays within the day type factor times 0.75-1.25 and differs between days', () => {
        const levels = new Set<number>();
        for (let seed = 0; seed < 300; seed++) {
            const v = plan(seed, manager, MONDAY);
            if (!v.length) continue;
            const factor = cfg.dayTypes.manager.types[v[0].dayType].activity;
            expect(v[0].activityLevel / factor).toBeGreaterThanOrEqual(0.75);
            expect(v[0].activityLevel / factor).toBeLessThanOrEqual(1.25);
            levels.add(v[0].activityLevel);
        }
        expect(levels.size).toBeGreaterThan(200);
    });

    it('gives the manager more visits on a Monday than on a meeting day', () => {
        const counts: Record<string, number[]> = {};
        for (let seed = 0; seed < 2000; seed++) {
            const v = plan(seed, manager, MONDAY);
            if (v.length) (counts[v[0].dayType] ??= []).push(v.length);
        }
        const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
        expect(mean(counts.monday)).toBeGreaterThan(mean(counts.meeting) + 1);
    });

    it('gives a light day exactly one short session', () => {
        let seen = 0;
        for (let seed = 0; seed < 500; seed++) {
            const v = plan(seed, good, MONDAY);
            if (!v.length || v[0].dayType !== 'light') continue;
            seen++;
            expect(v).toHaveLength(1);
            expect(v[0].kind).toBe('session');
        }
        expect(seen).toBeGreaterThan(20);
    });

    it('scales the actions per session, keeping at least one', () => {
        const p = cfg.levels.good;
        expect(scaleActions(p, 1.3).actions).toEqual([4, 8]);
        expect(scaleActions(p, 0.1).actions).toEqual([1, 1]);
        expect(scaleActions(p, 1.3).dwellFactor).toBe(p.dwellFactor);
    });
});

describe('session length by level', () => {
    // No daily limit, so that cutting a long day short does not hide the factor.
    const roomy: ScenarioConfig = { ...cfg, limits: { ...cfg.limits, appMinutesPerDay: { manager: 10_000, worker: 10_000 } } };
    const withFactor = (factor: number): ScenarioConfig => ({
        ...roomy, levels: { ...roomy.levels, good: { ...roomy.levels.good, sessionLengthFactor: factor } },
    });
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const planned = (c: ScenarioConfig, kind: Visit['kind']) => {
        const minutes: number[] = [];
        for (let seed = 0; seed < 400; seed++) {
            for (const date of WEEK) {
                // Plain visits only: rare ones (long sessions, extra sessions) are drawn another way.
                minutes.push(...plan(seed, good, date, c).filter((v) => v.kind === kind && v.rare.length === 0).map((v) => v.minutes));
            }
        }
        return mean(minutes);
    };

    it('stretches a longer session by the level factor', () => {
        const ratio = planned(withFactor(2), 'session') / planned(withFactor(1), 'session');
        expect(ratio).toBeGreaterThan(1.8);
        expect(ratio).toBeLessThan(2.2);
        expect(planned(withFactor(0.5), 'session') / planned(withFactor(1), 'session')).toBeLessThan(0.6);
    });

    it('leaves quick checks alone', () => {
        const ratio = planned(withFactor(2), 'quick') / planned(withFactor(1), 'quick');
        expect(ratio).toBeGreaterThan(0.95);
        expect(ratio).toBeLessThan(1.05);
    });
});

describe('learning curve', () => {
    it('moves a newbie to good after 40 more sessions following the first 40', () => {
        expect(effectiveLevelParams(newbie, 0, cfg)).toEqual(cfg.levels.newbie);
        expect(effectiveLevelParams(newbie, 40, cfg)).toEqual(cfg.levels.newbie);
        const half = effectiveLevelParams(newbie, 60, cfg);
        expect(half.dwellFactor).toBeCloseTo(1.2, 10);
        expect(half.sessionLengthFactor).toBeCloseTo(1.3, 10);
        expect(half.actions).toEqual([3, 6]);
        expect(effectiveLevelParams(newbie, 80, cfg)).toEqual(cfg.levels.good);
        expect(effectiveLevelParams(good, 500, cfg)).toEqual(cfg.levels.good);
    });

    it('flags the first 3 longer sessions of a newbie and no quick check', () => {
        const v = plan(3, newbie, MONDAY);
        const sessions = v.filter((x) => x.kind === 'session');
        expect(sessions.map((x) => x.flagged)).toEqual(sessions.map((_, i) => i < 3));
        expect(v.filter((x) => x.kind === 'quick' && x.flagged)).toEqual([]);
        expect(plan(3, newbie, MONDAY, cfg, 3).some((x) => x.flagged)).toBe(false);
        expect(plan(3, good, MONDAY).some((x) => x.flagged)).toBe(false);
    });
});

describe('planDay calendar', () => {
    it('keeps local hours across the October clock change and over 28 days', () => {
        const dates = [
            ...Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2026, 9, 22 + i)).toISOString().slice(0, 10)),
            ...Array.from({ length: 28 }, (_, i) => new Date(Date.UTC(2026, 11, 7 + i)).toISOString().slice(0, 10)),
        ];
        for (const date of dates) {
            for (const person of team.users) {
                for (const v of plan(5, person, date)) {
                    expect(new Intl.DateTimeFormat('en-CA', { timeZone: cfg.tz }).format(v.start)).toBe(date);
                    if (!has(v, 'outside_hours')) {
                        expect(localMinute(v.start)).toBeGreaterThanOrEqual(480);
                        expect(localMinute(v.start)).toBeLessThan(1080);
                    }
                }
            }
        }
    });

    it('is deterministic, sorted, and independent of call order', () => {
        const a = plan(9, good, MONDAY);
        expect(plan(9, good, MONDAY)).toEqual(a);
        expect([...a].sort((x, y) => x.start.getTime() - y.start.getTime())).toEqual(a);
        expect(new Set(a.map((v) => v.id)).size).toBe(a.length);
        const rng = createRng(9);
        planDay(rng, manager, MONDAY, cfg, 0);
        expect(planDay(rng, good, MONDAY, cfg, 0)).toEqual(a);
    });
});
