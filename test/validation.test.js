import assert from 'node:assert/strict';
import test from 'node:test';
import { actorFrom, requireIssueKey, requireText } from '../src/validation.js';

test('issue keys are normalized and validated', () => {
  assert.equal(requireIssueKey(' safe-12 '), 'SAFE-12');
  assert.throws(() => requireIssueKey('../SAFE-12'), /issueKey/);
  assert.throws(() => requireIssueKey('SAFE-0'), /issueKey/);
});

test('text fields reject empty and oversized values', () => {
  assert.equal(requireText(' hello ', 'comment', 20), 'hello');
  assert.throws(() => requireText(' ', 'comment', 20), /required/);
  assert.throws(() => requireText('too long', 'summary', 3), /at most 3/);
});

test('actor identity comes from deterministic Forge context', () => {
  assert.equal(actorFrom({}, { accountId: 'abc-123' }), 'abc-123');
  assert.equal(actorFrom({ context: { accountId: 'nested' } }, {}), 'nested');
  assert.throws(() => actorFrom({}, {}), /account ID is unavailable/);
});
