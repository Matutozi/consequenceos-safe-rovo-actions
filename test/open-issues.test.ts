import { describe, expect, it } from 'vitest';
import { InputError, MAX_ISSUES, openIssuesJql, parseProjectKey, toResult } from '../src/actions/open-issues';

describe('parseProjectKey', () => {
  it('accepts a project key and normalises case and spaces', () => {
    expect(parseProjectKey(' safe ')).toBe('SAFE');
    expect(parseProjectKey('PAY_2')).toBe('PAY_2');
  });

  it.each([undefined, null, 42, '', '2FAST', 'SAFE-1', 'a b', 'X" OR project != "X'])(
    'rejects %j, so nothing unchecked reaches JQL',
    (input) => {
      expect(() => parseProjectKey(input)).toThrow(InputError);
    },
  );
});

describe('openIssuesJql', () => {
  it('asks for issues not in the Done category, highest priority first', () => {
    expect(openIssuesJql('SAFE')).toBe(
      'project = "SAFE" AND statusCategory != Done ORDER BY priority DESC, updated DESC',
    );
  });
});

describe('toResult', () => {
  it('keeps only the fields Rovo needs', () => {
    const result = toResult('SAFE', {
      issues: [
        {
          key: 'SAFE-1',
          fields: {
            summary: 'Login fails',
            status: { name: 'To Do' },
            priority: { name: 'High' },
            assignee: null,
            issuetype: { name: 'Bug' },
            updated: '2026-12-14T10:00:00.000+0000',
          },
        },
      ],
      isLast: true,
    });
    expect(result).toEqual({
      status: 'ok',
      projectKey: 'SAFE',
      count: 1,
      moreNotShown: false,
      issues: [
        {
          key: 'SAFE-1',
          summary: 'Login fails',
          status: 'To Do',
          priority: 'High',
          assignee: null,
          type: 'Bug',
          updated: '2026-12-14T10:00:00.000+0000',
        },
      ],
    });
  });

  it('copes with missing fields and drops issues without a key', () => {
    const result = toResult('SAFE', { issues: [{ key: 'SAFE-2' }, { fields: { summary: 'no key' } }] });
    expect(result.issues).toEqual([
      { key: 'SAFE-2', summary: '', status: null, priority: null, assignee: null, type: null, updated: null },
    ]);
  });

  it('says when there are more issues than were read', () => {
    expect(toResult('SAFE', { issues: [], nextPageToken: 'abc' }).moreNotShown).toBe(true);
    expect(toResult('SAFE', { issues: [], isLast: false }).moreNotShown).toBe(true);
    expect(toResult('SAFE', {}).moreNotShown).toBe(false);
  });

  it(`never returns more than ${MAX_ISSUES} issues`, () => {
    const issues = Array.from({ length: MAX_ISSUES + 5 }, (_, i) => ({ key: `SAFE-${i}` }));
    expect(toResult('SAFE', { issues }).count).toBe(MAX_ISSUES);
  });
});
