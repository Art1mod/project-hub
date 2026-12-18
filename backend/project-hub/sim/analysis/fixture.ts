import { toPredictorEvent } from '../predict/types';
import { NavEventRow } from '../trace';
import { Session } from './dataset';

/** One event of a hand-made test session. */
export interface Spec {
    t: number;
    type: string;
    toRoute?: string;
    fromRoute?: string;
    cacheState?: string;
    latencyMs?: number;
    entityType?: string;
    entityHash?: string;
    trigger?: string;
}

/** Builds a session from a list of events, for tests only. */
export function build(sessionId: string, specs: Spec[], opts: { role?: string; userHash?: string; tenantHash?: string } = {}): Session {
    const raw = specs.map((s) => ({
        sessionId, userHash: opts.userHash ?? 'u', tenantHash: opts.tenantHash ?? 't', role: opts.role ?? 'MEMBER', type: s.type,
        fromRoute: s.fromRoute ?? null, toRoute: s.toRoute ?? null, entityType: s.entityType ?? null, entityHash: s.entityHash ?? null,
        trigger: s.trigger ?? null, cacheState: s.cacheState ?? null, latencyMs: s.latencyMs ?? null, clientTs: new Date(s.t),
    })) as unknown as NavEventRow[];
    return { sessionId, raw, events: raw.map(toPredictorEvent) };
}
