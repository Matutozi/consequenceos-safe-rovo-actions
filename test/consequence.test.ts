import { describe, expect, it } from 'vitest';
import { contextParts, factsForKeys, issueFactsFrom, total } from '../src/actions/consequence';
import { ACTIONS, CATALOG, POLICY } from '../src/app-config';
import { createApprovals } from '../src/gate/approvals';
import { makeActionCall } from '../src/gate/canonical';
import { createLocalDecider } from '../src/gate/local-decider';
import { createMemoryStore } from '../src/gate/store';
import { plainFacts } from './facts';

const keys = (n: number) => Array.from({ length: n }, (_, i) => `SAFE-${i + 1}`);

describe('issueFactsFrom', () => {
  it('reads priority, links, subtasks and watchers from a Jira issue', () => {
    const facts = issueFactsFrom(
      {
        key: 'SAFE-1',
        fields: { priority: { name: 'Highest' }, issuelinks: [{}, {}], subtasks: [{}], watches: { watchCount: 4 } },
      },
      new Set(['SAFE-1']),
    );
    expect(facts).toEqual({ key: 'SAFE-1', priority: 'Highest', links: 2, subtasks: 1, watchers: 4, inActiveSprint: true });
  });

  it('treats missing or odd fields as nothing, and unknown sprints as null', () => {
    expect(issueFactsFrom({ key: 'SAFE-2', fields: { priority: null, issuelinks: 'x', watches: { watchCount: 'many' } } }, null)).toEqual({
      key: 'SAFE-2',
      priority: null,
      links: 0,
      subtasks: 0,
      watchers: 0,
      inActiveSprint: null,
    });
    expect(issueFactsFrom({}, null)).toBeNull();
  });
});

describe('contextParts', () => {
  it('adds labelled points for what the issues touch', () => {
    const facts = factsForKeys(
      plainFacts(keys(3), {
        'SAFE-1': { priority: 'Highest', links: 3, subtasks: 2, inActiveSprint: true, watchers: 5 },
        'SAFE-2': { priority: 'High', links: 1 },
      }),
      keys(3),
    );
    expect(contextParts(facts)).toEqual([
      { label: '1 issue with Highest priority', points: 10 },
      { label: '1 issue with High priority', points: 5 },
      { label: '4 linked issues', points: 8 },
      { label: '1 issue with subtasks', points: 5 },
      { label: '1 issue in an active sprint', points: 5 },
      { label: '1 issue watched by 3+ people', points: 3 },
    ]);
  });

  it('says when sprint data was unavailable, and adds nothing for plain issues', () => {
    const facts = factsForKeys(plainFacts(['SAFE-1'], { 'SAFE-1': { inActiveSprint: null } }), ['SAFE-1']);
    expect(contextParts(facts)).toEqual([{ label: 'Sprint data unavailable', points: 0 }]);
  });

  it('caps the total at 100', () => {
    expect(total([{ label: 'a', points: 80 }, { label: 'b', points: 40 }])).toBe(100);
  });
});

describe('factsForKeys', () => {
  it('refuses to score without facts for every issue', () => {
    expect(() => factsForKeys(undefined, ['SAFE-1'])).toThrow();
    expect(() => factsForKeys(plainFacts(['SAFE-1']), ['SAFE-1', 'SAFE-2'])).toThrow(/SAFE-2/);
  });
});

describe('the score decides', () => {
  const decider = createLocalDecider({ catalog: CATALOG, policy: POLICY });
  const move = (facts = plainFacts(keys(4))) =>
    decider.decide(makeActionCall('acc-1', ACTIONS.BULK_TRANSITION, { issueKeys: keys(4), toStatus: 'Done' }, facts));

  it('allows moving 4 plain issues (score 40)', async () => {
    expect(await move()).toMatchObject({ verdict: 'allow', score: 40, scoreParts: [{ label: '4 issues moved (10 each)', points: 40 }] });
  });

  it('holds the same 4 issues when they touch more (score 56)', async () => {
    const busy = plainFacts(keys(4), { 'SAFE-1': { priority: 'Highest', links: 3 } });
    expect(await move(busy)).toMatchObject({ verdict: 'ask', rule: 'high-score-changes-need-approval', score: 56 });
  });

  it('denies a move or delete with no facts', async () => {
    const d = await decider.decide(makeActionCall('acc-1', ACTIONS.DELETE_ISSUES, { issueKeys: ['SAFE-1'] }));
    expect(d.verdict).toBe('deny');
  });
});

describe('an approval and a rising score', () => {
  const args = { issueKeys: keys(6), toStatus: 'Done' };
  const setup = () => {
    const approvals = createApprovals({ store: createMemoryStore() });
    const decider = createLocalDecider({ catalog: CATALOG, policy: POLICY, approvals });
    return { approvals, decider };
  };

  it('holds the call again if its score rose after approval', async () => {
    const { approvals, decider } = setup();
    const held = await decider.decide(makeActionCall('acc-1', ACTIONS.BULK_TRANSITION, args, plainFacts(keys(6))));
    expect(held.score).toBe(60);
    await approvals.decide(held.approvalId!, 'approve', 'admin');

    const riskier = plainFacts(keys(6), { 'SAFE-1': { priority: 'Highest' } });
    const again = await decider.decide(makeActionCall('acc-1', ACTIONS.BULK_TRANSITION, args, riskier));
    expect(again).toMatchObject({ verdict: 'ask', score: 70, newRequest: true });
    expect(again.approvalId).not.toBe(held.approvalId);
    expect(again.reasons).toContain('Its consequence score rose from 60 to 70 after it was approved.');
  });

  it('uses the approval if the score stayed the same or fell', async () => {
    const { approvals, decider } = setup();
    const before = plainFacts(keys(6), { 'SAFE-1': { links: 2 } });
    const held = await decider.decide(makeActionCall('acc-1', ACTIONS.BULK_TRANSITION, args, before));
    await approvals.decide(held.approvalId!, 'approve', 'admin');
    const fewerLinks = await decider.decide(makeActionCall('acc-1', ACTIONS.BULK_TRANSITION, args, plainFacts(keys(6))));
    expect(fewerLinks).toMatchObject({ verdict: 'allow', approvalId: held.approvalId });
  });

  it('keeps the breakdown with the request for the approval page', async () => {
    const { approvals, decider } = setup();
    const held = await decider.decide(makeActionCall('acc-1', ACTIONS.BULK_TRANSITION, args, plainFacts(keys(6))));
    expect((await approvals.get(held.approvalId!))?.scoreParts).toEqual([{ label: '6 issues moved (10 each)', points: 60 }]);
  });
});
