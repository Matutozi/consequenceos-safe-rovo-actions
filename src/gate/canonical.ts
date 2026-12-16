import { createHash } from 'node:crypto';
import type { ActionCall, JsonObject, JsonValue } from './types';

// Canonical JSON: the same value always gives the same text, whatever order
// its object keys were written in. Keys are sorted at every depth; arrays
// keep their order, because order in a list can matter.
//
// Plain JSON.stringify quietly changes some values (undefined disappears,
// NaN becomes null, a Date becomes a string). Two different calls could then
// hash the same, so anything that isn't plain JSON is refused instead.

export class CanonicalJsonError extends Error {}

export function canonicalJson(value: unknown): string {
  return write(value, new Set(), '$');
}

function write(value: unknown, ancestors: Set<object>, path: string): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new CanonicalJsonError(`${path} is not a finite number`);
    return JSON.stringify(value);
  }
  if (typeof value !== 'object') {
    throw new CanonicalJsonError(`${path} has type ${typeof value}, which JSON cannot hold`);
  }
  if (ancestors.has(value)) throw new CanonicalJsonError(`${path} refers back to itself`);
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return `[${value.map((item, i) => write(item, ancestors, `${path}[${i}]`)).join(',')}]`;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new CanonicalJsonError(`${path} is not a plain object`);
    }
    const record = value as Record<string, unknown>;
    const fields = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${write(record[key], ancestors, `${path}.${key}`)}`);
    return `{${fields.join(',')}}`;
  } finally {
    ancestors.delete(value);
  }
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

// The hash names one exact call: the action and every argument. An approval
// is bound to it, so changing any argument needs a new approval.
export function argsHash(action: string, args: JsonObject): string {
  return sha256Hex(canonicalJson({ action, args }));
}

export function makeActionCall(actor: string, action: string, args: JsonObject, facts?: JsonObject): ActionCall {
  if (!actor) throw new CanonicalJsonError('actor is required');
  if (!action) throw new CanonicalJsonError('action is required');
  // Round-trip through canonical JSON so the call holds a plain copy that
  // later changes to the caller's object cannot reach.
  const copy = JSON.parse(canonicalJson(args)) as JsonValue;
  if (copy === null || typeof copy !== 'object' || Array.isArray(copy)) {
    throw new CanonicalJsonError('args must be an object');
  }
  const call: ActionCall = { actor, action, args: copy, argsHash: argsHash(action, copy) };
  if (facts !== undefined) call.facts = JSON.parse(canonicalJson(facts)) as JsonObject;
  return call;
}
