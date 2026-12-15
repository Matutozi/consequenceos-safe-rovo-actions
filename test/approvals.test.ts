import { beforeEach, describe, expect, it } from 'vitest';
import { ApprovalError, createApprovals, DECIDE_WITHIN_MS, USE_WITHIN_MS } from '../src/gate/approvals';
import { makeActionCall } from '../src/gate/canonical';
import { createMemoryStore } from '../src/gate/store';

const why = { rule: 'high-score-changes-need-approval', reasons: ['Its consequence score is above 50 out of 100.'], level: 'reversible' as const, score: 60 };
const moveSix = makeActionCall('requester', 'bulk-transition', { issueKeys: ['A', 'B', 'C', 'D', 'E', 'F'], toStatus: 'Done' });

let clock: number;
let store: ReturnType<typeof createMemoryStore>;
let approvals: ReturnType<typeof createApprovals>;

beforeEach(() => {
  clock = 1_000_000;
  store = createMemoryStore();
  let n = 0;
  approvals = createApprovals({ store, now: () => clock, newId: () => `apr_${++n}` });
});

describe('gate', () => {
  it('creates one pending request, and returns the same one on retry', async () => {
    const first = await approvals.gate(moveSix, why);
    expect(first).toMatchObject({ state: 'pending', created: true, approval: { id: 'apr_1', actor: 'requester', status: 'pending' } });
    const again = await approvals.gate(moveSix, why);
    expect(again).toMatchObject({ state: 'pending', created: false, approval: { id: 'apr_1' } });
  });

  it('lets an approved call run exactly once', async () => {
    await approvals.gate(moveSix, why);
    await approvals.decide('apr_1', 'approve', 'approver');

    expect(await approvals.gate(moveSix, why)).toMatchObject({ state: 'approved', approval: { id: 'apr_1', status: 'used' } });
    // The same call again needs a new approval.
    expect(await approvals.gate(moveSix, why)).toMatchObject({ state: 'pending', created: true, approval: { id: 'apr_2' } });
  });

  it('lets only one of two simultaneous retries use the approval', async () => {
    await approvals.gate(moveSix, why);
    await approvals.decide('apr_1', 'approve', 'approver');

    const results = await Promise.all([approvals.gate(moveSix, why), approvals.gate(moveSix, why)]);
    expect(results.filter((r) => r.state === 'approved')).toHaveLength(1);
    expect(results.filter((r) => r.state === 'pending')).toHaveLength(1);
  });

  it('does not let an approval for one call unlock a different call', async () => {
    await approvals.gate(moveSix, why);
    await approvals.decide('apr_1', 'approve', 'approver');
    const moveSeven = makeActionCall('requester', 'bulk-transition', {
      issueKeys: ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
      toStatus: 'Done',
    });
    expect(await approvals.gate(moveSeven, why)).toMatchObject({ state: 'pending', created: true });
  });

  it("does not let one person use another person's approval for the same call", async () => {
    await approvals.gate(moveSix, why);
    await approvals.decide('apr_1', 'approve', 'approver');
    const sameCallOtherPerson = makeActionCall('someone-else', moveSix.action, moveSix.args);
    expect(sameCallOtherPerson.argsHash).toBe(moveSix.argsHash);

    const theirs = await approvals.gate(sameCallOtherPerson, why);
    expect(theirs).toMatchObject({ state: 'pending', created: true, approval: { id: 'apr_2', actor: 'someone-else' } });
    // The first person's approval is still there for them, once.
    expect((await approvals.gate(moveSix, why)).state).toBe('approved');
  });

  it('blocks a rejected call, then lets it be asked for again after the decision window', async () => {
    await approvals.gate(moveSix, why);
    await approvals.decide('apr_1', 'reject', 'approver');
    expect(await approvals.gate(moveSix, why)).toMatchObject({ state: 'rejected', approval: { decidedBy: 'approver' } });

    clock += DECIDE_WITHIN_MS;
    expect(await approvals.gate(moveSix, why)).toMatchObject({ state: 'pending', created: true });
  });
});

describe('expiry', () => {
  it('expires a request nobody decided on in time', async () => {
    await approvals.gate(moveSix, why);
    clock += DECIDE_WITHIN_MS;
    expect((await approvals.get('apr_1'))?.status).toBe('expired');
    await expect(approvals.decide('apr_1', 'approve', 'approver')).rejects.toThrow(/already expired/);
    expect(await approvals.gate(moveSix, why)).toMatchObject({ state: 'pending', created: true });
  });

  it('expires an approval that is not used in time', async () => {
    await approvals.gate(moveSix, why);
    await approvals.decide('apr_1', 'approve', 'approver');
    clock += USE_WITHIN_MS - 1;
    expect((await approvals.get('apr_1'))?.status).toBe('approved');
    clock += 1;
    expect((await approvals.get('apr_1'))?.status).toBe('expired');
    expect(await approvals.gate(moveSix, why)).toMatchObject({ state: 'pending', created: true });
  });
});

describe('decide', () => {
  it('records who decided, and marks self-approval', async () => {
    await approvals.gate(moveSix, why);
    const decided = await approvals.decide('apr_1', 'approve', 'requester');
    expect(decided).toMatchObject({ status: 'approved', decidedBy: 'requester', selfApproved: true, useBy: clock + USE_WITHIN_MS });
  });

  it('accepts only one decision', async () => {
    await approvals.gate(moveSix, why);
    await approvals.decide('apr_1', 'approve', 'first');
    await expect(approvals.decide('apr_1', 'reject', 'second')).rejects.toThrow(/already approved/);
  });

  it('accepts only one of two simultaneous decisions', async () => {
    await approvals.gate(moveSix, why);
    const results = await Promise.allSettled([
      approvals.decide('apr_1', 'approve', 'first'),
      approvals.decide('apr_1', 'reject', 'second'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('rejects unknown requests and bad input', async () => {
    await expect(approvals.decide('apr_404', 'approve', 'a')).rejects.toBeInstanceOf(ApprovalError);
    await approvals.gate(moveSix, why);
    await expect(approvals.decide('apr_1', 'maybe' as 'approve', 'a')).rejects.toThrow(/approve or reject/);
    await expect(approvals.decide('apr_1', 'approve', '')).rejects.toThrow(/approver is required/);
  });
});

describe('storage errors', () => {
  it('throw instead of being treated as "no approval"', async () => {
    await approvals.gate(moveSix, why);
    await approvals.decide('apr_1', 'approve', 'approver');
    store.failWhen((op, key) => op === 'createIfAbsent' && key.startsWith('apr-used:'));
    await expect(approvals.gate(moveSix, why)).rejects.toThrow(/storage unavailable/);
    // The approval was not used up by the failed attempt.
    store.failWhen(null);
    expect(await approvals.gate(moveSix, why)).toMatchObject({ state: 'approved' });
  });
});
