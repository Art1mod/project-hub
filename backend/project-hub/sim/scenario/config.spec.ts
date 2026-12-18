import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { configHash, loadConfig } from './config';

const DAY = path.join(__dirname, '..', 'scenarios', 'day.json');

const raw = () => JSON.parse(fs.readFileSync(DAY, 'utf8'));
const tmpFile = (content: unknown) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sim-cfg-')), 'c.json');
    fs.writeFileSync(file, JSON.stringify(content));
    return file;
};

describe('loadConfig', () => {
    it('loads the one-day scenario with the agreed values', () => {
        const cfg = loadConfig(DAY);
        expect(cfg.horizonDays).toBe(1);
        expect(new Date(`${cfg.startDate}T00:00:00Z`).getUTCDay()).toBe(1); // a Monday
        expect(cfg.orgs).toBe(3);
        expect(cfg.orgWeights).toEqual([0.5, 0.3, 0.2]);
        expect(cfg.learning).toEqual({ afterSessions: 40, over: 40, flagFirst: 3 });
        // Same work for everyone: the same sessions and actions; the level changes how long it takes and how much wandering.
        expect(cfg.levels.newbie).toMatchObject({ rangePoint: 'mid', actions: [3, 6], sessionLengthFactor: 1.6, dwellFactor: 1.4, wrongTurn: 0.12, linkStart: 0.05, hoversPerNav: 3 });
        expect(cfg.levels.good).toMatchObject({ rangePoint: 'mid', actions: [3, 6], sessionLengthFactor: 1, wrongTurn: 0.06 });
        expect(cfg.levels.experienced).toMatchObject({ rangePoint: 'mid', actions: [3, 6], sessionLengthFactor: 0.6, dwellFactor: 0.7, wrongTurn: 0.02, panelUse: 0.6 });
        expect(cfg.dailyVariation).toEqual([0.75, 1.25]);
        expect(cfg.dayTypes.manager.types.monday.activity).toBe(1.3);
        expect(cfg.dayTypes.worker.types.meeting.activity).toBe(0.7);
        expect(cfg.dayTypes.worker.types.light.singleShortSession).toBe(true);
    });

    it('keeps the level settings of the week scenario equal to the day scenario', () => {
        const week = loadConfig(path.join(__dirname, '..', 'scenarios', 'week.json'));
        expect(week.levels).toEqual(loadConfig(DAY).levels);
    });

    it('requires a session length factor for every level', () => {
        const cfg = raw();
        delete cfg.levels.newbie.sessionLengthFactor;
        expect(() => loadConfig(tmpFile(cfg))).toThrow(/sessionLengthFactor/);
    });

    it('rejects an unknown key and names it', () => {
        expect(() => loadConfig(tmpFile({ ...raw(), sessionsPerWeek: 3 }))).toThrow(/sessionsPerWeek/);
    });

    it('has day-type probabilities that sum to 1 on every weekday', () => {
        const cfg = loadConfig(DAY);
        for (const persona of ['manager', 'worker'] as const) {
            for (const day of ['mon', 'tue', 'wed', 'thu', 'fri'] as const) {
                const sum = Object.values(cfg.dayTypes[persona].byWeekday[day]).reduce((s, p) => s + p, 0);
                expect(sum).toBeCloseTo(1, 10);
            }
        }
    });

    it('rejects probabilities that do not sum to 1', () => {
        const c = raw();
        c.dayTypes.worker.byWeekday.tue = { regular: 0.5 };
        expect(() => loadConfig(tmpFile(c))).toThrow(/worker.*tue/);
    });

    it('rejects a day type that is not defined', () => {
        const c = raw();
        c.dayTypes.manager.byWeekday.mon = { holiday: 1 };
        expect(() => loadConfig(tmpFile(c))).toThrow(/holiday/);
    });
});

describe('configHash', () => {
    it('is stable and changes with the seed', () => {
        const cfg = loadConfig(DAY);
        expect(configHash(cfg)).toMatch(/^[0-9a-f]{64}$/);
        expect(configHash(loadConfig(DAY))).toBe(configHash(cfg));
        expect(configHash({ ...cfg, seed: cfg.seed + 1 })).not.toBe(configHash(cfg));
    });
});
