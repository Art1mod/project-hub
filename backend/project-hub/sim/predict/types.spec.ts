import { PREDICTOR_FIELDS, toPredictorEvent } from './types';

describe('toPredictorEvent', () => {
    const row = {
        id: 'x', sessionId: 's1', userHash: 'u', tenantHash: 't', role: 'MEMBER', type: 'route_change',
        fromRoute: '/projects', toRoute: '/projects/:id', entityType: null, entityHash: undefined, trigger: 'project_row',
        position: 2, page: null, action: undefined, clientTs: new Date('2026-12-07T08:00:00.000Z'),
        // not allowed to reach a predictor:
        latencyMs: 40, cacheState: 'miss', dwellMs: 5, bytes: 9, origin: 'synthetic', detail: { a: 1 },
        runId: 'r', visitId: 'v', person: 'worker 1', dayType: 'friday', scenario: 'S-W1', variant: 3,
    };

    it('copies exactly the allowed fields, even from a row that carries outcomes and labels', () => {
        const e = toPredictorEvent(row);
        expect(Object.keys(e).sort()).toEqual([...PREDICTOR_FIELDS].sort());
        for (const banned of ['latencyMs', 'cacheState', 'dwellMs', 'bytes', 'detail', 'runId', 'dayType', 'scenario', 'variant', 'id']) {
            expect(e).not.toHaveProperty(banned);
        }
    });

    it('turns missing values into null and the time into milliseconds', () => {
        const e = toPredictorEvent(row);
        expect(e).toMatchObject({ sessionId: 's1', role: 'MEMBER', toRoute: '/projects/:id', entityType: null, entityHash: null, page: null, action: null, position: 2 });
        expect(e.clientTs).toBe(Date.parse('2026-12-07T08:00:00.000Z'));
    });
});
