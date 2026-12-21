import { describe, expect, it } from 'vitest';
import { factoryFloor, STAGES } from '../src/approval-page/factory-floor';
import { ACTIONS, CATALOG } from '../src/app-config';
import type { AuditEntry, AuditEvent } from '../src/gate/audit';
import type { Verdict } from '../src/gate/types';

let seq = 0;
const entry = (event: AuditEvent, at = ++seq): AuditEntry => ({ ...event, seq: ++seq, at, prevHash: 'p', hash: 'h' });

const decision = (action: string, verdict: Verdict, extra: Partial<AuditEvent> = {}, at?: number) =>
  entry(
    {
      type: 'decision',
      actor: 'alice',
      action,
      summary: `${action} ${verdict}`,
      argsHash: 'a',
      verdict,
      rule: 'r',
      reasons: [],
      level: 'reversible',
      score: 30,
      approvalId: null,
      approvedBy: null,
      selfApproved: false,
      ...extra,
    } as AuditEvent,
    at,
  );

const approval = (action: string, decision: 'approved' | 'rejected', selfApproved: boolean) =>
  entry({
    type: 'approval',
    actor: 'admin',
    action,
    summary: 's',
    argsHash: 'a',
    approvalId: 'id',
    decision,
    requestedBy: selfApproved ? 'admin' : 'alice',
    selfApproved,
  });

const stage = (floor: ReturnType<typeof factoryFloor>, name: string) => floor.stages.find((s) => s.stage === name)!;

describe('factory floor', () => {
  it('puts every agent action except check-approvals in exactly one stage', () => {
    const staged = STAGES.flatMap((s) => s.actions).sort();
    const expected = Object.keys(CATALOG)
      .filter((a) => a !== ACTIONS.CHECK_APPROVALS)
      .sort();
    expect(staged).toEqual(expected);
  });

  it('is empty with no entries', () => {
    const floor = factoryFloor([]);
    expect(floor).toMatchObject({ decisions: 0, held: 0, approvals: 0, onOwnRequest: 0 });
    expect(floor.stages.map((s) => s.label)).toEqual(['Plan', 'Triage', 'Deliver', 'Clean up']);
    expect(floor.stages.every((s) => s.latest === null)).toBe(true);
  });

  it('counts decisions and approvals in their stage', () => {
    const floor = factoryFloor([
      decision(ACTIONS.CREATE_STORIES, 'allow'),
      decision(ACTIONS.CREATE_STORIES, 'ask'),
      approval(ACTIONS.CREATE_STORIES, 'approved', true),
      decision(ACTIONS.CREATE_STORIES, 'allow', { approvedBy: 'admin', approvalId: 'id', selfApproved: true }),
      decision(ACTIONS.TRIAGE_ISSUES, 'ask'),
      approval(ACTIONS.TRIAGE_ISSUES, 'rejected', false),
      decision(ACTIONS.RELEASE_VERSION, 'deny'),
      decision(ACTIONS.DELETE_ISSUES, 'ask'),
    ]);
    expect(stage(floor, 'plan')).toMatchObject({ allowed: 2, held: 1, denied: 0, approved: 1, rejected: 0, ranOnApproval: 1 });
    expect(stage(floor, 'triage')).toMatchObject({ allowed: 0, held: 1, approved: 0, rejected: 1 });
    expect(stage(floor, 'deliver')).toMatchObject({ denied: 1 });
    expect(stage(floor, 'cleanup')).toMatchObject({ held: 1 });
    expect(floor).toMatchObject({ decisions: 6, held: 3, approvals: 2, onOwnRequest: 1 });
  });

  it('counts rejections of your own request as decided by the person who asked', () => {
    const ownRejection = entry({
      type: 'approval',
      actor: 'admin',
      action: ACTIONS.DELETE_ISSUES,
      summary: 's',
      argsHash: 'a',
      approvalId: 'id',
      decision: 'rejected',
      requestedBy: 'admin',
      selfApproved: false, // only approvals are "self-approved"
    });
    const floor = factoryFloor([approval(ACTIONS.BULK_TRANSITION, 'approved', true), ownRejection, approval(ACTIONS.BULK_TRANSITION, 'approved', false)]);
    expect(floor).toMatchObject({ approvals: 3, onOwnRequest: 2 });
  });

  it('shows the newest decision of each stage as latest', () => {
    const floor = factoryFloor([
      decision(ACTIONS.BULK_TRANSITION, 'allow', { score: 20 }, 100),
      decision(ACTIONS.RELEASE_VERSION, 'ask', { score: 75 }, 200),
      decision(ACTIONS.CHECK_RELEASE, 'allow', { score: 0 }, 150),
    ]);
    expect(stage(floor, 'deliver').latest).toEqual({
      summary: `${ACTIONS.RELEASE_VERSION} ask`,
      verdict: 'ask',
      score: 75,
      at: 200,
    });
  });

  it('leaves out check-approvals, unknown actions and void entries', () => {
    const floor = factoryFloor([
      decision(ACTIONS.CHECK_APPROVALS, 'allow'),
      decision('something-else', 'allow'),
      entry({ type: 'approval-void', actor: 'admin', action: ACTIONS.DELETE_ISSUES, summary: 's', argsHash: 'a', approvalId: 'id', reason: 'r' }),
    ]);
    expect(floor).toMatchObject({ decisions: 0, held: 0, approvals: 0 });
  });
});
