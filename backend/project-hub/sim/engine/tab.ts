import { CacheModel, PageRoute } from './cache-model';
import { HoverTracker } from './hover';

/** What a person remembers, in any tab (the app keeps the dashboard choice in localStorage). */
export interface PersonMemory {
    /** orgId -> project chosen on the dashboard. */
    filterByOrg: Map<string, string>;
    /** orgId -> the project this person mostly works in. */
    focusByOrg: Map<string, string>;
    recentProjects: string[];
    recentTasks: string[];
}

export const newMemory = (): PersonMemory => ({ filterByOrg: new Map(), focusByOrg: new Map(), recentProjects: [], recentTasks: [] });

/** One browser tab: one telemetry session, one query cache. Survives between visits while left open. */
export class TabState {
    readonly cache = new CacheModel();
    /** The 2 s hover cooldown lives in page memory. */
    readonly hovers = new HoverTracker();
    started = false;
    /** Logged out: the tab cannot be returned to. */
    ended = false;
    route: PageRoute | null = null;
    projectId: string | undefined;
    page = 1;
    sort: { by: 'status' | 'priority'; order: 'asc' | 'desc' } | null = null;
    openTask: string | undefined;
    previousOrgId: string | undefined;
    lastRouteAt: number | null = null;
    /** When the tab was last used, to measure how long it was hidden. */
    lastActiveAt: number | null = null;
    /** Hidden time not yet reported on a route_change. */
    hiddenMs = 0;

    constructor(readonly sessionId: string, public orgId: string, readonly memory: PersonMemory) {}
}
