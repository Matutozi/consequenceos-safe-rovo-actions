import { describe, expect, it, vi } from 'vitest';

// The real @forge/kvs needs the Forge runtime; these tests pass a fake client.
vi.mock('@forge/kvs', () => ({
  kvs: {},
  WhereConditions: { beginsWith: (value: string) => ({ condition: 'BEGINS_WITH', values: [value] }) },
}));
const { createKvsStore } = await import('../src/forge/kvs-store');

// A fake of the @forge/kvs calls we use. FAIL_IF_EXISTS throws if the key
// exists, like the real service (the exact error isn't documented). Queries
// return pages of 2 to exercise the cursor.
function fakeKvs() {
  const data = new Map<string, unknown>();
  const options: unknown[] = [];
  let breakWrites = false;
  const client = {
    data,
    options,
    breakWrites: () => {
      breakWrites = true;
    },
    async get(key: string) {
      return data.get(key);
    },
    async set(key: string, value: unknown, opts?: { keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS' }) {
      options.push(opts);
      if (breakWrites) throw new Error('500 from storage');
      if (opts?.keyPolicy === 'FAIL_IF_EXISTS' && data.has(key)) throw new Error('409 key exists');
      data.set(key, value);
    },
    query() {
      let prefix = '';
      let limit = 2;
      let start = 0;
      const q = {
        where(_p: 'key', c: { values: Array<string | number> }) {
          prefix = String(c.values[0] ?? '');
          return q;
        },
        limit(n: number) {
          limit = Math.min(n, 2);
          return q;
        },
        cursor(c: string) {
          start = Number(c);
          return q;
        },
        async getMany<T>() {
          const keys = [...data.keys()].filter((k) => k.startsWith(prefix)).sort();
          const page = keys.slice(start, start + limit);
          const next = start + limit < keys.length ? String(start + limit) : undefined;
          return { results: page.map((key) => ({ key, value: data.get(key) as T })), nextCursor: next };
        },
      };
      return q;
    },
  };
  return client;
}

describe('createKvsStore', () => {
  it('reads and writes, with an optional TTL', async () => {
    const client = fakeKvs();
    const store = createKvsStore(client);
    await store.set('a', { x: 1 });
    await store.set('b', 'y', 60);
    expect(await store.get('a')).toEqual({ x: 1 });
    expect(await store.get('missing')).toBeUndefined();
    expect(client.options).toEqual([undefined, { ttl: { value: 60, unit: 'SECONDS' } }]);
  });

  it('createIfAbsent: true the first time, false once the key exists', async () => {
    const store = createKvsStore(fakeKvs());
    expect(await store.createIfAbsent('apr-used:1', { at: 1 })).toBe(true);
    expect(await store.createIfAbsent('apr-used:1', { at: 2 })).toBe(false);
    expect(await store.get('apr-used:1')).toEqual({ at: 1 });
  });

  it('createIfAbsent: a real storage failure throws, so the gate denies', async () => {
    const client = fakeKvs();
    client.breakWrites();
    const store = createKvsStore(client);
    await expect(store.createIfAbsent('apr-used:1', { at: 1 })).rejects.toThrow(/500/);
  });

  it('list follows cursors and stops at the limit', async () => {
    const client = fakeKvs();
    const store = createKvsStore(client);
    for (const k of ['apr-open:1', 'apr-open:2', 'apr-open:3', 'apr-open:4', 'apr-open:5', 'other:1']) await store.set(k, k);
    expect((await store.list('apr-open:', 100)).map((e) => e.key)).toEqual([
      'apr-open:1', 'apr-open:2', 'apr-open:3', 'apr-open:4', 'apr-open:5',
    ]);
    expect(await store.list('apr-open:', 3)).toHaveLength(3);
  });
});
