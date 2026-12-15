import { describe, expect, it } from 'vitest';
import { ACTIONS, BULK_THRESHOLD, CATALOG, POLICY } from '../src/app-config';
import { makeActionCall } from '../src/gate/canonical';
import { createLocalDecider } from '../src/gate/local-decider';

// The app's real policy, checked end to end through the decider.
const decider = createLocalDecider({ catalog: CATALOG, policy: POLICY });
const decide = (action: string, args = {}) => decider.decide(makeActionCall('acc-1', action, args));
const keys = (n: number) => Array.from({ length: n }, (_, i) => `SAFE-${i + 1}`);

describe('app policy', () => {
  it('allows summarising open issues', async () => {
    expect(await decide(ACTIONS.SUMMARISE_OPEN_ISSUES, { projectKey: 'SAFE' })).toMatchObject({
      verdict: 'allow',
      rule: 'reads-are-allowed',
    });
  });

  it(`allows moving up to ${BULK_THRESHOLD} issues and asks above that`, async () => {
    const atLimit = await decide(ACTIONS.BULK_TRANSITION, { issueKeys: keys(BULK_THRESHOLD), toStatus: 'Done' });
    expect(atLimit.verdict).toBe('allow');
    const over = await decide(ACTIONS.BULK_TRANSITION, { issueKeys: keys(BULK_THRESHOLD + 1), toStatus: 'Done' });
    expect(over).toMatchObject({ verdict: 'ask', rule: 'big-bulk-moves-need-approval' });
  });

  it('denies a bulk move without a list of issues', async () => {
    expect((await decide(ACTIONS.BULK_TRANSITION, { toStatus: 'Done' })).verdict).toBe('deny');
  });

  it('denies actions the app does not know', async () => {
    expect((await decide('delete-everything')).verdict).toBe('deny');
  });
});
