import { toPredictorEvent, PredictorEvent } from '../predict/types';
import { NavEventRow, readTrace } from '../trace';

/** One browser tab: the raw rows (outcomes included) and, index for index, what a predictor may see. */
export interface Session {
    sessionId: string;
    raw: NavEventRow[];
    events: PredictorEvent[];
}

/** One time a person used the app. Day type and variants come from the labels and only group results. */
export interface VisitInfo {
    visitId: string;
    sessionId: string;
    dayType: string;
    variants: number[];
    start: number;
    end: number;
}

export interface RunData {
    runId: string;
    seed: number;
    sessions: Session[];
    visits: VisitInfo[];
}

/** Groups rows by tab, keeping the order they came in. */
export function sessionsOf(rows: NavEventRow[]): Session[] {
    const sessions = new Map<string, Session>();
    for (const raw of rows) {
        if (!sessions.has(raw.sessionId)) sessions.set(raw.sessionId, { sessionId: raw.sessionId, raw: [], events: [] });
        const s = sessions.get(raw.sessionId)!;
        s.raw.push(raw);
        s.events.push(toPredictorEvent(raw));
    }
    return [...sessions.values()];
}

export function loadRun(dir: string, seed: number): RunData {
    const trace = readTrace(dir);
    const visits = new Map<string, VisitInfo>();
    for (const l of trace.labels) {
        const v = visits.get(l.visitId) ?? {
            visitId: l.visitId, sessionId: l.sessionId, dayType: l.dayType, variants: [], start: l.start.getTime(), end: l.end.getTime(),
        };
        v.variants.push(l.variant);
        visits.set(l.visitId, v);
    }
    return { runId: trace.runId, seed, sessions: sessionsOf(trace.events), visits: [...visits.values()].sort((a, b) => a.start - b.start) };
}

/** The visit an event belongs to: the last one of its tab that had started by then. */
export function visitAt(run: RunData, sessionId: string, ts: number): VisitInfo | undefined {
    let found: VisitInfo | undefined;
    for (const v of run.visits) {
        if (v.sessionId === sessionId && v.start <= ts + 1) found = v;
    }
    return found;
}

export const dayTypeAt = (run: RunData, sessionId: string, ts: number) => visitAt(run, sessionId, ts)?.dayType ?? 'unknown';
