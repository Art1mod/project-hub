/** What a predictor may see of an event: exactly the fields a NavEvent row carries about behavior, never outcomes or labels. */
export interface PredictorEvent {
    sessionId: string;
    userHash: string;
    tenantHash: string;
    role: string;
    type: string;
    fromRoute: string | null;
    toRoute: string | null;
    entityType: string | null;
    entityHash: string | null;
    trigger: string | null;
    position: number | null;
    page: number | null;
    action: string | null;
    clientTs: number;
}

export const PREDICTOR_FIELDS = [
    'sessionId', 'userHash', 'tenantHash', 'role', 'type', 'fromRoute', 'toRoute', 'entityType', 'entityHash',
    'trigger', 'position', 'page', 'action', 'clientTs',
] as const satisfies readonly (keyof PredictorEvent)[];

/** Copies exactly the allowed fields; missing values become null and the time becomes milliseconds. */
export function toPredictorEvent(row: object): PredictorEvent {
    const r = row as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const field of PREDICTOR_FIELDS) out[field] = r[field] ?? null;
    out.clientTs = new Date(r.clientTs as Date | string | number).getTime();
    return out as unknown as PredictorEvent;
}

/** A page the person may open next, with how likely that is. */
export interface Candidate {
    route: string;
    p: number;
}

export interface Predictor {
    name: string;
    /** Learns from whole sessions (in time order). */
    train(sessions: PredictorEvent[][]): void;
    /** Sees one event of a running session; never a later one. */
    observe(e: PredictorEvent): void;
    /** Likely next pages for the session, most likely first; probabilities add up to at most 1. */
    predict(sessionId: string): Candidate[];
    /** Forgets what it saw of running sessions, keeping what it learned. */
    forget(): void;
}
