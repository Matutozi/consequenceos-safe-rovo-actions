import { describe, expect, it } from 'vitest';
import { makeActionCall } from '../src/gate/canonical';
import type { Catalog } from '../src/gate/catalog';
import { createLocalDecider } from '../src/gate/local-decider';
import type { Policy } from '../src/gate/policy';

const catalog: Catalog = {
  read: { level: 'read', score: () => 0 },
  move: {
    level: 'reversible',
    score: (args) => {
      if (!Array.isArray(args.keys)) throw new Error('keys must be a list');
      return args.keys.length * 10;
    },
  },
  broken: { level: 'reversible', score: () => Number.NaN },
  huge: { level: 'reversible', score: () => 150 },
  delete: { level: 'irreversible', score: () => 90 },
};

const policy: Policy = {
  rules: [
    { name: 'reads', action: '*', level: 'read', verdict: 'allow', reason: 'Reading changes nothing.' },
    { name: 'small', action: 'move', verdict: 'allow', reason: 'Small.', when: [{ field: 'score', op: 'lte', value: 50 }] },
    { name: 'big', action: 'move', verdict: 'ask', reason: 'Big.', when: [{ field: 'score', op: 'gt', value: 50 }] },
    { name: 'anything', action: '*', verdict: 'allow', reason: 'Fallback that must never rescue a broken call.' },
  ],
};

const decider = createLocalDecider({ catalog, policy });
const call = (action: string, args = {}) => makeActionCall('acc-1', action, args);

describe('LocalDecider', () => {
  it('allows a read and reports level, score, rule and hash', async () => {
    const c = call('read', { projectKey: 'SAFE' });
    expect(await decider.decide(c)).toEqual({
      verdict: 'allow',
      rule: 'reads',
      reasons: ['Reading changes nothing.'],
      argsHash: c.argsHash,
      level: 'read',
      score: 0,
      scoreParts: [],
      approvalId: null,
      newRequest: false,
    });
  });

  it('asks when the policy says ask', async () => {
    const d = await decider.decide(call('move', { keys: ['A', 'B', 'C', 'D', 'E', 'F'] }));
    expect(d).toMatchObject({ verdict: 'ask', rule: 'big', reasons: ['Big.'], score: 60 });
  });

  describe('fails closed', () => {
    it('denies an action that is not in the catalog', async () => {
      const d = await decider.decide(call('format-disk'));
      expect(d).toMatchObject({ verdict: 'deny', rule: null, level: null, score: null });
      expect(d.reasons[0]).toMatch(/not an action this app knows/);
    });

    it('denies names that exist on every object, like "constructor"', async () => {
      expect((await decider.decide(call('constructor'))).verdict).toBe('deny');
      expect((await decider.decide(call('toString'))).verdict).toBe('deny');
    });

    it('denies when the arguments were changed after hashing', async () => {
      const c = call('move', { keys: ['A'] });
      const tampered = { ...c, args: { keys: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] } };
      const d = await decider.decide(tampered);
      expect(d.verdict).toBe('deny');
      expect(d.reasons[0]).toMatch(/do not match their hash/);
    });

    it('denies when the score cannot be worked out, even though a later rule would allow', async () => {
      const d = await decider.decide(call('move', { keys: 'A,B' }));
      expect(d.verdict).toBe('deny');
      expect(d.reasons[0]).toMatch(/could not check/);
    });

    it('denies a score that is not a number between 0 and 100', async () => {
      expect((await decider.decide(call('broken'))).verdict).toBe('deny');
      expect((await decider.decide(call('huge'))).verdict).toBe('deny');
    });
  });

  it('refuses to start with an invalid policy', () => {
    expect(() => createLocalDecider({ catalog, policy: { rules: [] } })).toThrow();
  });
});
