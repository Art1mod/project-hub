import { Team } from './scenario/team';
import { ScenarioRun, VisitRecord } from './scheduler';

/** Invented labels for the simulated people, such as `manager` or `worker 1 (newbie)`. */
export function personNames(team: Team): Map<string, string> {
    const seen = { manager: 0, worker: 0 };
    const several = team.users.filter((u) => u.persona === 'manager').length > 1;
    return new Map(team.users.map((u) => {
        const n = ++seen[u.persona];
        const name = u.persona === 'worker' ? `worker ${n} (${u.level})` : several ? `manager ${n}` : 'manager';
        return [u.id, name];
    }));
}

const length = (v: VisitRecord) => {
    const seconds = (v.end.getTime() - v.start.getTime()) / 1000;
    return seconds < 60 ? `${Math.round(seconds)} s` : `${(seconds / 60).toFixed(1)} min`;
};

/** A readable account of a run: per day and person, one table of visits. */
export function timeline(run: ScenarioRun): string {
    const { tz } = run.cfg;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
    const names = personNames(run.team);
    const dates = Array.from({ length: run.cfg.horizonDays }, (_, i) =>
        new Date(Date.parse(`${run.cfg.startDate}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));

    const out = [`# Run ${run.runId}`, '', `Seed ${run.cfg.seed}, time zone ${tz}. Simulated data.`, ''];
    for (const date of dates) {
        out.push(`# ${date}`, '');
        for (const person of run.team.users) {
            const visits = run.visits.filter((v) => v.personId === person.id && day.format(v.start) === date);
            if (visits.length === 0) {
                out.push(`## ${names.get(person.id)}, no visits`, '');
                continue;
            }
            out.push(
                `## ${names.get(person.id)}, ${visits[0].dayType} day, activity ${visits[0].activityLevel.toFixed(2)}`, '',
                '| start | length | kind | scenarios | tab | events | steps done | skipped | notes |',
                '|---|---|---|---|---|---|---|---|---|',
                ...visits.map((v) => `| ${[
                    clock.format(v.start), length(v), v.kind,
                    v.activities.map((a) => `${a.scenario}-${a.variant}`).join(' + '),
                    v.openTab ? 'left open' : 'new', v.events, v.taken.join(', '), v.skipped.join(', '), v.rare.join(', '),
                ].join(' | ')} |`),
                '',
            );
        }
    }
    return out.join('\n');
}
