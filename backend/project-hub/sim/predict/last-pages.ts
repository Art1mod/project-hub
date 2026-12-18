import { Candidate, Predictor, PredictorEvent } from './types';

export interface LastPagesOptions {
    /** How many of the latest pages to look at: 0 is the most common page overall. */
    order: 0 | 1 | 2;
    /** Learn separately for each role. */
    byRole?: boolean;
    /** 0 to 1: how far a hover pulls the hovered page towards certain. */
    hoverBoost?: number;
}

type Counts = Map<string, Map<string, number>>;
interface State {
    routes: string[];
    role: string;
    hover: string | null;
}

const ENTRY = '^';
const byLikelihood = (a: Candidate, b: Candidate) => b.p - a.p || (a.route < b.route ? -1 : 1);

function name(o: LastPagesOptions): string {
    const base = o.order === 0 ? 'most common page' : o.order === 1 ? 'current page' : 'last two pages';
    return `${base}${o.byRole ? ' + role' : ''}${o.hoverBoost ? ' + hover' : ''}`;
}

/**
 * Next page from the latest pages of the tab, backing off to fewer pages when the history was never seen.
 * It sees only route changes and hovers, one event at a time, and learns only in `train`.
 */
export function lastPages(o: LastPagesOptions): Predictor {
    const counts: Counts = new Map();
    const states = new Map<string, State>();

    /** Keys from the most to the least specific. */
    const keys = (routes: string[], role: string): string[] => {
        const prefix = o.byRole ? `${role}|` : '';
        if (routes.length === 0) return [`${prefix}${ENTRY}`];
        const last = routes[routes.length - 1];
        const before = routes.length > 1 ? routes[routes.length - 2] : '-';
        return [
            ...(o.order >= 2 ? [`${prefix}2|${before}|${last}`] : []),
            ...(o.order >= 1 ? [`${prefix}1|${last}`] : []),
            `${prefix}0`,
        ];
    };

    const bump = (key: string, route: string) => {
        const m = counts.get(key) ?? new Map<string, number>();
        m.set(route, (m.get(route) ?? 0) + 1);
        counts.set(key, m);
    };

    return {
        name: name(o),

        train(sessions) {
            for (const session of sessions) {
                const routes: string[] = [];
                for (const e of session) {
                    if (e.type !== 'route_change' || !e.toRoute) continue;
                    for (const key of keys(routes, e.role)) bump(key, e.toRoute);
                    routes.push(e.toRoute);
                }
            }
        },

        observe(e: PredictorEvent) {
            const s = states.get(e.sessionId) ?? { routes: [], role: e.role, hover: null };
            s.role = e.role;
            if (e.type === 'route_change' && e.toRoute) {
                s.routes = [...s.routes, e.toRoute].slice(-2);
                s.hover = null;
            } else if (e.type === 'link_hover' && e.toRoute) {
                s.hover = e.toRoute;
            }
            states.set(e.sessionId, s);
        },

        predict(sessionId) {
            const s = states.get(sessionId) ?? { routes: [], role: '', hover: null };
            const seen = keys(s.routes, s.role).map((k) => counts.get(k)).find((m) => m !== undefined);
            if (!seen) return [];
            const total = [...seen.values()].reduce((a, b) => a + b, 0);
            let out: Candidate[] = [...seen].map(([route, c]) => ({ route, p: c / total }));

            if (o.hoverBoost && s.hover) {
                const hovered = s.hover;
                const p0 = out.find((c) => c.route === hovered)?.p ?? 0;
                const p1 = p0 + o.hoverBoost * (1 - p0);
                const scale = p0 < 1 ? (1 - p1) / (1 - p0) : 0;
                out = [...out.filter((c) => c.route !== hovered).map((c) => ({ route: c.route, p: c.p * scale })), { route: hovered, p: p1 }];
            }
            return out.sort(byLikelihood);
        },

        forget() {
            states.clear();
        },
    };
}

export const mostCommon = (): Predictor => lastPages({ order: 0 });
