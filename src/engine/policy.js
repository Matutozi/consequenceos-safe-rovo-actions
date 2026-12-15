// Policy evaluation, with the same rule semantics as ConsequenceOS:
// rules run top to bottom and the first match wins. A rule matches when its
// tool matches and every condition in `when` holds.
//
// Missing values fail safe. For allow rules a condition on a missing or
// unreadable value does not hold, so the call falls through to stricter
// rules. For ask and deny rules it does hold, so the call is stopped.
// A call that no rule matches is held for a person.

export const ACTIONS = Object.freeze({ ALLOW: 'allow', ASK: 'ask', DENY: 'deny' });
const OPS = new Set(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in']);

function lookup(args, path) {
  let value = args;
  for (const part of path.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) return { found: false };
    value = value[part];
  }
  return { found: value !== undefined && value !== null, value };
}

function same(a, b, fold) {
  if (fold && typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase();
  return a === b;
}

// holds returns true, false, or null when the value can't be judged.
function judge(condition, args) {
  const { found, value } = lookup(args, condition.arg);
  if (!found) return null;
  const { op, value: want, fold } = condition;
  switch (op) {
    case 'eq': return same(value, want, fold);
    case 'ne': return !same(value, want, fold);
    case 'in': return want.some((w) => same(value, w, fold));
    case 'not_in': return !want.some((w) => same(value, w, fold));
    default: {
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      if (op === 'gt') return value > want;
      if (op === 'gte') return value >= want;
      if (op === 'lt') return value < want;
      return value <= want;
    }
  }
}

function matches(rule, tool, args) {
  if (rule.tool !== tool) return false;
  const strict = rule.action === ACTIONS.ALLOW;
  return (rule.when ?? []).every((condition) => {
    const verdict = judge(condition, args);
    return verdict === null ? !strict : verdict;
  });
}

export function evaluate(policy, tool, args) {
  for (const rule of policy.rules) {
    if (matches(rule, tool, args)) return { action: rule.action, rule: rule.name };
  }
  return { action: ACTIONS.ASK, rule: 'no-rule-matched' };
}

// validatePolicy rejects mistakes that would make a rule silently never or
// always match.
export function validatePolicy(policy) {
  const names = new Set();
  if (!Array.isArray(policy?.rules) || policy.rules.length === 0) throw new Error('policy needs at least one rule');
  for (const rule of policy.rules) {
    if (!rule.name || names.has(rule.name)) throw new Error(`rule names must be unique and non-empty: ${rule.name}`);
    names.add(rule.name);
    if (!rule.tool) throw new Error(`rule ${rule.name}: tool is required`);
    if (!Object.values(ACTIONS).includes(rule.action)) throw new Error(`rule ${rule.name}: unknown action ${rule.action}`);
    for (const c of rule.when ?? []) {
      if (!c.arg || !OPS.has(c.op)) throw new Error(`rule ${rule.name}: bad condition ${JSON.stringify(c)}`);
      if ((c.op === 'in' || c.op === 'not_in') && (!Array.isArray(c.value) || c.value.length === 0)) {
        throw new Error(`rule ${rule.name}: ${c.op} needs a non-empty list`);
      }
      if (['gt', 'gte', 'lt', 'lte'].includes(c.op) && typeof c.value !== 'number') {
        throw new Error(`rule ${rule.name}: ${c.op} needs a number`);
      }
    }
  }
  return policy;
}
