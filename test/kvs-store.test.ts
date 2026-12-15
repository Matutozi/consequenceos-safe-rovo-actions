import { describe, expect, it, vi } from 'vitest';

// The real @forge/kvs needs the Forge runtime; these tests pass a fake client.
vi.mock('@forge/kvs', () => ({ kvs: {} }));
const { createKvsStore } = await import('../src/forge/kvs-store');

// A fake of the two @forge/kvs calls, where FAIL_IF_EXISTS throws if the key
// exists, like the real service (the exact error isn't documented).
function fakeKvs() {
  const data = new Map<string, unknown>();
  let breakWrites = false;
  return {
    data,
    breakWrites: () => {
      breakWrites = true;
    },
    async get(key: string) {
      return data.get(key);
    },
    async set(key: string, value: unknown, options?: { keyPolicy: 'OVERRIDE' | 'FAIL_IF_EXISTS' }) {
      if (breakWrites) throw new Error('500 from storage');
      if (options?.keyPolicy === 'FAIL_IF_EXISTS' && data.has(key)) throw new Error('409 key exists');
      data.set(key, value);
    },
  };
}

describe('createKvsStore', () => {
  it('reads and writes', async () => {
    const client = fakeKvs();
    const store = createKvsStore(client);
    await store.set('a', { x: 1 });
    expect(await store.get('a')).toEqual({ x: 1 });
    expect(await store.get('missing')).toBeUndefined();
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
});
