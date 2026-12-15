import assert from 'node:assert/strict';
import test from 'node:test';
import { paramsHash } from '../src/engine/canonical.js';
import { createReceipts, RECEIPT_TTL_MS } from '../src/engine/receipts.js';
import { createMemoryStore } from '../src/engine/store.js';

const NOW = 1_800_000_000_000;
const call = { tool: 'jira.issue.transition', hash: paramsHash('jira.issue.transition', { issueKey: 'SAFE-1', toStatus: 'Done' }) };

async function issued(store = createMemoryStore()) {
  const receipts = createReceipts(store);
  const { token, claims } = await receipts.issue({ ...call, decision: 'approved', rule: 'r', approvalId: 'apr_1' }, NOW);
  return { receipts, token, claims, store };
}

test('argument order does not change the hash, any value does', () => {
  assert.equal(paramsHash('t', { a: 1, b: { c: 2, d: 3 } }), paramsHash('t', { b: { d: 3, c: 2 }, a: 1 }));
  assert.notEqual(paramsHash('t', { a: 1 }), paramsHash('t', { a: 2 }));
  assert.notEqual(paramsHash('t', { a: 1 }), paramsHash('u', { a: 1 }));
});

test('a receipt passes once, for exactly its call', async () => {
  const { receipts, token, claims } = await issued();
  assert.equal((await receipts.verifyAndUse(token, call, NOW + 1000)).id, claims.id);
  await assert.rejects(receipts.verifyAndUse(token, call, NOW + 2000), (e) => e.reason === 'replayed');
});

test('a receipt for other arguments or another tool is refused', async () => {
  const { receipts, token } = await issued();
  await assert.rejects(receipts.verifyAndUse(token, { ...call, hash: paramsHash('x', {}) }, NOW), (e) => e.reason === 'wrong_arguments');
  await assert.rejects(receipts.verifyAndUse(token, { ...call, tool: 'jira.comment.add' }, NOW), (e) => e.reason === 'wrong_tool');
});

test('an expired, altered or missing receipt is refused', async () => {
  const { receipts, token } = await issued();
  await assert.rejects(receipts.verifyAndUse(token, call, NOW + RECEIPT_TTL_MS), (e) => e.reason === 'expired');
  const [payload, mac] = token.split('.');
  const forged = JSON.parse(Buffer.from(payload, 'base64url').toString());
  forged.hash = paramsHash('x', {});
  const altered = `${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${mac}`;
  await assert.rejects(receipts.verifyAndUse(altered, call, NOW), (e) => e.reason === 'bad_signature');
  await assert.rejects(receipts.verifyAndUse(undefined, call, NOW), (e) => e.reason === 'malformed');
  await assert.rejects(receipts.verifyAndUse(`${token}.x`, call, NOW), (e) => e.reason === 'malformed');
});

test('each installation signs with its own key', async () => {
  const siteA = await issued();
  const siteB = createReceipts(createMemoryStore());
  await assert.rejects(siteB.verifyAndUse(siteA.token, call, NOW), (e) => e.reason === 'bad_signature');
});
