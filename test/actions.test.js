import assert from 'node:assert/strict';
import test from 'node:test';
import { blocking, createSite } from './harness.js';

test('a comment is bound to the authenticated account and goes through', async () => {
  const site = createSite();
  site.addIssue('SAFE-7');
  const result = await site.comment('safe-7', 'Investigating now.', 'atlassian-account-1');
  assert.equal(result.status, 'executed');
  assert.deepEqual(site.log.comments, [{ key: 'SAFE-7', text: 'Investigating now.' }]);
  const [entry] = await site.engine.auditLog();
  assert.equal(entry.requestedBy, 'atlassian-account-1');
  assert.ok(entry.receiptId.startsWith('rcpt_'));
});

test('context the agent supplies is ignored; Jira decides', async () => {
  const site = createSite();
  site.addIssue('SAFE-1', { priority: 'Highest', links: [blocking('SAFE-2')] });
  const result = await site.move('SAFE-1', 'done', 'sam', { context: { priority: 'Low', blocksOpenIssues: 0 } });
  assert.equal(result.status, 'approval_pending');
  assert.equal(result.toStatus, 'Done', 'the status name Jira uses, not what was typed');
  assert.ok(result.riskReasons.includes('Highest priority Bug'));
  assert.ok(result.riskReasons.includes('Blocks 1 open issue'));
  assert.equal(site.statusOf('SAFE-1'), 'In Progress');
});

test('a status the workflow does not offer is refused before policy', async () => {
  const site = createSite();
  site.addIssue('SAFE-1');
  await assert.rejects(site.move('SAFE-1', 'Shipped'), /cannot move to "Shipped"/);
  assert.equal(site.log.transitions.length, 0);
});

test('comments are length-checked before anything else', async () => {
  const site = createSite();
  site.addIssue('SAFE-7');
  await assert.rejects(site.comment('SAFE-7', 'x'.repeat(5001)), /at most 5000/);
});
