import { beforeEach, describe, expect, it } from 'vitest';
import { ACTIONS, CATALOG, POLICY } from '../src/app-config';
import { createApprovals } from '../src/gate/approvals';
import { makeActionCall } from '../src/gate/canonical';
import { plainFacts } from './facts';
import { createLocalDecider } from '../src/gate/local-decider';
import { createMemoryStore } from '../src/gate/store';

// The app's real policy, with approvals, through the decider.
const keys = (n: number) => Array.from({ length: n }, (_, i) => `SAFE-${i + 1}`);
const bigMove = makeActionCall('requester', ACTIONS.BULK_TRANSITION, { issueKeys: keys(6), toStatus: 'Done' }, plainFacts(keys(6)));

let store: ReturnType<typeof createMemoryStore>;
let approvals: ReturnType<typeof createApprovals>;
let decider: ReturnType<typeof createLocalDecider>;

beforeEach(() => {
  store = createMemoryStore();
  approvals = createApprovals({ store });
  decider = createLocalDecider({ catalog: CATALOG, policy: POLICY, approvals });
});

describe('LocalDecider with approvals', () => {
  it('holds a risky call, then allows it once after approval', async () => {
    const held = await decider.decide(bigMove);
    expect(held).toMatchObject({ verdict: 'ask', rule: 'high-score-changes-need-approval', newRequest: true });
    expect(held.approvalId).toMatch(/^apr_/);

    // Asking again while it waits points at the same request, not a new one.
    const stillHeld = await decider.decide(bigMove);
    expect(stillHeld).toMatchObject({ verdict: 'ask', approvalId: held.approvalId, newRequest: false });

    await approvals.decide(held.approvalId!, 'approve', 'approver');

    const allowed = await decider.decide(bigMove);
    expect(allowed).toMatchObject({ verdict: 'allow', approvalId: held.approvalId, newRequest: false });
    // Single use: asking again starts a new request.
    const again = await decider.decide(bigMove);
    expect(again.verdict).toBe('ask');
    expect(again.approvalId).not.toBe(held.approvalId);
  });

  it('of two identical retries after approval, only one is allowed', async () => {
    const held = await decider.decide(bigMove);
    await approvals.decide(held.approvalId!, 'approve', 'approver');
    const verdicts = (await Promise.all([decider.decide(bigMove), decider.decide(bigMove)])).map((d) => d.verdict);
    expect(verdicts.sort()).toEqual(['allow', 'ask']);
  });

  it('denies a call a person rejected', async () => {
    const held = await decider.decide(bigMove);
    await approvals.decide(held.approvalId!, 'reject', 'approver');
    const d = await decider.decide(bigMove);
    expect(d.verdict).toBe('deny');
    expect(d.reasons).toContain('A person rejected this exact action.');
  });

  it('never touches storage for an allowed call', async () => {
    store.failWhen(() => true);
    const read = makeActionCall('requester', ACTIONS.SUMMARISE_OPEN_ISSUES, { projectKey: 'SAFE' });
    expect((await decider.decide(read)).verdict).toBe('allow');
  });

  describe('fails closed on storage errors', () => {
    it('denies when storage fails while saving a new request', async () => {
      store.failWhen((op, key) => op === 'set' && key.startsWith('apr:'));
      const d = await decider.decide(bigMove);
      expect(d).toMatchObject({ verdict: 'deny', approvalId: null });
      expect(d.reasons[0]).toMatch(/could not check/);
    });

    it.each([
      ['reading the latest request', (op: string, key: string) => op === 'get' && key.startsWith('apr-latest:')],
      ['reading the decision', (op: string, key: string) => op === 'get' && key.startsWith('apr-decision:')],
      ['marking the approval used', (op: string, key: string) => op === 'createIfAbsent' && key.startsWith('apr-used:')],
    ])('denies an approved call when storage fails while %s', async (_name, failing) => {
      const held = await decider.decide(bigMove);
      await approvals.decide(held.approvalId!, 'approve', 'approver');
      store.failWhen(failing);
      const d = await decider.decide(bigMove);
      expect(d.verdict).toBe('deny');
      expect(d.reasons[0]).toMatch(/could not check/);
    });
  });
});
