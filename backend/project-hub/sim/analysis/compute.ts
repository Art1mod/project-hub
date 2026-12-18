import { lastPages, mostCommon } from '../predict/last-pages';
import { Predictor } from '../predict/types';
import { RunData, Session, visitAt } from './dataset';
import { EntityGuesses, entityGuesses } from './entity';
import { Group, groupUsed, hoveredFirstShare, judgeHovers, leadShare } from './hover';
import { Accuracy, accuracy, annotate, chooseThreshold, CurvePoint, Prediction, predictions, thresholdCurve } from './next-page';
import { GapSummary, MissCauses, PageWait, gapsByPage, missCauses, pageWaits } from './pages';
import { TransitionRow, transitionRows } from './transitions';

export interface RunSets { train: RunData[]; validate: RunData[]; test: RunData[]; extra: RunData[] }

export const THRESHOLDS = [0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
/** A prefetch must be used at least this often on the validation seeds (the builder's call). */
export const MIN_PRECISION = 0.6;
const HELD_OUT_VARIANT = 3;

const MAKERS: (() => Predictor)[] = [
    mostCommon,
    () => lastPages({ order: 1 }),
    () => lastPages({ order: 1, byRole: true }),
    () => lastPages({ order: 2 }),
];

export interface Range { min: number; max: number }
export interface PredictorResult { name: string; validation: Accuracy; test: Accuracy; perSeedTop1: Range; perSeedTop3: Range }
export interface AccuracyGroup extends Accuracy { key: string }

export interface Analysis {
    sizes: { set: string; runs: number; sessions: number; events: number }[];
    pageWaits: PageWait[];
    missCauses: MissCauses;
    missLatency: { medianMs: number; p90Ms: number };
    gaps: GapSummary[];
    predictors: PredictorResult[];
    best: string;
    curve: { validation: CurvePoint[]; test: CurvePoint[] };
    threshold: number | null;
    byRole: AccuracyGroup[];
    byDayType: AccuracyGroup[];
    extraByDayType: AccuracyGroup[];
    heldOut: { n: number; normal: Accuracy; withoutVariant: Accuracy } | null;
    hover: {
        n: number;
        usedShare: number;
        byTrigger: Group[];
        byBucket: Group[];
        lead: { label: string; share: number }[];
        hoveredFirst: number;
    };
    entity: EntityGuesses;
    transitions: TransitionRow[];
}

const sessionsOfRuns = (runs: RunData[]) => runs.flatMap((r) => r.sessions);
const count = (runs: RunData[]) => ({ runs: runs.length, sessions: sessionsOfRuns(runs).length, events: sessionsOfRuns(runs).reduce((n, s) => n + s.events.length, 0) });

/** The sessions of a run without the events of visits that hold a variant, cut into one piece per visit. */
export function withoutVariant(run: RunData, variant: number): Session[] {
    const out: Session[] = [];
    for (const s of run.sessions) {
        const pieces = new Map<string, Session>();
        s.events.forEach((e, i) => {
            const visit = visitAt(run, s.sessionId, e.clientTs);
            if (visit?.variants.includes(variant)) return;
            const key = `${s.sessionId}#${visit?.visitId ?? 'none'}`;
            const piece = pieces.get(key) ?? { sessionId: key, raw: [], events: [] };
            piece.raw.push(s.raw[i]);
            piece.events.push(e);
            pieces.set(key, piece);
        });
        out.push(...pieces.values());
    }
    return out;
}

function trained(make: () => Predictor, train: Session[]): Predictor {
    const model = make();
    model.train(train.map((s) => s.events));
    return model;
}

const predsOn = (model: Predictor, runs: RunData[]): Prediction[] => runs.flatMap((r) => annotate(predictions(model, r.sessions), r));

function range(preds: Prediction[], pick: (a: Accuracy) => number): Range {
    const seeds = [...new Set(preds.map((p) => p.seed))];
    const values = seeds.map((seed) => pick(accuracy(preds.filter((p) => p.seed === seed))));
    return { min: Math.min(...values), max: Math.max(...values) };
}

function groups(preds: Prediction[], keyOf: (p: Prediction) => string): AccuracyGroup[] {
    const keys = [...new Set(preds.map(keyOf))].sort();
    return keys.map((key) => ({ key, ...accuracy(preds.filter((p) => keyOf(p) === key)) }));
}

function pct(sorted: number[], q: number): number {
    if (sorted.length === 0) return 0;
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}

export function analyze(sets: RunSets): Analysis {
    const main = [...sets.train, ...sets.validate, ...sets.test];
    const mainSessions = sessionsOfRuns(main);
    const trainSessions = sessionsOfRuns(sets.train);

    const predictors: PredictorResult[] = MAKERS.map((make) => {
        const model = trained(make, trainSessions);
        const val = predsOn(model, sets.validate);
        const test = predsOn(model, sets.test);
        return { name: model.name, validation: accuracy(val), test: accuracy(test), perSeedTop1: range(test, (a) => a.top1), perSeedTop3: range(test, (a) => a.top3) };
    });
    // The best one on the validation seeds; ties go to the earlier (simpler) one.
    const bestIndex = predictors.reduce((b, p, i) => (p.validation.top1 > predictors[b].validation.top1 ? i : b), 0);
    const best = predictors[bestIndex].name;
    const bestModel = trained(MAKERS[bestIndex], trainSessions);

    const validationPreds = predsOn(bestModel, sets.validate);
    const testPreds = predsOn(bestModel, sets.test);
    const curve = { validation: thresholdCurve(validationPreds, THRESHOLDS), test: thresholdCurve(testPreds, THRESHOLDS) };

    const extraPreds = predsOn(bestModel, sets.extra);

    const normal = testPreds.filter((p) => p.variants?.includes(HELD_OUT_VARIANT));
    let heldOut: Analysis['heldOut'] = null;
    if (normal.length > 0) {
        const reduced = trained(MAKERS[bestIndex], sets.train.flatMap((r) => withoutVariant(r, HELD_OUT_VARIANT)));
        const without = predsOn(reduced, sets.test).filter((p) => p.variants?.includes(HELD_OUT_VARIANT));
        heldOut = { n: normal.length, normal: accuracy(normal), withoutVariant: accuracy(without) };
    }

    const missLatencies = mainSessions.flatMap((s) => s.raw)
        .filter((r) => r.type === 'page_ready' && r.cacheState === 'miss' && r.latencyMs != null)
        .map((r) => r.latencyMs as number).sort((a, b) => a - b);
    const medianMs = pct(missLatencies, 0.5);
    const p90Ms = pct(missLatencies, 0.9);

    const hoverSessions = sessionsOfRuns([...sets.validate, ...sets.test]);
    const judged = judgeHovers(bestModel, hoverSessions);

    return {
        sizes: [
            { set: 'train', ...count(sets.train) }, { set: 'validate', ...count(sets.validate) },
            { set: 'test', ...count(sets.test) }, { set: 'extra days', ...count(sets.extra) },
        ],
        pageWaits: pageWaits(mainSessions),
        missCauses: missCauses(mainSessions),
        missLatency: { medianMs, p90Ms },
        gaps: gapsByPage(mainSessions),
        predictors, best, curve,
        threshold: chooseThreshold(curve.validation, MIN_PRECISION),
        byRole: groups(testPreds, (p) => p.role),
        byDayType: groups(testPreds, (p) => p.dayType ?? 'unknown'),
        extraByDayType: groups(extraPreds, (p) => p.dayType ?? 'unknown'),
        heldOut,
        hover: {
            n: judged.length,
            usedShare: judged.length === 0 ? 0 : judged.filter((j) => j.used).length / judged.length,
            byTrigger: groupUsed(judged, (j) => (j.entityType ? `${j.trigger} / ${j.entityType}` : j.trigger)),
            byBucket: groupUsed(judged, (j) => j.bucket),
            lead: [
                { label: '200 ms', share: leadShare(judged, 200) }, { label: '500 ms', share: leadShare(judged, 500) },
                { label: '1000 ms', share: leadShare(judged, 1000) },
                { label: `typical miss load (${medianMs} ms)`, share: leadShare(judged, medianMs) },
                { label: `slow miss load (${p90Ms} ms)`, share: leadShare(judged, p90Ms) },
            ],
            hoveredFirst: hoveredFirstShare(hoverSessions),
        },
        entity: entityGuesses(mainSessions),
        transitions: transitionRows(mainSessions),
    };
}
