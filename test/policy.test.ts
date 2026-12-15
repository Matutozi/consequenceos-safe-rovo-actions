import { describe, expect, it } from 'vitest';
import { evaluate, NO_RULE_REASON, type Policy, type PolicyInput, validatePolicy } from '../src/gate/policy';

// A policy shaped like the demo: reads go through, small bulk moves go
// through, big ones wait for a person, irreversible actions always wait.
const policy: Policy = validatePolicy({
  rules: [
    { name: 'reads', action: '*', level: 'read', verdict: 'allow', reason: 'Reading changes nothing.' },
    {
      name: 'small-bulk-move',
      action: 'bulk-transition',
      when: [{ field: 'args.issueKeys.length', op: 'lte', value: 5 }],
      verdict: 'allow',
      reason: 'Moves 5 issues or fewer.',
    },
    {
      name: 'big-bulk-move',
      action: 'bulk-transition',
      when: [{ field: 'args.issueKeys.length', op: 'gt', value: 5 }],
      verdict: 'ask',
      reason: 'Moves more than 5 issues.',
    },
    { name: 'irreversible', action: '*', level: 'irreversible', verdict: 'ask', reason: 'Cannot be undone.' },
    {
      name: 'high-score',
      action: '*',
      when: [{ field: 'score', op: 'gte', value: 80 }],
      verdict: 'deny',
      reason: 'Too risky.',
    },
  ],
});

function input(partial: Partial<PolicyInput>): PolicyInput {
  return { action: 'bulk-transition', level: 'reversible', score: 20, args: {}, ...partial };
}

const keys = (n: number) => Array.from({ length: n }, (_, i) => `SAFE-${i + 1}`);

describe('evaluate', () => {
  it('allows reads', () => {
    expect(evaluate(policy, input({ action: 'summarise-open-issues', level: 'read' }))).toEqual({
      verdict: 'allow',
      rule: 'reads',
      reason: 'Reading changes nothing.',
    });
  });

  it('allows a small bulk move and asks for a big one', () => {
    expect(evaluate(policy, input({ args: { issueKeys: keys(5) } })).verdict).toBe('allow');
    const big = evaluate(policy, input({ args: { issueKeys: keys(6) } }));
    expect(big).toMatchObject({ verdict: 'ask', rule: 'big-bulk-move', reason: 'Moves more than 5 issues.' });
  });

  it('uses the first matching rule, even when a later one also matches', () => {
    // A read with a high score: "reads" comes first, so it is allowed.
    expect(evaluate(policy, input({ level: 'read', score: 95 })).rule).toBe('reads');
    // A different action with a high score reaches "high-score".
    expect(evaluate(policy, input({ action: 'other', score: 95 })).rule).toBe('high-score');
  });

  it('matches levels', () => {
    expect(evaluate(policy, input({ action: 'delete-page', level: 'irreversible' })).rule).toBe('irreversible');
  });

  it('denies when no rule matches', () => {
    expect(evaluate(policy, input({ action: 'unknown', score: 10 }))).toEqual({
      verdict: 'deny',
      rule: null,
      reason: NO_RULE_REASON,
    });
  });

  it('never lets a missing argument satisfy an allow rule', () => {
    // No issueKeys: "small-bulk-move" (allow) can't judge it and is skipped;
    // "big-bulk-move" (ask) matches instead.
    expect(evaluate(policy, input({ args: {} })).rule).toBe('big-bulk-move');
    // A wrong type is treated the same way.
    expect(evaluate(policy, input({ args: { issueKeys: 'SAFE-1,SAFE-2' } })).rule).toBe('big-bulk-move');
  });

  it('reads nested arguments and supports eq, ne and in', () => {
    const p = validatePolicy({
      rules: [
        { name: 'done-in-safe', action: 'move', verdict: 'ask', reason: 'r',
          when: [{ field: 'args.target.status', op: 'eq', value: 'Done' }, { field: 'args.project', op: 'in', value: ['SAFE', 'PAY'] }] },
        { name: 'not-done', action: 'move', verdict: 'allow', reason: 'r',
          when: [{ field: 'args.target.status', op: 'ne', value: 'Done' }] },
      ],
    });
    expect(evaluate(p, input({ action: 'move', args: { project: 'PAY', target: { status: 'Done' } } })).rule).toBe('done-in-safe');
    expect(evaluate(p, input({ action: 'move', args: { project: 'PAY', target: { status: 'To Do' } } })).rule).toBe('not-done');
    expect(evaluate(p, input({ action: 'move', args: { project: 'OPS', target: { status: 'Done' } } })).verdict).toBe('deny');
  });
});

describe('validatePolicy', () => {
  const ok = { name: 'a', action: '*', verdict: 'allow' as const, reason: 'r' };

  it.each([
    ['no rules', { rules: [] }],
    ['duplicate names', { rules: [ok, ok] }],
    ['a missing reason', { rules: [{ ...ok, reason: '' }] }],
    ['an unknown verdict', { rules: [{ ...ok, verdict: 'maybe' }] }],
    ['an unknown operator', { rules: [{ ...ok, when: [{ field: 'score', op: 'like', value: 1 }] }] }],
    ['a field it cannot read', { rules: [{ ...ok, when: [{ field: 'user', op: 'eq', value: 'x' }] }] }],
    ['a comparison with a non-number', { rules: [{ ...ok, when: [{ field: 'score', op: 'gt', value: '5' }] }] }],
    ['an empty "in" list', { rules: [{ ...ok, when: [{ field: 'args.x', op: 'in', value: [] }] }] }],
  ])('rejects %s', (_name, bad) => {
    expect(() => validatePolicy(bad as unknown as Policy)).toThrow();
  });
});
