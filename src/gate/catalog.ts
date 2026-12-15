import { canonicalJson } from './canonical';
import type { JsonObject, Level } from './types';

// What the gate knows about each action: how much damage it can do (level)
// and a consequence score from 0 to 100 worked out from its arguments.
// An action that isn't in the catalog is denied.

export interface ActionSpec {
  level: Level;
  // Throw if the arguments can't be scored; the decider then denies.
  score(args: JsonObject): number;
  // The call in plain words, for the approval page and the audit log.
  describe?(args: JsonObject): string;
}

export type Catalog = Readonly<Record<string, ActionSpec>>;

// Own keys only, so names like "constructor" or "__proto__" can't reach
// something that isn't really in the catalog.
export function findAction(catalog: Catalog, name: string): ActionSpec | undefined {
  return Object.hasOwn(catalog, name) ? catalog[name] : undefined;
}

// The call in plain words, for people reading the approval page and the
// audit log. Falls back to the raw arguments if the action can't say.
export function describeCall(catalog: Catalog, action: string, args: JsonObject): string {
  try {
    const text = findAction(catalog, action)?.describe?.(args);
    if (typeof text === 'string') return text;
  } catch {
    // fall through
  }
  try {
    return `${action} ${canonicalJson(args)}`;
  } catch {
    return action;
  }
}
