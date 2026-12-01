import * as fs from 'fs';
import * as path from 'path';
import { Prisma } from '@prisma/client';
import { stableStringify } from './ai/stable-json';
import { sessionsToRows } from './generate';
import { createRng } from './rng';
import { configHash, ScenarioConfig } from './scenario/config';
import { Label, ScenarioRun } from './scheduler';
import { timeline } from './timeline';
import { WorldRows } from './world-db';

export type NavEventRow = Prisma.NavEventCreateManyInput & { clientTs: Date; createdAt: Date };

/** A saved run. Events are NavEvent rows; labels are kept apart and never shown to a predictor. */
export interface Trace {
    runId: string;
    config: ScenarioConfig;
    configHash: string;
    world: WorldRows;
    events: NavEventRow[];
    labels: Label[];
}

/** The run's NavEvent rows, as they would be stored. */
export function runRows(run: ScenarioRun, salt: string): NavEventRow[] {
    const rng = createRng(run.cfg.seed).fork(`rows:${run.runId}`);
    return sessionsToRows(run.sessions, run.team, salt, rng) as NavEventRow[];
}

const lines = (values: unknown[]) => values.map((v) => JSON.stringify(JSON.parse(stableStringify(v)))).join('\n') + '\n';
const parseLines = <T>(text: string) => text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);

export function writeTrace(dir: string, run: ScenarioRun, salt: string): void {
    fs.mkdirSync(dir, { recursive: true });
    const write = (file: string, text: string) => fs.writeFileSync(path.join(dir, file), text);
    write('config.json', stableStringify({ runId: run.runId, configHash: configHash(run.cfg), config: run.cfg }) + '\n');
    write('world.json', stableStringify(run.worldRows) + '\n');
    write('events.jsonl', lines(runRows(run, salt)));
    write('labels.jsonl', lines(run.labels));
    write('timeline.md', timeline(run) + '\n');
}

export function readTrace(dir: string): Trace {
    const read = (file: string) => fs.readFileSync(path.join(dir, file), 'utf8');
    const { runId, configHash: hash, config } = JSON.parse(read('config.json')) as { runId: string; configHash: string; config: ScenarioConfig };
    const events = parseLines<NavEventRow>(read('events.jsonl'))
        .map((e) => ({ ...e, clientTs: new Date(e.clientTs), createdAt: new Date(e.createdAt) }));
    const labels = parseLines<Label>(read('labels.jsonl')).map((l) => ({ ...l, start: new Date(l.start), end: new Date(l.end) }));
    return { runId, config, configHash: hash, world: JSON.parse(read('world.json')) as WorldRows, events, labels };
}
