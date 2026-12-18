import { build } from './fixture';
import { entityGuesses } from './entity';

const open = (t: number, h: string, type = 'project') => ({ t, type: 'entity_open', entityType: type, entityHash: h });
const hover = (t: number, h: string, type = 'project') => ({ t, type: 'link_hover', entityType: type, entityHash: h });

const s1 = build('s1', [hover(0, 'A'), open(100, 'A'), open(20000, 'A'), hover(29900, 'B'), open(30000, 'B')], { userHash: 'u', tenantHash: 't' });
const s2 = build('s2', [open(100000, 'A')], { userHash: 'u', tenantHash: 't' });
const s3 = build('s3', [open(200000, 'A')], { userHash: 'u', tenantHash: 't2' });
const s4 = build('s4', [hover(0, 'T', 'task'), open(50, 'T', 'task'), open(9000, 'U', 'task')], { userHash: 'v', tenantHash: 't' });

describe('entityGuesses', () => {
    const g = entityGuesses([s2, s1, s4, s3]); // given out of order on purpose

    it('counts project opens and how each simple guess does', () => {
        expect(g.projects).toEqual({ n: 5, hovered: 2 / 5, tabLast: 1 / 5, userLast: 1 / 5, userTop2: 2 / 5, hoveredOrUserLast: 3 / 5 });
    });

    it('never uses another tenant\'s history', () => {
        const only = entityGuesses([s3]);
        expect(only.projects).toMatchObject({ n: 1, userLast: 0, userTop2: 0 });
    });

    it('measures how many task opens were hovered first', () => {
        expect(g.tasks).toEqual({ n: 2, hovered: 0.5 });
    });
});
