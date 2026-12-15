import assert from 'node:assert/strict';
import test from 'node:test';
import { APPROVAL_TIMEOUT_MS, APPROVAL_VALIDITY_MS, createApprovals } from '../src/engine/approvals.js';
import { createMemoryStore } from '../src/engine/store.js';

const NOW = 1_800_000_000_000;
const request = (hash = 'h1') => ({
  tool: 'jira.issue.transition', args: { issueKey: 'SAFE-1', toStatus: 'Done', requestedBy: 'sam' },
  hash, rule: 'closing-high-priority-work-needs-approval', reasons: ['Highest priority Bug'], requestedBy: 'sam', issueKey: 'SAFE-1',
});

test('asking again while pending reuses the same request', async () => {
  const approvals = createApprovals(createMemoryStore());
  const first = await approvals.gate(request(), NOW);
  const again = await approvals.gate(request(), NOW + 1000);
  assert.equal(first.state, 'pending');
  assert.equal(first.created, true);
  assert.equal(again.approval.id, first.approval.id);
  assert.equal(again.created, undefined);
});

test('an approval is used by exactly one call', async () => {
  const approvals = createApprovals(createMemoryStore());
  const { approval } = await approvals.gate(request(), NOW);
  await approvals.decide(approval.id, 'approve', 'priya', NOW + 1);
  const [a, b] = await Promise.all([approvals.gate(request(), NOW + 2), approvals.gate(request(), NOW + 2)]);
  assert.deepEqual([a.state, b.state].sort(), ['approved', 'pending']);
  assert.equal((await approvals.get(approval.id, NOW + 3)).status, 'used');
});

test('the requester cannot approve, and a decision is final', async () => {
  const approvals = createApprovals(createMemoryStore());
  const { approval } = await approvals.gate(request(), NOW);
  await assert.rejects(approvals.decide(approval.id, 'approve', 'sam', NOW), (e) => e.reason === 'self_approval');
  const decisions = await Promise.allSettled([
    approvals.decide(approval.id, 'approve', 'priya', NOW + 1),
    approvals.decide(approval.id, 'reject', 'alex', NOW + 1),
  ]);
  assert.equal(decisions.filter((d) => d.status === 'fulfilled').length, 1);
  assert.equal(decisions.find((d) => d.status === 'rejected').reason.reason, 'not_pending');
});

test('a request with no recorded requester cannot be approved', async () => {
  const approvals = createApprovals(createMemoryStore());
  const { approval } = await approvals.gate({ ...request(), requestedBy: undefined }, NOW);
  await assert.rejects(approvals.decide(approval.id, 'approve', 'priya', NOW), (e) => e.reason === 'self_approval');
});

test('rejected requests stay rejected; expired ones and stale approvals start over', async () => {
  const approvals = createApprovals(createMemoryStore());
  const rejected = await approvals.gate(request('h-rej'), NOW);
  await approvals.decide(rejected.approval.id, 'reject', 'priya', NOW + 1);
  assert.equal((await approvals.gate(request('h-rej'), NOW + 2)).state, 'rejected');

  const late = await approvals.gate(request('h-late'), NOW);
  await assert.rejects(approvals.decide(late.approval.id, 'approve', 'priya', NOW + APPROVAL_TIMEOUT_MS), (e) => e.reason === 'not_pending');
  const fresh = await approvals.gate(request('h-late'), NOW + APPROVAL_TIMEOUT_MS);
  assert.notEqual(fresh.approval.id, late.approval.id);

  const stale = await approvals.gate(request('h-stale'), NOW);
  await approvals.decide(stale.approval.id, 'approve', 'priya', NOW + 1);
  const after = await approvals.gate(request('h-stale'), NOW + 1 + APPROVAL_VALIDITY_MS);
  assert.equal(after.state, 'pending');
  assert.notEqual(after.approval.id, stale.approval.id);
});

test('only pending, unexpired requests are listed, oldest first', async () => {
  const approvals = createApprovals(createMemoryStore());
  const a = await approvals.gate(request('ha'), NOW);
  const b = await approvals.gate(request('hb'), NOW + 10);
  const c = await approvals.gate(request('hc'), NOW + 20);
  await approvals.decide(b.approval.id, 'reject', 'priya', NOW + 30);
  assert.deepEqual((await approvals.listPending(NOW + 40)).map((x) => x.id), [a.approval.id, c.approval.id]);
  assert.deepEqual(await approvals.listPending(NOW + APPROVAL_TIMEOUT_MS + 20), []);
});
