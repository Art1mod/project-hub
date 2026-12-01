import { TelemetryEventDto } from '../../src/telemetry/dto/create-telemetry-batch.dto';
import { CAL, CacheState } from '../calibration';
import { Rng } from '../rng';
import { PageRoute } from './cache-model';

/** Timing and emission rules shared by the session runner and the visit runner. */

export interface SimEvent {
    orgId: string;
    event: TelemetryEventDto;
}

export type EventFields = Omit<TelemetryEventDto, 'clientTs'>;

export const MAX_DWELL_MS = 86_400_000;
export const MAX_THINK_MS = 120_000;
/** Chance that a gap while reading a page ends in a hover (the rest is silent reading). */
export const AMBIENT_HOVER_P: Partial<Record<PageRoute, number>> = {
    '/dashboard': 0.9,
    '/projects': 0.8,
    '/projects/:id': 0.35,
    '/members': 0.5,
    '/invitations': 0.5,
};

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** A short pause inside a step (filling a form, reading a task). */
export const thinkMs = (rng: Rng, scale = 1) => clamp(rng.lognormal(CAL.gapMs.median, CAL.gapMs.p90) * scale, 200, MAX_THINK_MS);

export const latencyMs = (rng: Rng, state: CacheState) =>
    Math.round(clamp(rng.lognormal(CAL.latencyMs[state].median, CAL.latencyMs[state].p90), 1, 5000));

/** A simulated clock that collects events. Timestamps never go backwards. */
export class EventClock {
    readonly events: SimEvent[] = [];

    /** `start`, when given, is emitted just before the first event (the app's session_start). */
    constructor(public t: number, private start: EventFields | null) {}

    emit(orgId: string, fields: EventFields, at = this.t): void {
        const when = Math.max(Math.round(at), this.t);
        const push = (f: EventFields) => this.events.push({ orgId, event: { ...f, clientTs: new Date(when).toISOString() } as TelemetryEventDto });
        if (this.start) {
            push(this.start);
            this.start = null;
        }
        push(fields);
        this.t = when;
    }

    wait(ms: number): void {
        this.t += Math.max(0, Math.round(ms));
    }

    think(rng: Rng, scale = 1): void {
        this.wait(thinkMs(rng, scale));
    }
}
