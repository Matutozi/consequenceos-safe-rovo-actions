import kvsModule, { WhereConditions } from '@forge/kvs';

// The engine's store on Forge key-value storage, which Forge keeps separate
// for every installation: one site never sees another's approvals,
// receipts, audit log or signing key.

const kvs = kvsModule.default ?? kvsModule; // CommonJS default under plain Node
const PAGE = 100;

function ttl(seconds) {
  if (!seconds) return undefined;
  return seconds % 86400 === 0 ? { value: seconds / 86400, unit: 'DAYS' } : { value: Math.ceil(seconds), unit: 'SECONDS' };
}

function options(seconds, extra = {}) {
  const t = ttl(seconds);
  return t ? { ...extra, ttl: t } : (Object.keys(extra).length ? extra : undefined);
}

export function createKvsStore(client = kvs) {
  return {
    get: (key) => client.get(key),

    set: (key, value, seconds) => client.set(key, value, options(seconds)),

    async createIfAbsent(key, value, seconds) {
      try {
        await client.set(key, value, options(seconds, { keyPolicy: 'FAIL_IF_EXISTS' }));
        return true;
      } catch (error) {
        // Tell "someone else created it" apart from a storage failure.
        if ((await client.get(key)) !== undefined) return false;
        throw error;
      }
    },

    async listByPrefix(prefix, limit = PAGE) {
      const out = [];
      let cursor;
      do {
        let query = client.query().where('key', WhereConditions.beginsWith(prefix)).limit(Math.min(PAGE, limit - out.length));
        if (cursor) query = query.cursor(cursor);
        const page = await query.getMany();
        out.push(...page.results.map((r) => ({ key: r.key, value: r.value })));
        cursor = page.nextCursor;
      } while (cursor && out.length < limit);
      return out;
    },

    getSecret: (key) => client.getSecret(key),

    async createSecretIfAbsent(key, value) {
      try {
        await client.setSecret(key, value, { keyPolicy: 'FAIL_IF_EXISTS' });
        return true;
      } catch (error) {
        if ((await client.getSecret(key)) !== undefined) return false;
        throw error;
      }
    },
  };
}
