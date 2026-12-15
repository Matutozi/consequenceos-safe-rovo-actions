// Who is the agent acting for? Two places say:
//
// - Forge's own invocation context (`principal.accountId`), attached by the
//   platform to every function call, outside anything the agent controls;
// - Rovo's action context (`payload.context.accountId`).
//
// Both must be present and agree, or the call is refused. The agent's
// inputs are never used for identity.

export class IdentityError extends Error {}

export function resolveActor(rovoContext: unknown, invocation: unknown): string {
  const fromForge = accountIdOf(field(invocation, 'principal'));
  const fromRovo = accountIdOf(rovoContext);
  if (!fromForge) throw new IdentityError('Forge did not say who is asking.');
  if (!fromRovo) throw new IdentityError('Rovo did not say who is asking.');
  if (fromForge !== fromRovo) throw new IdentityError('Forge and Rovo disagree about who is asking.');
  return fromForge;
}

function field(value: unknown, name: string): unknown {
  return value && typeof value === 'object' ? (value as Record<string, unknown>)[name] : undefined;
}

function accountIdOf(value: unknown): string | null {
  const id = field(value, 'accountId');
  return typeof id === 'string' && id.trim() !== '' ? id : null;
}
