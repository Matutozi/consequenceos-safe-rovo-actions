// The storage the engine needs. In Forge it is the app's key-value store,
// which is separate for every installation (see src/kvs-store.js).
//
//   get(key)                              -> value or undefined
//   set(key, value, ttlSeconds?)          -> overwrite
//   createIfAbsent(key, value, ttlSeconds?) -> true if this call created it,
//                                             false if it already existed (atomic)
//   listByPrefix(prefix, limit?)          -> [{ key, value }] in key order
//   getSecret(key) / createSecretIfAbsent(key, value)
//
// createIfAbsent is what makes receipts single-use and decisions final:
// of two concurrent calls, exactly one gets true.

export function createMemoryStore() {
  const data = new Map();
  const secrets = new Map();
  return {
    data,
    async get(key) {
      return structuredClone(data.get(key));
    },
    async set(key, value) {
      data.set(key, structuredClone(value));
    },
    async createIfAbsent(key, value) {
      if (data.has(key)) return false;
      data.set(key, structuredClone(value));
      return true;
    },
    async listByPrefix(prefix, limit = 100) {
      return [...data.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit)
        .map((key) => ({ key, value: structuredClone(data.get(key)) }));
    },
    async getSecret(key) {
      return secrets.get(key);
    },
    async createSecretIfAbsent(key, value) {
      if (secrets.has(key)) return false;
      secrets.set(key, value);
      return true;
    },
  };
}
