import type { JsonObject, JsonValue, Level, Verdict } from './types';

// The policy: an ordered list of rules. The first rule that matches decides.
// If no rule matches, the action is denied (fail closed).
//
// A rule matches when its action and level match and every condition holds.
// A condition can read the score ("score") or an argument ("args.issueKeys",
// "args.issueKeys.length").
//
// A value that is missing or of the wrong type never lets an allow rule
// match, but does let an ask or deny rule match. So a call the policy can't
// judge falls through to a stricter rule instead of slipping through.

export type Op = 'eq' | 'ne' | 'in' | 'gt' | 'gte' | 'lt' | 'lte';

export interface Condition {
  field: string; // "score", "args.<name>", "args.<name>.length"
  op: Op;
  value: JsonValue;
}

export interface Rule {
  name: string;
  action: string; // an action name, or "*" for any action
  level?: Level;
  when?: Condition[];
  verdict: Verdict;
  reason: string; // shown to people, for example "Moves more than 5 issues"
}

export interface Policy {
  rules: Rule[];
}

export interface PolicyInput {
  action: string;
  level: Level;
  score: number;
  args: JsonObject;
}

export interface PolicyResult {
  verdict: Verdict;
  rule: string | null;
  reason: string;
}

export const NO_RULE_REASON = 'No policy rule covers this action, so it is denied.';

const NUMERIC_OPS = new Set<Op>(['gt', 'gte', 'lt', 'lte']);
const OPS = new Set<Op>(['eq', 'ne', 'in', 'gt', 'gte', 'lt', 'lte']);

export function evaluate(policy: Policy, input: PolicyInput): PolicyResult {
  for (const rule of policy.rules) {
    if (matches(rule, input)) return { verdict: rule.verdict, rule: rule.name, reason: rule.reason };
  }
  return { verdict: 'deny', rule: null, reason: NO_RULE_REASON };
}

function matches(rule: Rule, input: PolicyInput): boolean {
  if (rule.action !== '*' && rule.action !== input.action) return false;
  if (rule.level && rule.level !== input.level) return false;
  return (rule.when ?? []).every((condition) => {
    const held = holds(condition, input);
    // null = couldn't judge: only stricter rules may match on it.
    return held === null ? rule.verdict !== 'allow' : held;
  });
}

// true, false, or null when the value is missing or the wrong type.
function holds(condition: Condition, input: PolicyInput): boolean | null {
  const found = lookup(input, condition.field);
  if (found === undefined || found === null) return null;
  const want = condition.value;
  switch (condition.op) {
    case 'eq':
      return found === want;
    case 'ne':
      return found !== want;
    case 'in':
      return Array.isArray(want) && want.includes(found as JsonValue);
    default: {
      if (typeof found !== 'number' || typeof want !== 'number') return null;
      if (condition.op === 'gt') return found > want;
      if (condition.op === 'gte') return found >= want;
      if (condition.op === 'lt') return found < want;
      return found <= want;
    }
  }
}

function lookup(input: PolicyInput, field: string): unknown {
  const [head, ...rest] = field.split('.');
  if (head === 'score') return rest.length === 0 ? input.score : undefined;
  if (head !== 'args') return undefined;
  let value: unknown = input.args;
  for (const part of rest) {
    if (Array.isArray(value) && part === 'length') value = value.length;
    else if (value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, part)) {
      value = (value as Record<string, unknown>)[part];
    } else return undefined;
  }
  return value;
}

// Catch policy mistakes when the policy is loaded, not when an agent acts.
export function validatePolicy(policy: Policy): Policy {
  if (!Array.isArray(policy?.rules) || policy.rules.length === 0) {
    throw new Error('A policy needs at least one rule.');
  }
  const names = new Set<string>();
  for (const rule of policy.rules) {
    if (!rule.name || names.has(rule.name)) throw new Error(`Rule names must be unique and not empty: "${rule.name}".`);
    names.add(rule.name);
    if (!rule.action) throw new Error(`Rule "${rule.name}" needs an action (or "*").`);
    if (!['allow', 'ask', 'deny'].includes(rule.verdict)) {
      throw new Error(`Rule "${rule.name}" has an unknown verdict "${rule.verdict}".`);
    }
    if (!rule.reason) throw new Error(`Rule "${rule.name}" needs a reason people can read.`);
    for (const c of rule.when ?? []) {
      if (!OPS.has(c.op)) throw new Error(`Rule "${rule.name}" has an unknown operator "${c.op}".`);
      if (!(c.field === 'score' || c.field.startsWith('args.'))) {
        throw new Error(`Rule "${rule.name}" reads "${c.field}"; use "score" or "args.<name>".`);
      }
      if (NUMERIC_OPS.has(c.op) && typeof c.value !== 'number') {
        throw new Error(`Rule "${rule.name}": "${c.op}" needs a number.`);
      }
      if (c.op === 'in' && (!Array.isArray(c.value) || c.value.length === 0)) {
        throw new Error(`Rule "${rule.name}": "in" needs a non-empty list.`);
      }
    }
  }
  return policy;
}
