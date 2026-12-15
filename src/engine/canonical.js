import { createHash } from 'node:crypto';

// canonicalJSON writes a value with object keys sorted at every level, so
// the same arguments always produce the same text and the same hash.
export function canonicalJSON(value) {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
  }
  return value;
}

// paramsHash identifies one exact call: the tool and every argument.
export function paramsHash(tool, args) {
  return createHash('sha256').update(`${tool}\n${canonicalJSON(args)}`).digest('hex');
}
