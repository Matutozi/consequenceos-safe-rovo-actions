import { beforeEach, describe, expect, it } from 'vitest';
import { createApprovalPage } from '../src/approval-page/service';
import { ACTIONS, CATALOG, POLICY } from '../src/app-config';
import { createApprovals } from '../src/gate/approvals';
import {
  type AuditEntry,
  type AuditEvent,
  createAuditLog,
  entryKey,
  GENESIS,
  hashEntry,
  verifyChain,
} from '../src/gate/audit';
import { makeActionCall } from '../src/gate/canonical';
import { plainFacts } from './facts';
import { createLocalDecider } from '../src/gate/local-decider';
import { createMemoryStore } from '../src/gate/store';
import type { JsonValue } from '../src/gate/types';

const event = (n: number): AuditEvent => ({
  type: 'decision',
  actor: 'someone',
  action: 'demo',
  summary: `call ${n}`,
  argsHash: 'h'.repeat(64),
  verdict: 'allow',
  rule: 'r',
  reasons: ['because'],
  level: 'read',
  score: 0,
  approvalId: null,
  approvedBy: null,
  selfApproved: false,
});

let store: ReturnType<typeof createMemoryStore>;
let audit: ReturnType<typeof createAuditLog>;
let clock: number;

beforeEach(() => {
  store = createMemoryStore();
  clock = 1_000;
  audit = createAuditLog({ store, now: () => clock++ });
});

async function appendMany(n: number) {
  for (let i = 1; i <= n; i++) await audit.append(event(i));
}

// Changes a stored entry the way someone with storage access could.
function tamper(seq: number, change: (e: AuditEntry) => void) {
  const entry = structuredClone(store.data.get(entryKey(seq))) as unknown as AuditEntry;
  change(entry);
  store.data.set(entryKey(seq), entry as unknown as JsonValue);
}

describe('append', () => {
  it('links each entry to the one before it, starting from GENESIS', async () => {
    await appendMany(3);
    const entries = await audit.readAll();
    expect(entries.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(entries[0]?.prevHash).toBe(GENESIS);
    expect(entries[1]?.prevHash).toBe(entries[0]?.hash);
    expect(entries[2]?.prevHash).toBe(entries[1]?.hash);
    for (const e of entries) expect(e.hash).toBe(hashEntry(e));
  });

  it('keeps one chain when decisions arrive at the same moment', async () => {
    await Promise.all([1, 2, 3, 4, 5].map((i) => audit.append(event(i))));
    const entries = await audit.readAll();
    expect(entries.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(verifyChain(entries)).toEqual({ ok: true, count: 5 });
  });

  it('finds the end even when the head hint was not updated', async () => {
    await appendMany(2);
    store.failWhen((op, key) => op === 'set' && key === 'audit-head');
    await audit.append(event(3)); // written; only the hint is stale
    store.failWhen(null);
    await audit.append(event(4));
    expect(verifyChain(await audit.readAll())).toEqual({ ok: true, count: 4 });
  });

  it('throws when storage fails, so callers can fail closed', async () => {
    store.failWhen((op) => op === 'createIfAbsent');
    await expect(audit.append(event(1))).rejects.toThrow();
  });
});

describe('verifyChain', () => {
  it('accepts an untouched chain, and an empty one', async () => {
    expect(verifyChain([])).toEqual({ ok: true, count: 0 });
    await appendMany(4);
    expect(verifyChain(await audit.readAll())).toEqual({ ok: true, count: 4 });
  });

  it('detects an edited entry', async () => {
    await appendMany(4);
    tamper(2, (e) => {
      if (e.type === 'decision') e.verdict = 'deny';
    });
    expect(verifyChain(await audit.readAll())).toMatchObject({
      ok: false,
      brokenAt: 2,
      reason: 'Its contents were changed after it was written.',
    });
  });

  it('detects an edited entry whose hash was recomputed, at the next entry', async () => {
    await appendMany(4);
    tamper(2, (e) => {
      e.summary = 'something else';
      e.hash = hashEntry(e);
    });
    expect(verifyChain(await audit.readAll())).toMatchObject({ ok: false, brokenAt: 3 });
  });

  it('detects a deleted entry', async () => {
    await appendMany(4);
    store.data.delete(entryKey(2));
    expect(verifyChain(await audit.readAll())).toMatchObject({ ok: false, brokenAt: 2, reason: 'Entry 2 is missing.' });
  });

  it('detects a replaced first entry and a garbage entry', async () => {
    await appendMany(2);
    tamper(1, (e) => {
      e.prevHash = 'f'.repeat(64);
      e.hash = hashEntry(e);
    });
    expect(verifyChain(await audit.readAll())).toMatchObject({ ok: false, brokenAt: 1 });

    store.data.set(entryKey(1), { seq: 1, prevHash: GENESIS, hash: 'x', bad: Number.NaN } as unknown as JsonValue);
    expect(verifyChain(await audit.readAll())).toMatchObject({ ok: false, brokenAt: 1 });
  });
});

describe('the decider writes every decision first', () => {
  const keys = (n: number) => Array.from({ length: n }, (_, i) => `SAFE-${i + 1}`);
  const move = (n: number) =>
    makeActionCall('requester', ACTIONS.BULK_TRANSITION, { issueKeys: keys(n), toStatus: 'Done' }, plainFacts(keys(n)));

  it('records allow, ask, approval-backed allow and deny, with self-approval', async () => {
    const approvals = createApprovals({ store });
    const decider = createLocalDecider({ catalog: CATALOG, policy: POLICY, approvals, audit });
    const page = createApprovalPage({ approvals, catalog: CATALOG, isApprover: async () => true, audit });

    await decider.decide(move(2)); // allow
    const held = await decider.decide(move(6)); // ask
    await page.decide('requester', { id: held.approvalId, decision: 'approve' }); // self-approval
    await decider.decide(move(6)); // allow, on the approval
    await decider.decide(makeActionCall('requester', 'no-such-action', {})); // deny

    const entries = await audit.readAll();
    expect(verifyChain(entries)).toEqual({ ok: true, count: 5 });
    expect(entries.map((e) => (e.type === 'decision' ? e.verdict : e.type === 'approval' ? e.decision : e.type))).toEqual([
      'allow',
      'ask',
      'approved',
      'allow',
      'deny',
    ]);
    expect(entries[2]).toMatchObject({ type: 'approval', actor: 'requester', requestedBy: 'requester', selfApproved: true });
    expect(entries[3]).toMatchObject({ approvedBy: 'requester', selfApproved: true, approvalId: held.approvalId });
    expect(entries[1]).toMatchObject({ summary: 'Move 6 issues to Done: SAFE-1, SAFE-2, SAFE-3, SAFE-4, SAFE-5, SAFE-6' });

    // The page shows approvers the check and the newest entries first.
    const data = await page.load('requester');
    expect(data.audit?.check).toEqual({ ok: true, count: 5 });
    expect(data.audit?.recent.map((e) => e.seq)).toEqual([5, 4, 3, 2, 1]);
  });

  it('denies a call it cannot record, even one the policy allows', async () => {
    const decider = createLocalDecider({ catalog: CATALOG, policy: POLICY, audit });
    store.failWhen((op, key) => key.startsWith('audit:') && op === 'createIfAbsent');
    const d = await decider.decide(move(1));
    expect(d.verdict).toBe('deny');
    expect(d.reasons).toEqual(['The decision could not be written to the audit log, so it is denied.']);
  });
});

describe('the approval page', () => {
  it('shows the audit log to approvers only', async () => {
    const approvals = createApprovals({ store });
    const page = createApprovalPage({ approvals, catalog: CATALOG, isApprover: async (id) => id === 'admin', audit });
    await appendMany(1);
    expect((await page.load('admin')).audit?.check).toEqual({ ok: true, count: 1 });
    expect((await page.load('someone')).audit).toBeNull();
  });

  it('still loads, with an error in place of the check, when the log cannot be read', async () => {
    const approvals = createApprovals({ store });
    const page = createApprovalPage({ approvals, catalog: CATALOG, isApprover: async () => true, audit });
    store.failWhen((op, key) => op === 'list' && key === 'audit:');
    const data = await page.load('admin');
    expect(data.audit).toMatchObject({ check: null, recent: [] });
    expect(data.audit?.error).toMatch(/could not be read/);
  });

  async function held() {
    const approvals = createApprovals({ store });
    const page = createApprovalPage({ approvals, catalog: CATALOG, isApprover: async () => true, audit });
    const call = makeActionCall('requester', ACTIONS.BULK_TRANSITION, { issueKeys: ['SAFE-1'], toStatus: 'Done' });
    const { approval } = await approvals.gate(call, { rule: 'x', reasons: ['y'], level: 'reversible', score: 10 });
    return { approvals, page, id: approval.id };
  }

  it('writes the decision to the log before saving it', async () => {
    const { page, id } = await held();
    await page.decide('admin', { id, decision: 'reject' });
    const [entry] = await audit.readAll();
    expect(entry).toMatchObject({ type: 'approval', decision: 'rejected', actor: 'admin', requestedBy: 'requester', selfApproved: false });
  });

  it('decides nothing when the decision cannot be written to the log', async () => {
    const { approvals, page, id } = await held();
    store.failWhen((op, key) => key.startsWith('audit:') && op === 'createIfAbsent');
    await expect(page.decide('admin', { id, decision: 'approve' })).rejects.toThrow(/nothing was decided/);
    store.failWhen(null);
    expect((await approvals.get(id))?.status).toBe('pending');
  });

  it('marks a logged decision that could not be saved as not taken effect', async () => {
    const { page, id } = await held();
    store.failWhen((op, key) => op === 'createIfAbsent' && key.startsWith('apr-decision:'));
    await expect(page.decide('admin', { id, decision: 'approve' })).rejects.toThrow();
    store.failWhen(null);
    const entries = await audit.readAll();
    expect(entries.map((e) => e.type)).toEqual(['approval', 'approval-void']);
    expect(entries[1]).toMatchObject({ approvalId: id, reason: 'The decision could not be saved.' });
    expect(verifyChain(entries)).toEqual({ ok: true, count: 2 });
  });
});
