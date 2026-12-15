import { describe, expect, it } from 'vitest';
import { argsHash, CanonicalJsonError, canonicalJson, makeActionCall } from '../src/gate/canonical';

describe('canonicalJson', () => {
  it('sorts keys at every depth, so key order never changes the text', () => {
    const a = { b: 1, a: { d: [1, 2], c: 'x' } };
    const b = { a: { c: 'x', d: [1, 2] }, b: 1 };
    expect(canonicalJson(a)).toBe('{"a":{"c":"x","d":[1,2]},"b":1}');
    expect(canonicalJson(b)).toBe(canonicalJson(a));
  });

  it('keeps array order, because order in a list can matter', () => {
    expect(canonicalJson([2, 1])).not.toBe(canonicalJson([1, 2]));
  });

  it('writes strings and unicode keys the same way every time', () => {
    expect(canonicalJson({ 'é': 'ü "q"', z: '\n' })).toBe('{"z":"\\n","é":"ü \\"q\\""}');
  });

  it.each([
    ['undefined', { a: undefined }],
    ['NaN', { a: Number.NaN }],
    ['Infinity', { a: Number.POSITIVE_INFINITY }],
    ['a function', { a: () => 1 }],
    ['a bigint', { a: 1n }],
    ['a Date', { a: new Date(0) }],
    ['a Map', { a: new Map() }],
    ['undefined in an array', [1, undefined]],
  ])('refuses %s instead of quietly changing it', (_name, value) => {
    expect(() => canonicalJson(value)).toThrow(CanonicalJsonError);
  });

  it('refuses a value that refers back to itself', () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(() => canonicalJson(loop)).toThrow(/refers back to itself/);
  });

  it('allows the same object twice when it is not a loop', () => {
    const shared = { x: 1 };
    expect(canonicalJson({ a: shared, b: shared })).toBe('{"a":{"x":1},"b":{"x":1}}');
  });
});

describe('argsHash', () => {
  it('matches a SHA-256 computed outside this code', () => {
    // printf '%s' '{"action":"demo","args":{"a":1,"b":[true,null,"x"]}}' | sha256sum
    expect(argsHash('demo', { b: [true, null, 'x'], a: 1 })).toBe(
      'ceacbb70ea59240332cfce13ca76e0c753f25429bdbc9360fab4b89bd62f9d1f',
    );
  });

  it('does not change with key order', () => {
    expect(argsHash('move', { issueKeys: ['SAFE-1'], toStatus: 'Done' })).toBe(
      argsHash('move', { toStatus: 'Done', issueKeys: ['SAFE-1'] }),
    );
  });

  it('changes when any argument or the action name changes', () => {
    const base = argsHash('move', { issueKeys: ['SAFE-1'], toStatus: 'Done' });
    expect(argsHash('move', { issueKeys: ['SAFE-2'], toStatus: 'Done' })).not.toBe(base);
    expect(argsHash('move', { issueKeys: ['SAFE-1'], toStatus: 'To Do' })).not.toBe(base);
    expect(argsHash('delete', { issueKeys: ['SAFE-1'], toStatus: 'Done' })).not.toBe(base);
  });
});

describe('makeActionCall', () => {
  it('builds a call whose hash matches its arguments', () => {
    const call = makeActionCall('acc-1', 'move', { toStatus: 'Done', issueKeys: ['SAFE-1'] });
    expect(call.argsHash).toBe(argsHash('move', { issueKeys: ['SAFE-1'], toStatus: 'Done' }));
  });

  it('keeps its own copy, so later changes to the caller’s object cannot alter it', () => {
    const args = { issueKeys: ['SAFE-1'] };
    const call = makeActionCall('acc-1', 'move', args);
    args.issueKeys.push('SAFE-2');
    expect(call.args).toEqual({ issueKeys: ['SAFE-1'] });
    expect(call.argsHash).toBe(argsHash('move', { issueKeys: ['SAFE-1'] }));
  });

  it('requires an actor and an action name', () => {
    expect(() => makeActionCall('', 'move', {})).toThrow(CanonicalJsonError);
    expect(() => makeActionCall('acc-1', '', {})).toThrow(CanonicalJsonError);
  });
});
