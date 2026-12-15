import { kvs, WhereConditions } from '@forge/kvs';
import type { KeyValueStore } from '../gate/store';
import type { JsonValue } from '../gate/types';

// The gate's store on Forge key-value storage. Forge keeps it separately for
// every installation, so one Jira site never sees another's approvals.

type Ttl = { value: number; unit: 'SECONDS' };
type SetOptions = { keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS'; ttl?: Ttl };

// The @forge/kvs calls we use, so tests can pass a fake client.
export interface KvsClient {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options?: SetOptions): Promise<unknown>;
  query(): {
    where(property: 'key', condition: ReturnType<typeof WhereConditions.beginsWith>): KvsQuery;
  };
}
interface KvsQuery {
  limit(n: number): KvsQuery;
  cursor(c: string): KvsQuery;
  getMany<T>(): Promise<{ results: Array<{ key: string; value: T }>; nextCursor?: string }>;
}

const PAGE = 100;

export function createKvsStore(client: KvsClient = kvs as unknown as KvsClient): KeyValueStore {
  return {
    async get(key) {
      return (await client.get(key)) as JsonValue | undefined;
    },

    async set(key, value, ttlSeconds) {
      await client.set(key, value, ttlSeconds ? { ttl: { value: Math.ceil(ttlSeconds), unit: 'SECONDS' } } : undefined);
    },

    // FAIL_IF_EXISTS is Forge's atomic insert. The error it throws when the
    // key exists isn't documented, so on any error we read the key back
    // (single-key reads are strictly consistent): if it exists, another call
    // won and we return false; if not, the write really failed and the error
    // propagates, which makes the gate deny.
    async createIfAbsent(key, value) {
      try {
        await client.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS' });
        return true;
      } catch (error) {
        if ((await client.get(key)) !== undefined) return false;
        throw error;
      }
    },

    async list(prefix, limit) {
      const out: Array<{ key: string; value: JsonValue }> = [];
      let cursor: string | undefined;
      do {
        let query = client.query().where('key', WhereConditions.beginsWith(prefix)).limit(Math.min(PAGE, limit - out.length));
        if (cursor) query = query.cursor(cursor);
        const page = await query.getMany<JsonValue>();
        out.push(...page.results.map((r) => ({ key: r.key, value: r.value })));
        cursor = page.nextCursor;
      } while (cursor && out.length < limit);
      return out;
    },
  };
}
