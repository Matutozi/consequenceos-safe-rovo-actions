import { describe, expect, it } from 'vitest';
import { ACTIONS, ASK_ABOVE_SCORE, CATALOG, POLICY } from '../src/app-config';
import { makeActionCall } from '../src/gate/canonical';
import type { JsonObject } from '../src/gate/types';
import { plainFacts } from './facts';
import { createLocalDecider } from '../src/gate/local-decider';

// The app's real policy, checked end to end through the decider.
const decider = createLocalDecider({ catalog: CATALOG, policy: POLICY });
// Moves and deletes get plain facts for their issues, as the handler would.
const decide = (action: string, args: JsonObject = {}) =>
  decider.decide(
    makeActionCall('acc-1', action, args, Array.isArray(args.issueKeys) ? plainFacts(args.issueKeys as string[]) : undefined),
  );
const keys = (n: number) => Array.from({ length: n }, (_, i) => `SAFE-${i + 1}`);

describe('app policy', () => {
  it('allows summarising open issues', async () => {
    expect(await decide(ACTIONS.SUMMARISE_OPEN_ISSUES, { projectKey: 'SAFE' })).toMatchObject({
      verdict: 'allow',
      rule: 'reads-are-allowed',
    });
  });

  it(`allows a move scoring up to ${ASK_ABOVE_SCORE} (5 issues) and asks above that`, async () => {
    const atLimit = await decide(ACTIONS.BULK_TRANSITION, { issueKeys: keys(5), toStatus: 'Done' });
    expect(atLimit).toMatchObject({ verdict: 'allow', rule: 'low-score-changes-are-allowed', score: 50 });
    const over = await decide(ACTIONS.BULK_TRANSITION, { issueKeys: keys(6), toStatus: 'Done' });
    expect(over).toMatchObject({ verdict: 'ask', rule: 'high-score-changes-need-approval', score: 60 });
  });

  it('caps the score at 100', async () => {
    expect((await decide(ACTIONS.BULK_TRANSITION, { issueKeys: keys(25), toStatus: 'Done' })).score).toBe(100);
  });

  it('always asks before deleting, even one issue', async () => {
    const one = await decide(ACTIONS.DELETE_ISSUES, { issueKeys: keys(1) });
    expect(one).toMatchObject({ verdict: 'ask', rule: 'irreversible-needs-approval', level: 'irreversible', score: 60 });
    expect(CATALOG[ACTIONS.DELETE_ISSUES]?.describe?.({ issueKeys: keys(2) })).toBe('Delete 2 issues for good: SAFE-1, SAFE-2');
  });

  it('denies a delete without a list of issues', async () => {
    expect((await decide(ACTIONS.DELETE_ISSUES, { issueKeys: 'SAFE-1' })).verdict).toBe('deny');
  });

  it('denies a bulk move without a list of issues', async () => {
    expect((await decide(ACTIONS.BULK_TRANSITION, { toStatus: 'Done' })).verdict).toBe('deny');
  });

  it('denies actions the app does not know', async () => {
    expect((await decide('delete-everything')).verdict).toBe('deny');
  });
});
