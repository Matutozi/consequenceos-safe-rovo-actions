import assert from 'node:assert/strict';
import test from 'node:test';
import { createSite } from './harness.js';

async function heldSite() {
  const site = createSite({ admins: ['priya', 'sam'] });
  site.addIssue('SAFE-2', { priority: 'Highest' });
  site.addIssue('OTHER-1', { priority: 'Highest' });
  const held = await site.move('SAFE-2', 'Done');
  await site.move('OTHER-1', 'Done');
  return { site, held };
}

test('the panel shows why a request needs a second person, scoped to the issue', async () => {
  const { site, held } = await heldSite();
  const views = await site.panel.list({ issueKey: 'SAFE-2' }, 'priya');
  assert.equal(views.length, 1);
  assert.equal(views[0].id, held.approvalID);
  assert.equal(views[0].canDecide, true);
  assert.deepEqual(views[0].reasons, ['Moves to Done (a done status)', 'Highest priority Bug']);
  assert.equal((await site.panel.list({}, 'priya')).length, 2);
});

test('the requester sees their request but cannot approve it, even as an admin', async () => {
  const { site, held } = await heldSite();
  const [view] = await site.panel.list({ issueKey: 'SAFE-2' }, 'sam');
  assert.equal(view.isRequester, true);
  assert.equal(view.canDecide, false);
  await assert.rejects(site.panel.decide({ approvalId: held.approvalID, decision: 'approve' }, 'sam'), /someone else must approve/);
  await assert.rejects(site.engine.decide(held.approvalID, 'approve', 'sam'), (e) => e.reason === 'self_approval');
});

test('people without project admin permission cannot decide', async () => {
  const { site, held } = await heldSite();
  await assert.rejects(site.panel.decide({ approvalId: held.approvalID, decision: 'approve' }, 'viewer'), /project administrators/);
  assert.equal((await site.engine.getApproval(held.approvalID)).status, 'pending');
});

test('a failed permission check hides the buttons instead of granting them', async () => {
  const site = createSite();
  site.addIssue('SAFE-2', { priority: 'Highest' });
  await site.move('SAFE-2', 'Done');
  const { createApprovalService } = await import('../src/approvals.js');
  const failing = createApprovalService({ engine: site.engine, canApprove: async () => { throw new Error('Jira is down'); } });
  const [view] = await failing.list({}, 'priya');
  assert.equal(view.canDecide, false);
});

test('approve, run once, and the audit log tells the story', async () => {
  const { site, held } = await heldSite();
  const decided = await site.panel.decide({ approvalId: held.approvalID, decision: 'approve', approver: 'spoofed' }, 'priya');
  assert.equal(decided.decidedBy, 'priya', 'the approver comes from Forge context');
  assert.equal(decided.canRun, true);
  const result = await site.panel.run({ approvalId: held.approvalID }, 'priya');
  assert.equal(result.status, 'executed');
  assert.equal(site.statusOf('SAFE-2'), 'Done');

  const history = await site.panel.audit({ issueKey: 'SAFE-2' }, 'anyone');
  assert.deepEqual(history.map((e) => e.outcome), ['executed', 'approved', 'held']);
  assert.equal(history[0].by, 'priya');
  assert.equal(history[0].requestedBy, 'sam');
});

test('pending or rejected requests cannot run', async () => {
  const { site, held } = await heldSite();
  await assert.rejects(site.panel.run({ approvalId: held.approvalID }, 'priya'), /is pending, so it cannot run/);
  await site.panel.decide({ approvalId: held.approvalID, decision: 'reject' }, 'priya');
  await assert.rejects(site.panel.run({ approvalId: held.approvalID }, 'sam'), /is rejected/);
  assert.equal(site.log.transitions.length, 0);
  const again = await site.move('SAFE-2', 'Done');
  assert.equal(again.status, 'blocked');
  assert.match(again.message, /declined/);
});

test('the site-wide audit log is for Jira administrators', async () => {
  const { site } = await heldSite();
  assert.ok((await site.panel.audit({}, 'priya')).length > 0);
  await assert.rejects(site.panel.audit({}, 'sam'), /Jira administrators/);
});

test('malformed input is refused before the engine is asked', async () => {
  const { site } = await heldSite();
  await assert.rejects(site.panel.decide({ approvalId: '../x', decision: 'approve' }, 'priya'), /apr_/);
  await assert.rejects(site.panel.decide({ approvalId: 'apr_1', decision: 'maybe' }, 'priya'), /approve or reject/);
  await assert.rejects(site.panel.list({}, ''), /Sign in/);
});
