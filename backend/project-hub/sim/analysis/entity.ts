import { Session } from './dataset';
import { HOVER_WINDOW_MS } from './pages';

export interface ProjectGuesses {
    n: number;
    /** The project had been hovered within the window before it was opened. */
    hovered: number;
    /** It is the project this tab opened last, in the same tenant. */
    tabLast: number;
    /** It is the project this user opened last, in the same tenant, in any tab. */
    userLast: number;
    /** It is one of the two projects this user opened most, in the same tenant. */
    userTop2: number;
    hoveredOrUserLast: number;
}

export interface EntityGuesses {
    projects: ProjectGuesses;
    tasks: { n: number; hovered: number };
}

interface Open { s: Session; i: number; ts: number }

/** How well simple guesses name the project or task that gets opened. History is never shared between tenants. */
export function entityGuesses(sessions: Session[], windowMs = HOVER_WINDOW_MS): EntityGuesses {
    const opens: Open[] = [];
    for (const s of sessions) s.events.forEach((e, i) => { if (e.type === 'entity_open' && e.entityHash) opens.push({ s, i, ts: e.clientTs }); });
    opens.sort((a, b) => a.ts - b.ts);

    const wasHovered = (o: Open) => {
        const e = o.s.events[o.i];
        return o.s.events.slice(0, o.i).some((h) => h.type === 'link_hover' && h.entityHash === e.entityHash && e.clientTs - h.clientTs <= windowMs);
    };

    const tabLast = new Map<string, string>();
    const userLast = new Map<string, string>();
    const counts = new Map<string, Map<string, number>>();
    const c = { n: 0, hovered: 0, tabLast: 0, userLast: 0, userTop2: 0, either: 0 };
    let taskN = 0;
    let taskHovered = 0;

    for (const o of opens) {
        const e = o.s.events[o.i];
        const hovered = wasHovered(o);
        if (e.entityType === 'task') { taskN++; if (hovered) taskHovered++; continue; }
        if (e.entityType !== 'project') continue;
        const hash = e.entityHash as string;
        const tabKey = `${e.sessionId}|${e.tenantHash}`;
        const userKey = `${e.userHash}|${e.tenantHash}`;
        const seen = counts.get(userKey) ?? new Map<string, number>();
        const top2 = [...seen.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2).map(([h]) => h);
        c.n++;
        if (hovered) c.hovered++;
        if (tabLast.get(tabKey) === hash) c.tabLast++;
        if (userLast.get(userKey) === hash) c.userLast++;
        if (top2.includes(hash)) c.userTop2++;
        if (hovered || userLast.get(userKey) === hash) c.either++;
        tabLast.set(tabKey, hash);
        userLast.set(userKey, hash);
        seen.set(hash, (seen.get(hash) ?? 0) + 1);
        counts.set(userKey, seen);
    }

    const share = (x: number, n: number) => (n === 0 ? 0 : x / n);
    return {
        projects: { n: c.n, hovered: share(c.hovered, c.n), tabLast: share(c.tabLast, c.n), userLast: share(c.userLast, c.n), userTop2: share(c.userTop2, c.n), hoveredOrUserLast: share(c.either, c.n) },
        tasks: { n: taskN, hovered: share(taskHovered, taskN) },
    };
}
