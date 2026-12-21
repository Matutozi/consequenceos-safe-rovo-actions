import { beforeEach, describe, expect, it } from 'vitest';
import { toApprovalsResult } from '../src/actions/check-approvals';
import { ACTIONS, CATALOG, POLICY } from '../src/app-config';
import { createApprovals, DECIDE_WITHIN_MS, USE_WITHIN_MS } from '../src/gate/approvals';
import { makeActionCall } from '../src/gate/canonical';
import { createLocalDecider } from '../src/gate/local-decider';
import { createMemoryStore } from '../src/gate/store';

const why = { rule: 'r', reasons: ['Its consequence score is above 50 out of 100.'], level: 'reversible' as const, score: 60 };
const move = (actor: string, keys: string[]) =>
  makeActionCall(actor, ACTIONS.BULK_TRANSITION, { issueKeys: keys, toStatus: 'Done' });

let clock: number;
let approvals: ReturnType<typeof createApprovals>;

beforeEach(() => {
  clock = Date.UTC(2026, 11, 16, 12, 0, 0);
  let n = 0;
  approvals = createApprovals({ store: createMemoryStore(), now: () => clock, newId: () => `apr_${++n}` });
});

const check = async (viewer: string, isAdmin = false, issueKeys: string[] = []) =>
  toApprovalsResult(await approvals.listRecent(), { viewer, isAdmin, catalog: CATALOG, now: clock, issueKeys });

describe('check-approvals', () => {
  it("shows people only their own requests, and admins everyone's, newest first", async () => {
    await approvals.gate(move('alice', ['SAFE-1']), why);
    clock += 1000;
    await approvals.gate(move('bob', ['SAFE-2']), why);

    const alice = await check('alice');
    expect(alice).toMatchObject({ status: 'ok', showing: 'your requests', count: 1 });
    expect(alice.requests[0]).toMatchObject({ summary: 'Move 1 issue to Done: SAFE-1', ownRequest: true, state: 'waiting_for_approval' });

    const admin = await check('admin', true);
    expect(admin).toMatchObject({ showing: 'all requests', count: 2 });
    expect(admin.requests.map((r) => r.summary)).toEqual(['Move 1 issue to Done: SAFE-2', 'Move 1 issue to Done: SAFE-1']);
  });

  it('explains every state in words the agent can pass on', async () => {
    for (const k of ['SAFE-1', 'SAFE-2', 'SAFE-3', 'SAFE-4', 'SAFE-5']) await approvals.gate(move('alice', [k]), why);
    await approvals.decide('apr_2', 'approve', 'admin'); // approved, not used yet
    await approvals.decide('apr_3', 'reject', 'admin');
    await approvals.decide('apr_4', 'approve', 'alice'); // self-approved, then used
    await approvals.gate(move('alice', ['SAFE-4']), why);
    await approvals.decide('apr_5', 'approve', 'admin');
    clock += 10 * 60_000;

    const states = Object.fromEntries((await check('alice')).requests.map((r) => [r.summary.slice(-6), r]));
    expect(states['SAFE-1']).toMatchObject({ state: 'waiting_for_approval' });
    expect(states['SAFE-2']).toMatchObject({ state: 'approved_ready_to_run' });
    expect(states['SAFE-2']?.explanation).toContain('within 20 minutes');
    expect(states['SAFE-3']).toMatchObject({ state: 'rejected' });
    expect(states['SAFE-3']?.explanation).toContain('refused for another 24 hours');
    expect(states['SAFE-1']?.explanation).toContain('in the next 24 hours');
    expect(states['SAFE-1']?.asked).toBe('10 minutes ago');
    for (const r of Object.values(states)) {
      expect(`${r.explanation} ${r.asked}`).not.toMatch(/\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}/); // no ISO dates or clock times
    }
    expect(states['SAFE-4']).toMatchObject({ state: 'already_ran', selfApproved: true });

    clock += USE_WITHIN_MS; // SAFE-5's approval was never used in time
    expect((await check('alice')).requests.find((r) => r.summary.endsWith('SAFE-5'))?.state).toBe('expired');
  });

  it('filters by issue, and ignores requests older than the 24-hour window', async () => {
    await approvals.gate(move('alice', ['SAFE-1', 'SAFE-2']), why);
    await approvals.gate(move('alice', ['SAFE-7']), why);
    expect((await check('alice', false, ['SAFE-2'])).requests.map((r) => r.summary)).toEqual(['Move 2 issues to Done: SAFE-1, SAFE-2']);
    expect((await check('alice', false, ['SAFE-9'])).count).toBe(0);

    // The memory store ignores TTLs; on Forge the index entry is deleted
    // after DECIDE_WITHIN_MS, and the request is expired by then anyway.
    clock += DECIDE_WITHIN_MS + 1;
    expect((await check('alice')).requests.every((r) => r.state === 'expired')).toBe(true);
  });

  it('goes through the gate as an allowed read', async () => {
    const d = await createLocalDecider({ catalog: CATALOG, policy: POLICY }).decide(
      makeActionCall('alice', ACTIONS.CHECK_APPROVALS, { issueKeys: [] }),
    );
    expect(d).toMatchObject({ verdict: 'allow', rule: 'reads-are-allowed', level: 'read', score: 0 });
  });
});
