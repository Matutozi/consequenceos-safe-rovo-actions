import assert from 'node:assert/strict';
import test from 'node:test';
import { createKvsStore } from '../src/kvs-store.js';

// A stand-in for @forge/kvs with the behaviour the adapter relies on.
function fakeKvs() {
  const data = new Map();
  const secrets = new Map();
  const calls = [];
  const put = (map) => async (key, value, options) => {
    calls.push({ key, options });
    if (options?.keyPolicy === 'FAIL_IF_EXISTS' && map.has(key)) {
      const error = new Error('key exists');
      error.code = 'KEY_ALREADY_EXISTS';
      throw error;
    }
    map.set(key, value);
  };
  return {
    data, calls,
    get: async (key) => data.get(key),
    set: put(data),
    getSecret: async (key) => secrets.get(key),
    setSecret: put(secrets),
    query() {
      let prefix = '';
      let limit = 10;
      let cursor = 0;
      const builder = {
        where(_field, clause) { prefix = clause.condition === 'BEGINS_WITH' ? clause.values[0] : clause.value ?? clause; return builder; },
        limit(n) { limit = n; return builder; },
        cursor(c) { cursor = Number(c); return builder; },
        async getMany() {
          const keys = [...data.keys()].filter((k) => k.startsWith(prefix)).sort();
          const page = keys.slice(cursor, cursor + limit);
          const next = cursor + limit < keys.length ? String(cursor + limit) : undefined;
          return { results: page.map((key) => ({ key, value: data.get(key) })), nextCursor: next };
        },
      };
      return builder;
    },
  };
}

test('createIfAbsent reports a lost race as false, and storage failures as errors', async () => {
  const client = fakeKvs();
  const store = createKvsStore(client);
  assert.equal(await store.createIfAbsent('rcpt-used:1', { at: 1 }, 86400), true);
  assert.equal(await store.createIfAbsent('rcpt-used:1', { at: 2 }, 86400), false);
  assert.deepEqual(client.data.get('rcpt-used:1'), { at: 1 });
  assert.deepEqual(client.calls[0].options, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 1, unit: 'DAYS' } });

  const broken = createKvsStore({ ...client, set: async () => { throw new Error('storage unavailable'); }, get: async () => undefined });
  await assert.rejects(broken.createIfAbsent('k', 1), /storage unavailable/);
});

test('ttl is converted to whole days when it can be, seconds otherwise', async () => {
  const client = fakeKvs();
  const store = createKvsStore(client);
  await store.set('a', 1, 3600);
  await store.set('b', 1);
  assert.deepEqual(client.calls[0].options, { ttl: { value: 3600, unit: 'SECONDS' } });
  assert.equal(client.calls[1].options, undefined);
});

test('listByPrefix follows cursors and stops at the limit', async () => {
  const client = fakeKvs();
  const store = createKvsStore(client);
  for (let i = 0; i < 250; i += 1) client.data.set(`audit:${String(i).padStart(4, '0')}`, i);
  client.data.set('other:1', 'x');
  const all = await store.listByPrefix('audit:', 500);
  assert.equal(all.length, 250);
  assert.equal(all[0].key, 'audit:0000');
  assert.equal((await store.listByPrefix('audit:', 120)).length, 120);
});

test('the signing key secret is created once', async () => {
  const store = createKvsStore(fakeKvs());
  assert.equal(await store.createSecretIfAbsent('receipt-signing-key', 'one'), true);
  assert.equal(await store.createSecretIfAbsent('receipt-signing-key', 'two'), false);
  assert.equal(await store.getSecret('receipt-signing-key'), 'one');
});
