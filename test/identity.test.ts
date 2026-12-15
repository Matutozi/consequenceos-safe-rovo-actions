import { describe, expect, it } from 'vitest';
import { IdentityError, resolveActor } from '../src/gate/identity';

const rovo = (accountId?: unknown) => ({ cloudId: 'c', accountId });
const forge = (accountId?: unknown) => ({ principal: { accountId }, installContext: 'x' });

describe('resolveActor', () => {
  it('returns the account ID when Forge and Rovo agree', () => {
    expect(resolveActor(rovo('acc-1'), forge('acc-1'))).toBe('acc-1');
  });

  it('refuses when they disagree', () => {
    expect(() => resolveActor(rovo('acc-2'), forge('acc-1'))).toThrow(/disagree/);
  });

  it.each([
    ['Forge gives no principal', rovo('acc-1'), {}],
    ['Forge gives an empty ID', rovo('acc-1'), forge('  ')],
    ['Forge gives a non-string ID', rovo('acc-1'), forge(42)],
    ['there is no Forge context at all', rovo('acc-1'), undefined],
  ])('refuses when %s', (_name, rovoContext, invocation) => {
    expect(() => resolveActor(rovoContext, invocation)).toThrow(/Forge did not say/);
  });

  it.each([
    ['Rovo gives no context', undefined],
    ['Rovo gives no ID', rovo()],
    ['Rovo gives an empty ID', rovo('')],
  ])('refuses when %s', (_name, rovoContext) => {
    expect(() => resolveActor(rovoContext, forge('acc-1'))).toThrow(IdentityError);
  });
});
