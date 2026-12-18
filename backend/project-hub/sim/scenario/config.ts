import { createHash } from 'crypto';
import * as fs from 'fs';
import { z } from 'zod';
import { stableStringify } from '../ai/stable-json';

const share = z.number().min(0).max(1);
const range = z.tuple([z.number(), z.number()]);
const level = z.enum(['newbie', 'good', 'experienced']);
const persona = z.enum(['manager', 'worker']);
const scenarioId = z.enum(['S-M1', 'S-M2', 'S-M3', 'S-W1', 'S-W2', 'S-W3', 'S-X1', 'S-Q1']);
const perPersona = <T extends z.ZodType>(value: T) => z.strictObject({ manager: value, worker: value });

const levelParams = z.strictObject({
    rangePoint: z.enum(['low', 'mid', 'high']),
    actions: range,
    /** Multiplies how long a longer session lasts: above 1 is slower, below 1 is faster. Quick checks are not scaled. */
    sessionLengthFactor: z.number().positive(),
    dwellFactor: z.number().positive(),
    wrongTurn: share,
    linkStart: share,
    hoversPerNav: z.number().positive(),
    breadth: share,
    sortUse: share,
    filterUse: share,
    pageUse: share,
    panelUse: share,
});

const weekdays = z.strictObject({
    mon: z.record(z.string(), share),
    tue: z.record(z.string(), share),
    wed: z.record(z.string(), share),
    thu: z.record(z.string(), share),
    fri: z.record(z.string(), share),
});

const personaDays = z.strictObject({
    types: z.record(z.string(), z.strictObject({
        activity: z.number().positive(),
        favoured: z.array(scenarioId),
        singleShortSession: z.boolean().optional(),
    })),
    byWeekday: weekdays,
});

const schema = z.strictObject({
    name: z.string().min(1),
    seed: z.number().int(),
    startDate: z.iso.date(),
    horizonDays: z.union([z.literal(1), z.literal(7), z.literal(28)]),
    tz: z.string().min(1),
    team: z.array(z.strictObject({ persona, level })).min(1),
    orgs: z.number().int().positive(),
    orgWeights: z.array(z.number().positive()),
    staleTimeMs: z.number().int().min(0),
    gcTimeMs: z.number().int().min(0),
    levels: z.strictObject({ newbie: levelParams, good: levelParams, experienced: levelParams }),
    learning: z.strictObject({ afterSessions: z.number().int(), over: z.number().int().positive(), flagFirst: z.number().int() }),
    dayTypes: perPersona(personaDays),
    dailyVariation: range,
    activityWeights: z.strictObject({
        manager: z.partialRecord(scenarioId, z.number().positive()),
        worker: z.partialRecord(scenarioId, z.number().positive()),
        favouredBoost: z.number().positive(),
    }),
    limits: z.strictObject({
        workingMinutes: range,
        clusterMinutes: z.array(z.number()).min(1),
        clusterJitterMinutes: z.number().min(0),
        sessionMinutes: z.strictObject({ median: z.number().positive(), p90: z.number().positive(), max: z.number().positive() }),
        appMinutesPerDay: perPersona(z.number().positive()),
        breakMinutes: z.number().min(0),
        sessionsPerDay: perPersona(range),
        quickChecksPerDay: perPersona(range),
        quickCheckSeconds: range,
        weekendShare: share,
    }),
    rare: z.strictObject({
        longSession: z.strictObject({ probability: share, maxMinutes: z.number().positive() }),
        outsideHours: z.strictObject({ probability: share }),
        busyDay: z.strictObject({ probability: share, factor: z.number().min(1) }),
        longWeekend: z.strictObject({ probability: share }),
    }),
    irregularity: z.strictObject({
        skippedSession: share,
        extraSession: share,
        dayShiftMinutes: range,
        offScript: share,
        dayTypeSwap: share,
        absence: share,
        habitShiftMinutes: z.number().int().min(0),
    }),
    coupling: z.strictObject({ link: share, look: share }),
    openTabShare: share,
    excludeVariants: z.array(z.union([z.literal(1), z.literal(2), z.literal(3)])),
});

export type ScenarioConfig = z.infer<typeof schema>;
export type Level = z.infer<typeof level>;
export type TeamPersona = z.infer<typeof persona>;
export type LevelParams = z.infer<typeof levelParams>;
export type ScenarioId = z.infer<typeof scenarioId>;

/** Rules that span several fields, which the schema alone cannot state. */
function crossProblems(c: ScenarioConfig): string[] {
    const problems: string[] = [];
    for (const who of ['manager', 'worker'] as const) {
        const { types, byWeekday } = c.dayTypes[who];
        for (const [day, probabilities] of Object.entries(byWeekday)) {
            for (const name of Object.keys(probabilities)) {
                if (!types[name]) problems.push(`dayTypes ${who} ${day}: unknown day type ${name}`);
            }
            const sum = Object.values(probabilities).reduce((s, p) => s + p, 0);
            if (Math.abs(sum - 1) > 1e-9) problems.push(`dayTypes ${who} ${day}: probabilities sum to ${sum}, not 1`);
        }
    }
    if (c.orgWeights.length !== c.orgs) problems.push(`orgWeights has ${c.orgWeights.length} entries for ${c.orgs} orgs`);
    if (!c.team.some((m) => m.persona === 'manager')) problems.push('team has no manager');
    return problems;
}

export function loadConfig(file: string): ScenarioConfig {
    const parsed = schema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
    if (!parsed.success) throw new Error(`invalid scenario ${file}: ${z.prettifyError(parsed.error)}`);
    const problems = crossProblems(parsed.data);
    if (problems.length > 0) throw new Error(`invalid scenario ${file}: ${problems.join('; ')}`);
    return parsed.data;
}

export function configHash(c: ScenarioConfig): string {
    return createHash('sha256').update(stableStringify(c)).digest('hex');
}
