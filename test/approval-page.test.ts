import { beforeEach, describe, expect, it } from 'vitest';
import { createApprovalPage, PageError } from '../src/approval-page/service';
import { ACTIONS, CATALOG } from '../src/app-config';
import { createApprovals } from '../src/gate/approvals';
import { makeActionCall } from '../src/gate/canonical';
import { createMemoryStore } from '../src/gate/store';

const why = { rule: 'high-score-changes-need-approval', reasons: ['Its consequence score is above 50 out of 100.'], level: 'reversible' as const, score: 60 };
const keys = (n: number) => Array.from({ length: n }, (_, i) => `SAFE-${i + 1}`);
const call = (actor: string, n = 6) => makeActionCall(actor, ACTIONS.BULK_TRANSITION, { issueKeys: keys(n), toStatus: 'Done' });

let approvals: ReturnType<typeof createApprovals>;
let admins: Set<string>;
let page: ReturnType<typeof createApprovalPage>;

beforeEach(() => {
  let n = 0;
  approvals = createApprovals({ store: createMemoryStore(), newId: () => `apr_${++n}` });
  admins = new Set(['admin']);
  page = createApprovalPage({ approvals, catalog: CATALOG, isApprover: async (id) => admins.has(id) });
});

describe('load', () => {
  it('lists pending requests in plain words, oldest first', async () => {
    await approvals.gate(call('requester'), why);
    await approvals.gate(call('requester', 7), why);
    const data = await page.load('admin');
    expect(data.canDecide).toBe(true);
    expect(data.requests.map((r) => r.summary)).toEqual([
      'Move 6 issues to Done: SAFE-1, SAFE-2, SAFE-3, SAFE-4, SAFE-5, SAFE-6',
      'Move 7 issues to Done: SAFE-1, SAFE-2, SAFE-3, SAFE-4, SAFE-5, SAFE-6, SAFE-7',
    ]);
    expect(data.requests[0]).toMatchObject({ requestedBy: 'requester', isOwnRequest: false, reasons: why.reasons });
  });

  it('leaves out decided requests', async () => {
    await approvals.gate(call('requester'), why);
    await page.decide('admin', { id: 'apr_1', decision: 'approve' });
    expect((await page.load('admin')).requests).toEqual([]);
  });

  it('shows non-admins the list but not the right to decide', async () => {
    await approvals.gate(call('requester'), why);
    const data = await page.load('someone');
    expect(data.canDecide).toBe(false);
    expect(data.requests).toHaveLength(1);
  });

  it('says no to deciding when Jira cannot confirm the permission', async () => {
    page = createApprovalPage({ approvals, catalog: CATALOG, isApprover: async () => { throw new Error('Jira down'); } });
    expect((await page.load('admin')).canDecide).toBe(false);
  });

  it('requires a signed-in viewer', async () => {
    await expect(page.load(undefined)).rejects.toThrow(PageError);
    await expect(page.load('')).rejects.toThrow(/Sign in/);
  });
});

describe('decide', () => {
  beforeEach(async () => {
    await approvals.gate(call('requester'), why);
  });

  it('lets an admin approve, and records who', async () => {
    const { request, message } = await page.decide('admin', { id: 'apr_1', decision: 'approve' });
    expect(request).toMatchObject({ status: 'approved', decidedBy: 'admin', selfApproved: false });
    expect(message).toMatch(/Ask the agent again/);
  });

  it('allows self-approval by an admin and records it', async () => {
    admins.add('requester');
    const { request, message } = await page.decide('requester', { id: 'apr_1', decision: 'approve' });
    expect(request).toMatchObject({ status: 'approved', selfApproved: true, isOwnRequest: true });
    expect(message).toMatch(/self-approved/);
  });

  it('lets an admin reject', async () => {
    const { request } = await page.decide('admin', { id: 'apr_1', decision: 'reject' });
    expect(request.status).toBe('rejected');
  });

  it('refuses people who are not Jira administrators', async () => {
    await expect(page.decide('requester', { id: 'apr_1', decision: 'approve' })).rejects.toThrow(/Only Jira administrators/);
    expect((await approvals.get('apr_1'))?.status).toBe('pending');
  });

  it('accepts only one decision', async () => {
    await page.decide('admin', { id: 'apr_1', decision: 'approve' });
    await expect(page.decide('admin', { id: 'apr_1', decision: 'reject' })).rejects.toThrow(/already approved/);
  });

  it.each([
    [{ id: 'apr_1', decision: 'maybe' }, /approve or reject/],
    [{ id: 'not-an-id', decision: 'approve' }, /valid approval ID/],
    [{ id: 'apr_999', decision: 'approve' }, /no approval request/],
    [undefined, /valid approval ID/],
  ])('refuses bad input %j', async (input, message) => {
    await expect(page.decide('admin', input)).rejects.toThrow(message);
  });
});
