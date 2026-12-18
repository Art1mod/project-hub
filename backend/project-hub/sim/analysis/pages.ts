import { PredictorEvent } from '../predict/types';
import { Session } from './dataset';

/** How long before a page change a hover still counts as a warning. */
export const HOVER_WINDOW_MS = 5000;

export interface PageWait { route: string; loads: number; miss: number; stale: number; hit: number; waitMs: number }
export interface MissCauses { total: number; entry: number; hovered: number; unwarned: number; hoveredInTime: number }
export interface GapSummary { route: string; n: number; medianMs: number; p90Ms: number; within30s: number; within5min: number }

/** Page loads per route by cache state; waiting time counts misses only. */
export function pageWaits(sessions: Session[]): PageWait[] {
    const by = new Map<string, PageWait>();
    for (const s of sessions) {
        for (const r of s.raw) {
            if (r.type !== 'page_ready' || !r.toRoute) continue;
            const w = by.get(r.toRoute) ?? { route: r.toRoute, loads: 0, miss: 0, stale: 0, hit: 0, waitMs: 0 };
            w.loads++;
            if (r.cacheState === 'miss') { w.miss++; w.waitMs += r.latencyMs ?? 0; }
            else if (r.cacheState === 'stale') w.stale++;
            else if (r.cacheState === 'hit') w.hit++;
            by.set(r.toRoute, w);
        }
    }
    return [...by.values()].sort((a, b) => a.route.localeCompare(b.route));
}

/** The earliest hover of the same page as events[index] (a route_change) inside the window, or null. */
export function firstHoverBefore(events: PredictorEvent[], index: number, windowMs: number): PredictorEvent | null {
    const target = events[index];
    for (let i = 0; i < index; i++) {
        const e = events[i];
        if (e.type === 'link_hover' && e.toRoute === target.toRoute && target.clientTs - e.clientTs <= windowMs) return e;
    }
    return null;
}

/** Why each cache miss happened: first page of a tab, a hovered page change, or a page change with no hover. */
export function missCauses(sessions: Session[], windowMs = HOVER_WINDOW_MS): MissCauses {
    const out: MissCauses = { total: 0, entry: 0, hovered: 0, unwarned: 0, hoveredInTime: 0 };
    for (const s of sessions) {
        const firstChange = s.events.findIndex((e) => e.type === 'route_change');
        s.raw.forEach((r, i) => {
            if (r.type !== 'page_ready' || r.cacheState !== 'miss') return;
            out.total++;
            let c = i;
            while (c >= 0 && !(s.events[c].type === 'route_change' && s.events[c].toRoute === r.toRoute)) c--;
            if (c < 0 || c === firstChange) { out.entry++; return; }
            const hover = firstHoverBefore(s.events, c, windowMs);
            if (!hover) { out.unwarned++; return; }
            out.hovered++;
            if (s.events[c].clientTs - hover.clientTs >= (r.latencyMs ?? 0)) out.hoveredInTime++;
        });
    }
    return out;
}

function pick(sorted: number[], rank: number): number {
    return sorted[Math.min(sorted.length - 1, Math.max(0, rank))];
}

/** Time from one page change to the next, by the page being left. */
export function gapsByPage(sessions: Session[]): GapSummary[] {
    const by = new Map<string, number[]>();
    for (const s of sessions) {
        const changes = s.events.filter((e) => e.type === 'route_change' && e.toRoute);
        for (let i = 0; i + 1 < changes.length; i++) {
            const route = changes[i].toRoute as string;
            const list = by.get(route) ?? [];
            list.push(changes[i + 1].clientTs - changes[i].clientTs);
            by.set(route, list);
        }
    }
    return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([route, list]) => {
        const sorted = [...list].sort((a, b) => a - b);
        const n = sorted.length;
        return {
            route, n,
            medianMs: pick(sorted, Math.floor((n - 1) / 2)),
            p90Ms: pick(sorted, Math.ceil(0.9 * n) - 1),
            within30s: sorted.filter((g) => g <= 30000).length / n,
            within5min: sorted.filter((g) => g <= 300000).length / n,
        };
    });
}
