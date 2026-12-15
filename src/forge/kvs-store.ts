import { kvs } from '@forge/kvs';
import type { KeyValueStore } from '../gate/store';
import type { JsonValue } from '../gate/types';

// The gate's store on Forge key-value storage. Forge keeps it separately for
// every installation, so one Jira site never sees another's approvals.

// The two @forge/kvs calls we use, so tests can pass a fake client.
export interface KvsClient {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options?: { keyPolicy: 'OVERRIDE' | 'FAIL_IF_EXISTS' }): Promise<unknown>;
}

export function createKvsStore(client: KvsClient = kvs): KeyValueStore {
  return {
    async get(key) {
      return (await client.get(key)) as JsonValue | undefined;
    },

    async set(key, value) {
      await client.set(key, value);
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
  };
}
