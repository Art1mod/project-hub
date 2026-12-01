import { Priority, Status } from '@prisma/client';
import { shuffle } from '../population';
import { Rng } from '../rng';
import { NO_LOGIN_PASSWORD, WorldRows } from '../world-db';
import { Team } from './team';

const HISTORY_MS = 30 * 86_400_000;
const PROJECTS_PER_ORG = 4;
/** The first project of each organization, long enough for three pages. */
const BIG_PROJECT_TASKS = [21, 30] as const;
const OTHER_PROJECT_TASKS = [6, 14] as const;
/** Open HIGH or URGENT tasks guaranteed per organization, so the "show all" list has two pages. */
const URGENT_OPEN = [12, 16] as const;
const ASSIGNED_PER_WORKER = 3;
const ASSIGNED_SHARE = 0.7;

const ORG_NAMES = ['Northwind Studio', 'Harbor Logistics', 'Maple Labs', 'Cedar Works', 'Bluepeak Group'];
const PROJECT_NAMES = [
    'Website Relaunch', 'Customer Onboarding', 'Brand Refresh', 'Mobile Support',
    'Warehouse Operations', 'Fleet Maintenance', 'Supplier Contracts', 'Route Planning',
    'Research Backlog', 'Lab Equipment', 'Data Cleanup', 'Release Preparation',
];
const VERBS = ['Review', 'Update', 'Prepare', 'Check', 'Draft', 'Test', 'Plan', 'Collect', 'Archive', 'Schedule', 'Compare', 'Verify'];
const OBJECTS = [
    'the budget', 'the checklist', 'the contract', 'the timeline', 'the report', 'the handover notes',
    'the price list', 'the meeting notes', 'the access list', 'the style guide', 'the inventory', 'the signup form',
];

interface Draft {
    projectId: string;
    title: string;
    status: Status;
    priority: Priority;
    assigneeId: string | null;
}

/** The starting organizations, projects and tasks of one run, built from the seed without AI. */
export function seedWorld(rng: Rng, team: Team, baseTime: Date): WorldRows {
    // Team ids depend on the run id, so forking on them keeps several runs apart in one database.
    const run = rng.fork(`world:${team.orgs.map((o) => o.id).join(',')}`);
    const ids = run.fork('ids');
    const dates = run.fork('dates');
    const at = () => new Date(baseTime.getTime() + Math.floor(dates.next() * HISTORY_MS));
    const stamps = () => {
        const createdAt = at();
        return { createdAt, updatedAt: createdAt };
    };
    const rows: WorldRows = { organizations: [], users: [], memberships: [], projects: [], tasks: [] };

    for (const user of team.users) {
        rows.users.push({ id: user.id, email: user.email, password: NO_LOGIN_PASSWORD, ...stamps() });
        for (const m of user.memberships) {
            rows.memberships.push({ id: ids.uuid(), role: m.role, userId: user.id, organizationId: m.orgId });
        }
    }

    const names = shuffle(run.fork('names'), PROJECT_NAMES);
    for (const org of team.orgs) {
        const r = run.fork(`org:${org.index}`);
        rows.organizations.push({ id: org.id, name: ORG_NAMES[org.index % ORG_NAMES.length], ...stamps() });

        const drafts: Draft[] = [];
        for (let p = 0; p < PROJECTS_PER_ORG; p++) {
            const projectId = ids.uuid();
            const name = names[(org.index * PROJECTS_PER_ORG + p) % names.length];
            rows.projects.push({ id: projectId, name, description: null, organizationId: org.id, ...stamps() });
            const [min, max] = p === 0 ? BIG_PROJECT_TASKS : OTHER_PROJECT_TASKS;
            const titles = shuffle(r, VERBS.flatMap((v) => OBJECTS.map((o) => `${v} ${o}`))).slice(0, r.int(min, max));
            for (const title of titles) {
                drafts.push({
                    projectId,
                    title,
                    status: r.weighted<Status>([['TODO', 0.4], ['IN_PROGRESS', 0.3], ['DONE', 0.3]]),
                    priority: r.weighted<Priority>([['LOW', 0.3], ['MEDIUM', 0.55], ['HIGH', 0.1], ['URGENT', 0.05]]),
                    assigneeId: null,
                });
            }
        }

        for (const d of shuffle(r, drafts).slice(0, r.int(URGENT_OPEN[0], URGENT_OPEN[1]))) {
            d.status = r.chance(0.6) ? 'TODO' : 'IN_PROGRESS';
            d.priority = r.chance(0.65) ? 'HIGH' : 'URGENT';
        }

        const workers = team.users.filter((u) => u.persona === 'worker');
        shuffle(r, drafts).forEach((d, i) => {
            if (i < workers.length * ASSIGNED_PER_WORKER) d.assigneeId = workers[i % workers.length].id;
            else if (r.chance(ASSIGNED_SHARE)) d.assigneeId = r.pick(team.users).id;
        });

        for (const d of drafts) rows.tasks.push({ id: ids.uuid(), description: null, ...d, ...stamps() });
    }
    return rows;
}
