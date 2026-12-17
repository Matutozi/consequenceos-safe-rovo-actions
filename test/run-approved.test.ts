import { describe, expect, it } from 'vitest';
import { parseIssueKeys, parseToStatus } from '../src/actions/bulk-transition';
import { parseStories } from '../src/actions/create-stories';
import { InputError } from '../src/actions/open-issues';
import { choose, replayOf, runnable } from '../src/actions/run-approved';
import { parseAssignTo, parsePriority } from '../src/actions/triage';
import { ACTIONS, CATALOG } from '../src/app-config';
import { type Approval, createApprovals } from '../src/gate/approvals';
import { makeActionCall } from '../src/gate/canonical';
import { createMemoryStore } from '../src/gate/store';
import type { JsonObject } from '../src/gate/types';

const approval = (over: Partial<Approval>): Approval => ({
  id: 'apr_1',
  action: ACTIONS.BULK_TRANSITION,
  args: { issueKeys: ['SAFE-1'], toStatus: 'Done' },
  argsHash: 'h',
  actor: 'alice',
  rule: 'r',
  reasons: [],
  level: 'reversible',
  score: 60,
  scoreParts: [],
  createdAt: 1,
  decideBy: 2,
  status: 'approved',
  decidedBy: 'admin',
  decidedAt: 1,
  selfApproved: false,
  useBy: 3,
  usedAt: null,
  ...over,
});

describe('runnable', () => {
  it("keeps only the person's own approved requests, newest first", () => {
    const list = runnable(
      [
        approval({ id: 'a', createdAt: 1 }),
        approval({ id: 'b', createdAt: 3 }),
        approval({ id: 'c', actor: 'bob' }),
        approval({ id: 'd', status: 'pending' }),
        approval({ id: 'e', status: 'used' }),
      ],
      'alice',
    );
    expect(list.map((a) => a.id)).toEqual(['b', 'a']);
  });
});

describe('choose', () => {
  it('says there is nothing to run', () => {
    expect(choose([], undefined, CATALOG)).toMatchObject({ kind: 'reply', result: { status: 'nothing_to_run' } });
  });

  it('runs the only approved request', () => {
    const only = approval({});
    expect(choose([only], undefined, CATALOG)).toEqual({ kind: 'run', approval: only });
  });

  it('lists several so the user can pick, then runs the one picked', () => {
    const two = [approval({ id: 'new' }), approval({ id: 'old', args: { issueKeys: ['SAFE-2'], toStatus: 'Done' } })];
    const list = choose(two, '', CATALOG);
    expect(list).toMatchObject({ kind: 'reply', result: { status: 'choose', requests: [{ number: 1 }, { number: 2 }] } });
    expect(choose(two, '2', CATALOG)).toMatchObject({ kind: 'run', approval: { id: 'old' } });
    expect(() => choose(two, '3', CATALOG)).toThrow(InputError);
  });
});

describe('replayOf', () => {
  // Arguments as each action's handler builds them from Rovo's input.
  const cases: Array<[string, JsonObject]> = [
    [ACTIONS.BULK_TRANSITION, { issueKeys: parseIssueKeys('SAFE-10, SAFE-2'), toStatus: parseToStatus('In  Progress') }],
    [ACTIONS.DELETE_ISSUES, { issueKeys: parseIssueKeys('SAFE-9') }],
    [ACTIONS.TRIAGE_ISSUES, { issueKeys: parseIssueKeys('SAFE-1'), priority: parsePriority('highest'), assignTo: parseAssignTo(null) }],
    [
      ACTIONS.CREATE_STORIES,
      { projectKey: 'SAFE', stories: parseStories('1. Login page :: email and password\n- Reset link') as unknown as JsonObject[] },
    ],
    [ACTIONS.RELEASE_VERSION, { projectKey: 'SAFE', versionId: '10001', versionName: 'v2.0' }],
  ];

  it.each(cases)('rebuilds %s exactly', (action, args) => {
    const replay = replayOf(approval({ action, args }), CATALOG);
    expect(replay.action).toBe(action);
    expect(replay.summary.length).toBeGreaterThan(0);
  });

  it('refuses what would not come back exactly', () => {
    const args = { projectKey: 'SAFE', stories: [{ summary: '2. Odd title', description: '' }] };
    expect(() => replayOf(approval({ action: ACTIONS.CREATE_STORIES, args }), CATALOG)).toThrow(/could not be rebuilt exactly/);
  });

  it('refuses actions that are never held', () => {
    expect(() => replayOf(approval({ action: ACTIONS.SUMMARISE_OPEN_ISSUES, args: { projectKey: 'SAFE' } }), CATALOG)).toThrow(InputError);
  });

  it('gives the gate the same call that was approved, so it runs once', async () => {
    const approvals = createApprovals({ store: createMemoryStore() });
    const args = { issueKeys: parseIssueKeys('SAFE-1, SAFE-2'), toStatus: 'Done' };
    const why = { rule: 'r', reasons: ['big'], level: 'reversible' as const, score: 60 };
    const held = await approvals.gate(makeActionCall('alice', ACTIONS.BULK_TRANSITION, args), why);
    await approvals.decide(held.approval.id, 'approve', 'admin');

    const [request] = runnable(await approvals.listRecent(), 'alice');
    const { payload } = replayOf(request!, CATALOG);
    // What the move handler does with that input:
    const again = { issueKeys: parseIssueKeys(payload.issueKeys), toStatus: parseToStatus(payload.toStatus) };
    expect((await approvals.gate(makeActionCall('alice', ACTIONS.BULK_TRANSITION, again), why)).state).toBe('approved');
    // Used up: nothing left to run.
    expect(runnable(await approvals.listRecent(), 'alice')).toEqual([]);
  });
});
