import { canonicalJson } from './canonical';
import type { JsonObject, Level, ScorePart } from './types';

// What the gate knows about each action: how much damage it can do (level)
// and a consequence score from 0 to 100 worked out from its arguments and
// the facts the app found about what it touches. An action that isn't in
// the catalog is denied.

export interface ScoreResult {
  total: number;
  parts: ScorePart[];
}

export interface ActionSpec {
  level: Level;
  // Throw if the call can't be scored (for example facts are missing); the
  // decider then denies. A plain number means a score with no breakdown.
  score(args: JsonObject, facts?: JsonObject): number | ScoreResult;
  // The call in plain words, for the approval page and the audit log.
  describe?(args: JsonObject): string;
}

export type Catalog = Readonly<Record<string, ActionSpec>>;

// Own keys only, so names like "constructor" or "__proto__" can't reach
// something that isn't really in the catalog.
export function findAction(catalog: Catalog, name: string): ActionSpec | undefined {
  return Object.hasOwn(catalog, name) ? catalog[name] : undefined;
}

export function scoreCall(spec: ActionSpec, args: JsonObject, facts?: JsonObject): ScoreResult {
  const result = spec.score(args, facts);
  return typeof result === 'number' ? { total: result, parts: [] } : result;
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
