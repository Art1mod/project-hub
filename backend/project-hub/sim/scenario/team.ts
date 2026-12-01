import { Role } from '@prisma/client';
import { SimOrg, SimUser } from '../population';
import { Rng } from '../rng';
import { Level, ScenarioConfig, TeamPersona } from './config';

export type Person = SimUser & {
    persona: TeamPersona;
    level: Level;
    /** This person's lasting habit: how much earlier or later than the others they start. */
    startShiftMin: number;
};

export interface Team {
    orgs: SimOrg[];
    users: Person[];
}

/**
 * The configured team. Ids and emails depend on the run id as well as the seed, so that several runs
 * can sit side by side in one database.
 */
export function buildTeam(rng: Rng, cfg: ScenarioConfig, runId: string): Team {
    const run = rng.fork(`team:${runId}`);
    const ids = run.fork('ids');
    const habits = run.fork('habits');
    const orgs: SimOrg[] = Array.from({ length: cfg.orgs }, (_, index) => ({
        id: ids.uuid(),
        index,
        size: index === 0 ? cfg.team.length : 0,
    }));

    const seen: Record<TeamPersona, number> = { manager: 0, worker: 0 };
    let owner = true;
    const users: Person[] = cfg.team.map(({ persona, level }) => {
        const n = ++seen[persona];
        // Only the first manager owns the first organization; everywhere else a manager is an admin.
        const first: Role = persona === 'worker' ? 'MEMBER' : owner ? 'OWNER' : 'ADMIN';
        if (persona === 'manager') owner = false;
        const rest: Role = persona === 'worker' ? 'MEMBER' : 'ADMIN';
        const max = cfg.irregularity.habitShiftMinutes;
        return {
            id: ids.uuid(),
            email: `${persona}${n}.${runId}@sim.invalid`.toLowerCase(),
            persona,
            level,
            startShiftMin: habits.int(-max, max),
            activity: 'regular',
            homeOrgId: orgs[0].id,
            memberships: orgs.map((o, i) => ({ orgId: o.id, role: i === 0 ? first : rest })),
        };
    });

    return { orgs, users };
}
