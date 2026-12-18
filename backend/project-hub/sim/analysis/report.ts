import { Accuracy } from './next-page';
import { Analysis, AccuracyGroup, MIN_PRECISION, Range } from './compute';

export interface ReportContext { prefix: string; train: number[]; validate: number[]; test: number[]; extraDays: number }

const pc = (x: number) => `${(x * 100).toFixed(1)}%`;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const rng = (r: Range) => `${pc(r.min)} to ${pc(r.max)}`;
const table = (head: string[], rows: (string | number)[][]) =>
    [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const accRows = (g: AccuracyGroup[]) => g.map((x) => [x.key, x.n, pc(x.top1), pc(x.top3)]);

/** The report as markdown. It holds counts, shares and route patterns only: no ids, hashes or free text. */
export function renderReport(a: Analysis, ctx: ReportContext): string {
    const best = a.predictors.find((p) => p.name === a.best)!;
    const chosen = a.threshold === null ? null : a.curve.test.find((p) => p.threshold === a.threshold)!;
    const c = a.missCauses;
    const out: string[] = [];

    out.push(`# Usage analysis: ${ctx.prefix}`, '',
        `Seeds learn: ${ctx.train.join(', ')}. Seeds that choose the threshold (validate): ${ctx.validate.join(', ')}. Seeds reported (test): ${ctx.test.join(', ')}. Extra single days: ${ctx.extraDays}.`, '',
        table(['Set', 'Runs', 'Sessions', 'Events'], a.sizes.map((s) => [s.set, s.runs, s.sessions, s.events])), '');

    out.push('## 1. Which pages are worth prefetching', '',
        `Page loads by what the app recorded. Wait is the summed load time of the misses (all main runs).`, '',
        table(['Page', 'Loads', 'Miss', 'Stale', 'Hit', 'Wait on misses'], a.pageWaits.map((w) => [w.route, w.loads, w.miss, w.stale, w.hit, secs(w.waitMs)])), '',
        `Why the ${c.total} misses happened:`, '',
        table(['Cause', 'Misses', 'Share'], [
            ['First page of a tab (nothing to warn)', c.entry, pc(c.total ? c.entry / c.total : 0)],
            ['Page change that was hovered first', c.hovered, pc(c.total ? c.hovered / c.total : 0)],
            ['Page change with no hover', c.unwarned, pc(c.total ? c.unwarned / c.total : 0)],
        ]), '',
        `Of the hovered ones, ${c.hoveredInTime} had a warning at least as long as the load (typical miss load ${a.missLatency.medianMs} ms, slow ${a.missLatency.p90Ms} ms).`, '');

    out.push('## 2. What comes next', '',
        `Learned on the learning seeds, scored on the test seeds. The range is the lowest and highest seed.`, '',
        table(['Predictor', 'Top 1 (test)', 'Top 1 range', 'Top 3 (test)', 'Top 3 range', 'Top 1 (validate)'],
            a.predictors.map((p) => [p.name, pc(p.test.top1), rng(p.perSeedTop1), pc(p.test.top3), rng(p.perSeedTop3), pc(p.validation.top1)])), '',
        `Best on the validation seeds: **${a.best}** (${best.test.n} guesses on the test seeds).`, '');

    out.push('## 3. How sure to be before fetching', '',
        `A prefetch is issued when the best guess has at least this probability; it is used when that page is the next one. The threshold is chosen on the validation seeds as the lowest whose prefetches are used at least ${pc(MIN_PRECISION)} of the time.`, '',
        table(['Threshold', 'Validate: issued', 'Validate: used', 'Test: issued', 'Test: used', 'Test: coverage'],
            a.curve.test.map((t, i) => {
                const v = a.curve.validation[i];
                return [t.threshold, v.issued, pc(v.precision), t.issued, pc(t.precision), pc(t.coverage)];
            })), '',
        chosen
            ? `Chosen threshold: **${a.threshold}**. On the test seeds it issues ${chosen.issued} prefetches, ${pc(chosen.precision)} are used, and ${pc(chosen.coverage)} of all page changes are covered.`
            : 'No threshold reached the target on the validation seeds.', '');

    const h = a.hover;
    out.push('## 4. Is hover a good trigger', '',
        `${h.n} hovers (validate and test seeds), each judged at its moment: ${pc(h.usedShare)} were followed by opening what they pointed at within 5 s. ${pc(h.hoveredFirst)} of page changes were hovered first.`, '',
        'By trigger:', '', table(['Trigger', 'Hovers', 'Opened'], h.byTrigger.map((g) => [g.key, g.n, pc(g.usedShare)])), '',
        'By how likely the model thought the page was before the hover:', '', table(['Before the hover', 'Hovers', 'Opened'], h.byBucket.map((g) => [g.key, g.n, pc(g.usedShare)])), '',
        'Warning time of the hovers that were followed by an opening (share with at least this much):', '',
        table(['Warning', 'Share'], h.lead.map((l) => [l.label, pc(l.share)])), '');

    const p = a.entity.projects;
    out.push('## 5. Which project or task', '',
        `Project opens: ${p.n}. Share named by each simple guess:`, '',
        table(['Guess', 'Share'], [
            ['Hovered within 5 s', pc(p.hovered)], ['Last project of this tab', pc(p.tabLast)], ['Last project of this user (any tab)', pc(p.userLast)],
            ['One of the user\'s two most opened', pc(p.userTop2)], ['Hovered, or the user\'s last', pc(p.hoveredOrUserLast)],
        ]), '', `Task opens: ${a.entity.tasks.n}, ${pc(a.entity.tasks.hovered)} hovered first.`, '');

    out.push('## 6. Time to the next page', '',
        table(['Page left', 'Changes', 'Median', 'Slowest 10% from', 'Within 30 s', 'Within 5 min'],
            a.gaps.map((g) => [g.route, g.n, secs(g.medianMs), secs(g.p90Ms), pc(g.within30s), pc(g.within5min)])), '');

    out.push('## 7. Does it hold', '',
        'Best predictor on the test seeds, by role:', '', table(['Role', 'Guesses', 'Top 1', 'Top 3'], accRows(a.byRole)), '',
        'By day type (test seeds):', '', table(['Day type', 'Guesses', 'Top 1', 'Top 3'], accRows(a.byDayType)), '');
    if (a.extraByDayType.length > 0) {
        out.push('By day type (extra single days):', '', table(['Day type', 'Guesses', 'Top 1', 'Top 3'], accRows(a.extraByDayType)), '');
    }
    if (a.heldOut) {
        const row = (name: string, x: Accuracy) => [name, x.n, `${pc(x.top1)} (${Math.round(x.top1 * x.n)} right)`, `${pc(x.top3)} (${Math.round(x.top3 * x.n)} right)`];
        out.push(`Held-out variant 3 (${a.heldOut.n} guesses inside visits with that variant):`, '',
            table(['Learned', 'Guesses', 'Top 1', 'Top 3'], [row('with variant 3', a.heldOut.normal), row('without variant 3', a.heldOut.withoutVariant)]), '',
            'Variant 3 mostly changes how often each transition happens, not which pages exist, so this is weak evidence about generalisation: top 1 barely moves and the small change shows in the lower ranks.', '');
    } else {
        out.push('Held-out variant 3: no test guesses fall inside visits with that variant.', '');
    }

    out.push('## Limits', '',
        '- The behavior comes from rules we wrote, and a predictor can learn them. Example to explain before reporting: profile, members, settings and invitations each lead to projects 63% of the time.',
        '- Load times and hover timing come from two real sessions on a local machine (`sim/calibration.ts`). Treat "arrives in time" at those speeds as optimistic.',
        '- Cache states are what the app records (`hit`, `stale`, `miss`), not the model\'s fresh and stale hits.',
        '- A few test seeds give a range, not a confidence interval.', '');
    return out.join('\n');
}
