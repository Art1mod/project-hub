import { Candidate, Predictor } from '../predict/types';
import { RunData, Session, visitAt } from './dataset';

/** One guess of the next page, made just before the page change. */
export interface Prediction {
    sessionId: string;
    ts: number;
    role: string;
    actual: string;
    ranked: Candidate[];
    seed?: number;
    dayType?: string;
    variants?: number[];
}

/** Replays the sessions event by event. The first page of a tab is not scored: nothing came before it. */
export function predictions(model: Predictor, sessions: Session[]): Prediction[] {
    model.forget();
    const out: Prediction[] = [];
    for (const s of sessions) {
        let pages = 0;
        for (const e of s.events) {
            if (e.type === 'route_change' && e.toRoute) {
                if (pages > 0) out.push({ sessionId: s.sessionId, ts: e.clientTs, role: e.role, actual: e.toRoute, ranked: model.predict(s.sessionId) });
                pages++;
            }
            model.observe(e);
        }
    }
    model.forget();
    return out;
}

/** Adds the run's labels to the guesses, for grouping. The labels never reach the model. */
export function annotate(preds: Prediction[], run: RunData): Prediction[] {
    return preds.map((p) => {
        const visit = visitAt(run, p.sessionId, p.ts);
        return { ...p, seed: run.seed, dayType: visit?.dayType ?? 'unknown', variants: visit?.variants ?? [] };
    });
}

export interface Accuracy {
    n: number;
    top1: number;
    top3: number;
}

export function accuracy(preds: Prediction[]): Accuracy {
    if (preds.length === 0) return { n: 0, top1: 0, top3: 0 };
    const top1 = preds.filter((p) => p.ranked[0]?.route === p.actual).length;
    const top3 = preds.filter((p) => p.ranked.slice(0, 3).some((c) => c.route === p.actual)).length;
    return { n: preds.length, top1: top1 / preds.length, top3: top3 / preds.length };
}

export interface CurvePoint {
    threshold: number;
    /** Pages that would be prefetched. */
    issued: number;
    /** Of those, the page that was opened next. */
    used: number;
    /** Share of page changes whose page was prefetched. */
    coverage: number;
    /** Share of prefetches that were used. */
    precision: number;
}

/** Prefetch every page the model gives at least this probability, and see how well it goes. */
export function thresholdCurve(preds: Prediction[], thresholds: number[]): CurvePoint[] {
    return thresholds.map((threshold) => {
        let issued = 0, used = 0, covered = 0;
        for (const p of preds) {
            const picked = p.ranked.filter((c) => c.p >= threshold);
            issued += picked.length;
            if (picked.some((c) => c.route === p.actual)) { used++; covered++; }
        }
        return { threshold, issued, used, coverage: preds.length ? covered / preds.length : 0, precision: issued ? used / issued : 0 };
    });
}

/** The lowest threshold whose prefetches are used at least `minPrecision` of the time, or null. */
export function chooseThreshold(curve: CurvePoint[], minPrecision: number): number | null {
    const ok = curve.filter((c) => c.issued > 0 && c.precision >= minPrecision).map((c) => c.threshold);
    return ok.length ? Math.min(...ok) : null;
}
