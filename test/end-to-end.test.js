// The demo journey end to end: Rovo asks, the policy decides from Jira,
// a second person approves in the panel, the receipt-gated executor runs it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { APPROVAL_VALIDITY_MS } from '../src/engine/approvals.js';
import { blocking, createSite } from './harness.js';

test('routine work flows; risky work waits; approved work runs once; drift is refused', async () => {
  const site = createSite();
  site.addIssue('PAY-101');
  site.addIssue('PAY-142', { priority: 'Highest', links: [blocking('PAY-150')], fixVersions: [{ released: false, releaseDate: '2026-11-28' }] });
  site.addIssue('PAY-160', { priority: 'Low', links: [blocking('PAY-161')] });

  // Routine work flows.
  assert.equal((await site.comment('PAY-101', 'Reproduced on staging')).status, 'executed');
  assert.equal((await site.move('PAY-101', 'Done')).status, 'executed');
  assert.equal(site.statusOf('PAY-101'), 'Done');

  // Risky work waits, with reasons from Jira.
  const held = await site.move('PAY-142', 'Done');
  assert.equal(held.status, 'approval_pending');
  assert.deepEqual(held.riskReasons, [
    'Moves to Done (a done status)', 'Highest priority Bug', 'Blocks 1 open issue', 'Fix version is due in 3 days',
  ]);
  assert.equal(site.statusOf('PAY-142'), 'In Progress');
  assert.equal((await site.move('PAY-142', 'Done')).approvalID, held.approvalID, 'asking again reuses the request');

  // A second person approves; it runs once.
  await site.panel.decide({ approvalId: held.approvalID, decision: 'approve' }, 'priya');
  assert.equal((await site.panel.run({ approvalId: held.approvalID }, 'priya')).status, 'executed');
  assert.equal(site.statusOf('PAY-142'), 'Done');
  await assert.rejects(site.panel.run({ approvalId: held.approvalID }, 'priya'), /is used, so it cannot run/);
  assert.equal(site.log.transitions.filter((t) => t.key === 'PAY-142').length, 1);

  // Approved, then the issue changes: refused at execution.
  const second = await site.move('PAY-160', 'Done');
  await site.panel.decide({ approvalId: second.approvalID, decision: 'approve' }, 'priya');
  site.issues.get('PAY-160').fields.priority = { name: 'Highest' };
  const refused = await site.panel.run({ approvalId: second.approvalID }, 'priya');
  assert.equal(refused.status, 'blocked');
  assert.match(refused.message, /changed after this action was authorized.*priority/);
  assert.equal(site.statusOf('PAY-160'), 'In Progress');

  const outcomes = (await site.panel.audit({ issueKey: 'PAY-160' }, 'priya')).map((e) => e.outcome);
  assert.deepEqual(outcomes, ['refused', 'approved', 'held']);
});

test('an approval that is not used in time needs a fresh one', async () => {
  const site = createSite();
  site.addIssue('PAY-142', { priority: 'Highest' });
  const held = await site.move('PAY-142', 'Done');
  await site.panel.decide({ approvalId: held.approvalID, decision: 'approve' }, 'priya');
  site.time.now += APPROVAL_VALIDITY_MS;
  const later = await site.move('PAY-142', 'Done');
  assert.equal(later.status, 'approval_pending');
  assert.notEqual(later.approvalID, held.approvalID);
  assert.equal(site.statusOf('PAY-142'), 'In Progress');
});

test('two sites never see or affect each other', async () => {
  const siteA = createSite();
  const siteB = createSite();
  siteA.addIssue('SAFE-2', { priority: 'Highest' });
  siteB.addIssue('SAFE-2', { priority: 'Highest' });
  const heldA = await siteA.move('SAFE-2', 'Done');
  assert.deepEqual(await siteB.panel.list({}, 'priya'), []);
  await assert.rejects(siteB.panel.decide({ approvalId: heldA.approvalID, decision: 'approve' }, 'priya'), /No approval/);
  await siteA.panel.decide({ approvalId: heldA.approvalID, decision: 'approve' }, 'priya');
  await siteA.panel.run({ approvalId: heldA.approvalID }, 'priya');
  assert.equal(siteA.statusOf('SAFE-2'), 'Done');
  assert.equal(siteB.statusOf('SAFE-2'), 'In Progress');
});

test('the executor cannot be reached without a receipt', async () => {
  const site = createSite();
  site.addIssue('SAFE-1');
  await assert.rejects(site.engine.run(undefined, 'jira.comment.add', { issueKey: 'SAFE-1', comment: 'x', requestedBy: 'a' }), /receipt is required/);
  await assert.rejects(site.engine.run('forged.token', 'jira.comment.add', { issueKey: 'SAFE-1', comment: 'x', requestedBy: 'a' }), /signature/);
  assert.equal(site.log.comments.length, 0);
});
