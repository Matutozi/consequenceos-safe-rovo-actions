import { describe, expect, it } from 'vitest';
import { InputError } from '../src/actions/open-issues';
import { assigneeBody, parseAssignTo, parsePriority, toTriageResult } from '../src/actions/triage';
import { ACTIONS, CATALOG, POLICY } from '../src/app-config';
import { makeActionCall } from '../src/gate/canonical';
import { createLocalDecider } from '../src/gate/local-decider';
import { plainFacts } from './facts';

describe('parsePriority', () => {
  it('accepts the five standard priorities in any case, or nothing', () => {
    expect(parsePriority(' highest ')).toBe('Highest');
    expect(parsePriority('LOW')).toBe('Low');
    expect(parsePriority(undefined)).toBeNull();
    expect(parsePriority('  ')).toBeNull();
  });

  it.each(['urgent', 'P1', 7, 'High; Low'])('rejects %j', (input) => {
    expect(() => parsePriority(input)).toThrow(InputError);
  });
});

describe('parseAssignTo', () => {
  it('accepts me, unassigned or the project default, in plain words', () => {
    expect(parseAssignTo('Me')).toBe('me');
    expect(parseAssignTo('myself')).toBe('me');
    expect(parseAssignTo('nobody')).toBe('unassigned');
    expect(parseAssignTo('Project  default')).toBe('default');
    expect(parseAssignTo('')).toBeNull();
  });

  it('refuses anyone else, so the app never needs to look people up', () => {
    expect(() => parseAssignTo('alice')).toThrow(InputError);
    expect(() => parseAssignTo('557058:abc')).toThrow(InputError);
  });
});

describe('assigneeBody', () => {
  it('assigns to the requester, nobody, or the project default', () => {
    expect(assigneeBody('me', 'acc-1')).toEqual({ accountId: 'acc-1' });
    expect(assigneeBody('unassigned', 'acc-1')).toEqual({ accountId: null });
    expect(assigneeBody('default', 'acc-1')).toEqual({ accountId: '-1' });
  });
});

describe('toTriageResult', () => {
  it('reports triaged, partly triaged and not triaged', () => {
    const ok = { issueKey: 'SAFE-1', ok: true as const };
    const no = { issueKey: 'SAFE-2', ok: false as const, reason: 'No.' };
    expect(toTriageResult('High', null, [ok]).status).toBe('triaged');
    expect(toTriageResult('High', 'me', [ok, no])).toEqual({
      status: 'partly_triaged',
      priority: 'High',
      assignTo: 'me',
      changed: ['SAFE-1'],
      notChanged: [{ issueKey: 'SAFE-2', reason: 'No.' }],
    });
    expect(toTriageResult(null, 'me', [no]).status).toBe('not_triaged');
  });
});

describe('the gate on triage', () => {
  const decider = createLocalDecider({ catalog: CATALOG, policy: POLICY });
  const keys = (n: number) => Array.from({ length: n }, (_, i) => `SAFE-${i + 1}`);
  const triage = (n: number, priority: string | null, facts = plainFacts(keys(n))) =>
    decider.decide(makeActionCall('acc-1', ACTIONS.TRIAGE_ISSUES, { issueKeys: keys(n), priority, assignTo: 'me' }, facts));

  it('lets routine triage through', async () => {
    expect(await triage(4, 'High')).toMatchObject({ verdict: 'allow', score: 20 });
  });

  it('holds raising several issues to Highest', async () => {
    const d = await triage(4, 'Highest');
    expect(d).toMatchObject({ verdict: 'ask', score: 60 });
    expect(d.scoreParts).toContainEqual({ label: '4 issues raised to Highest', points: 40 });
  });

  it('does not count issues that are already Highest as raised', async () => {
    const already = plainFacts(keys(2), { 'SAFE-1': { priority: 'Highest' } });
    const d = await triage(2, 'Highest', already);
    expect(d.scoreParts).toContainEqual({ label: '1 issue raised to Highest', points: 10 });
  });

  it('describes the change in words', () => {
    expect(CATALOG[ACTIONS.TRIAGE_ISSUES]?.describe?.({ issueKeys: ['SAFE-1'], priority: 'High', assignTo: 'unassigned' })).toBe(
      'Triage 1 issue (set priority High and unassign): SAFE-1',
    );
  });

  it('denies triage with no facts about the issues', async () => {
    const d = await decider.decide(makeActionCall('acc-1', ACTIONS.TRIAGE_ISSUES, { issueKeys: ['SAFE-1'], priority: 'Low', assignTo: null }));
    expect(d.verdict).toBe('deny');
  });
});
