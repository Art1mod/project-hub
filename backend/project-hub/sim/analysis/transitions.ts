import { Session } from './dataset';

export interface TransitionRow { role: string; from: string; to: string; n: number }

/** Page changes counted by role, from the page before (`^` for the first page of a tab). Routes only. */
export function transitionRows(sessions: Session[]): TransitionRow[] {
    const counts = new Map<string, TransitionRow>();
    for (const s of sessions) {
        let prev = '^';
        for (const e of s.events) {
            if (e.type !== 'route_change' || !e.toRoute) continue;
            const key = `${e.role}|${prev}|${e.toRoute}`;
            const row = counts.get(key) ?? { role: e.role, from: prev, to: e.toRoute, n: 0 };
            row.n++;
            counts.set(key, row);
            prev = e.toRoute;
        }
    }
    return [...counts.values()].sort((x, y) => x.role.localeCompare(y.role) || x.from.localeCompare(y.from) || x.to.localeCompare(y.to));
}

export function toCsv(rows: TransitionRow[]): string {
    return 'role,from,to,count\n' + rows.map((r) => `${r.role},${r.from},${r.to},${r.n}`).join('\n') + (rows.length ? '\n' : '');
}
