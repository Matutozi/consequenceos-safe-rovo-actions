import type { JsonValue } from './types';

// The storage the gate needs. In Forge it is the app's key-value storage,
// kept separately for each installation (src/forge/kvs-store.ts); in tests
// it is the memory store below.

export interface KeyValueStore {
  get(key: string): Promise<JsonValue | undefined>;
  // ttlSeconds: let storage delete the key after this long (for indexes).
  set(key: string, value: JsonValue, ttlSeconds?: number): Promise<void>;
  // Atomic insert: true if this call created the key, false if it already
  // existed. Of two calls racing for the same key, exactly one gets true.
  createIfAbsent(key: string, value: JsonValue): Promise<boolean>;
  // Keys starting with prefix, at most limit of them. May lag a moment
  // behind writes, so use it for display, never for decisions.
  list(prefix: string, limit: number): Promise<Array<{ key: string; value: JsonValue }>>;
}

type Op = 'get' | 'set' | 'createIfAbsent' | 'list';

// An in-memory store for tests. `failWhen` makes chosen calls throw, to test
// that the gate fails closed when storage breaks. TTLs are ignored.
export function createMemoryStore() {
  const data = new Map<string, JsonValue>();
  let failWhen: ((op: Op, key: string) => boolean) | null = null;

  function check(op: Op, key: string) {
    if (failWhen?.(op, key)) throw new Error(`storage unavailable (${op} ${key})`);
  }

  return {
    data,
    failWhen(fn: ((op: Op, key: string) => boolean) | null) {
      failWhen = fn;
    },
    async get(key: string): Promise<JsonValue | undefined> {
      check('get', key);
      const value = data.get(key);
      return value === undefined ? undefined : structuredClone(value);
    },
    async set(key: string, value: JsonValue): Promise<void> {
      check('set', key);
      data.set(key, structuredClone(value));
    },
    async createIfAbsent(key: string, value: JsonValue): Promise<boolean> {
      check('createIfAbsent', key);
      if (data.has(key)) return false;
      data.set(key, structuredClone(value));
      return true;
    },
    async list(prefix: string, limit: number) {
      check('list', prefix);
      return [...data.keys()]
        .filter((k) => k.startsWith(prefix))
        .sort()
        .slice(0, limit)
        .map((key) => ({ key, value: structuredClone(data.get(key)) as JsonValue }));
    },
  } satisfies KeyValueStore & Record<string, unknown>;
}
