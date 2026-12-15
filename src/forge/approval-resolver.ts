import Resolver from '@forge/resolver';
import { PageError } from '../approval-page/service';
import { approvalPage } from './wiring';

// The backend of the approval page. Who is looking comes from Forge's
// resolver context (context.accountId), never from what the browser sends.

type Reply<T> = { ok: true; data: T } | { ok: false; error: string };

async function wrap<T>(fn: () => Promise<T>): Promise<Reply<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    if (error instanceof PageError) return { ok: false, error: error.message };
    console.error('Approval page error:', error instanceof Error ? error.name : 'unknown');
    return { ok: false, error: 'Something went wrong, so nothing was decided. Try again.' };
  }
}

const resolver = new Resolver();

resolver.define('load', ({ context }) => wrap(() => approvalPage.load(context.accountId)));

resolver.define('decide', ({ payload, context }) => wrap(() => approvalPage.decide(context.accountId, payload)));

export const handler = resolver.getDefinitions();
