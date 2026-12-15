import { describe, expect, it } from 'vitest';
import {
  heldComment,
  MAX_ISSUES,
  parseIssueKeys,
  parseToStatus,
  pickTransition,
  toMoveResult,
} from '../src/actions/bulk-transition';
import { toDeleteResult } from '../src/actions/delete-issues';
import { InputError } from '../src/actions/open-issues';
import { ACTIONS } from '../src/app-config';
import { argsHash } from '../src/gate/canonical';

describe('parseIssueKeys', () => {
  it('accepts commas, spaces and lower case, and sorts by number', () => {
    expect(parseIssueKeys(' safe-10, SAFE-2;SAFE-1  safe-2 ')).toEqual(['SAFE-1', 'SAFE-2', 'SAFE-10']);
  });

  it('gives the same list, so the same hash, whatever order the agent used', () => {
    const a = parseIssueKeys('SAFE-3, SAFE-1, SAFE-2');
    const b = parseIssueKeys('safe-2 safe-3 safe-1 SAFE-1');
    expect(argsHash(ACTIONS.BULK_TRANSITION, { issueKeys: a, toStatus: 'Done' })).toBe(
      argsHash(ACTIONS.BULK_TRANSITION, { issueKeys: b, toStatus: 'Done' }),
    );
  });

  it.each([undefined, null, 42, '', ' , ', 'SAFE', 'SAFE-0', '1-SAFE', 'SAFE-1 OR 1=1', 'SAFE-1/../x'])(
    'rejects %j',
    (input) => {
      expect(() => parseIssueKeys(input)).toThrow(InputError);
    },
  );

  it(`refuses more than ${MAX_ISSUES} issues`, () => {
    const keys = Array.from({ length: MAX_ISSUES + 1 }, (_, i) => `SAFE-${i + 1}`).join(',');
    expect(() => parseIssueKeys(keys)).toThrow(InputError);
  });
});

describe('parseToStatus', () => {
  it('trims and tidies spaces', () => {
    expect(parseToStatus('  In   Progress ')).toBe('In Progress');
  });

  it.each([undefined, 7, '', '   ', 'x'.repeat(61)])('rejects %j', (input) => {
    expect(() => parseToStatus(input)).toThrow(InputError);
  });
});

describe('pickTransition', () => {
  const transitions = [
    { id: '11', name: 'Start work', to: { name: 'In Progress' } },
    { id: '31', name: 'Finish', to: { name: 'Done' } },
    { id: '41', name: 'Done', to: { name: 'Closed' } },
  ];

  it('matches the status it ends in, ignoring case', () => {
    expect(pickTransition(transitions, 'done')).toBe('31');
    expect(pickTransition(transitions, 'IN PROGRESS')).toBe('11');
  });

  it("falls back to the transition's own name", () => {
    expect(pickTransition(transitions, 'start work')).toBe('11');
  });

  it('returns null when nothing matches or the response is odd', () => {
    expect(pickTransition(transitions, 'Archived')).toBeNull();
    expect(pickTransition(undefined, 'Done')).toBeNull();
    expect(pickTransition([{ name: 'Done', to: { name: 'Done' } }], 'Done')).toBeNull();
  });
});

describe('toMoveResult', () => {
  it('reports moved, partly moved and not moved', () => {
    const ok = { issueKey: 'SAFE-1', ok: true as const };
    const no = { issueKey: 'SAFE-2', ok: false as const, reason: 'No.' };
    expect(toMoveResult('Done', [ok]).status).toBe('moved');
    expect(toMoveResult('Done', [ok, no])).toEqual({
      status: 'partly_moved',
      toStatus: 'Done',
      moved: ['SAFE-1'],
      notMoved: [{ issueKey: 'SAFE-2', reason: 'No.' }],
    });
    expect(toMoveResult('Done', [no]).status).toBe('not_moved');
  });
});

describe('heldComment', () => {
  it('is an ADF document naming the action, the reason and the page', () => {
    const doc = heldComment('Move 6 issues to Done', ['Moves more than 5 issues at once.'], 'https://x.example/page');
    const json = JSON.stringify(doc);
    expect(doc).toMatchObject({ type: 'doc', version: 1 });
    expect(json).toContain('Move 6 issues to Done');
    expect(json).toContain('Moves more than 5 issues at once.');
    expect(json).toContain('"href":"https://x.example/page"');
  });
});

describe('toDeleteResult', () => {
  it('reports deleted, partly deleted and not deleted', () => {
    const ok = { issueKey: 'SAFE-9', ok: true as const };
    const no = { issueKey: 'SAFE-10', ok: false as const, reason: 'It has subtasks.' };
    expect(toDeleteResult([ok]).status).toBe('deleted');
    expect(toDeleteResult([ok, no])).toEqual({
      status: 'partly_deleted',
      deleted: ['SAFE-9'],
      notDeleted: [{ issueKey: 'SAFE-10', reason: 'It has subtasks.' }],
    });
    expect(toDeleteResult([no]).status).toBe('not_deleted');
  });
});
