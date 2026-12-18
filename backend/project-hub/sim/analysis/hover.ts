import { Predictor } from '../predict/types';
import { Session } from './dataset';
import { HOVER_WINDOW_MS, firstHoverBefore } from './pages';

export type Bucket = 'unlikely' | 'possible' | 'likely';

export interface HoverJudgement {
    trigger: string;
    entityType: string | null;
    /** The hovered page or entity was opened within the window. */
    used: boolean;
    /** Time from the hover to the opening, when used. */
    leadMs: number | null;
    /** How likely the model thought this page was just before the hover. */
    prior: number;
    bucket: Bucket;
}

export function bucketOf(p: number): Bucket {
    return p < 0.1 ? 'unlikely' : p < 0.4 ? 'possible' : 'likely';
}

/** Judges each link_hover at its moment: was what it pointed at opened within the window? */
export function judgeHovers(model: Predictor, sessions: Session[], windowMs = HOVER_WINDOW_MS): HoverJudgement[] {
    model.forget();
    const out: HoverJudgement[] = [];
    for (const s of sessions) {
        const ev = s.events;
        for (let i = 0; i < ev.length; i++) {
            const e = ev[i];
            if (e.type === 'link_hover') {
                const prior = e.toRoute ? (model.predict(s.sessionId).find((c) => c.route === e.toRoute)?.p ?? 0) : 0;
                let leadMs: number | null = null;
                for (let j = i + 1; j < ev.length && ev[j].clientTs - e.clientTs <= windowMs; j++) {
                    const f = ev[j];
                    const hit = e.entityHash
                        ? f.type === 'entity_open' && f.entityHash === e.entityHash && f.entityType === e.entityType
                        : f.type === 'route_change' && f.toRoute === e.toRoute;
                    if (hit) { leadMs = f.clientTs - e.clientTs; break; }
                }
                out.push({ trigger: e.trigger ?? 'none', entityType: e.entityType, used: leadMs !== null, leadMs, prior, bucket: bucketOf(prior) });
            }
            model.observe(e);
        }
    }
    model.forget();
    return out;
}

export interface Group { key: string; n: number; usedShare: number }

export function groupUsed(js: HoverJudgement[], keyOf: (j: HoverJudgement) => string): Group[] {
    const by = new Map<string, HoverJudgement[]>();
    for (const j of js) by.set(keyOf(j), [...(by.get(keyOf(j)) ?? []), j]);
    return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, list]) => ({
        key, n: list.length, usedShare: list.filter((j) => j.used).length / list.length,
    }));
}

/** Share of used hovers that came at least `minMs` before the opening. */
export function leadShare(js: HoverJudgement[], minMs: number): number {
    const used = js.filter((j) => j.used);
    return used.length === 0 ? 0 : used.filter((j) => (j.leadMs as number) >= minMs).length / used.length;
}

/** Share of page changes (not the first of a tab) that were hovered within the window before. */
export function hoveredFirstShare(sessions: Session[], windowMs = HOVER_WINDOW_MS): number {
    let changes = 0;
    let hovered = 0;
    for (const s of sessions) {
        let seen = 0;
        s.events.forEach((e, i) => {
            if (e.type !== 'route_change') return;
            if (seen++ === 0) return;
            changes++;
            if (firstHoverBefore(s.events, i, windowMs)) hovered++;
        });
    }
    return changes === 0 ? 0 : hovered / changes;
}
