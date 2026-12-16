import { describe, expect, it } from 'vitest';
import { bulkCreateBody, MAX_STORIES, parseStories, pickStoryType, toCreateResult } from '../src/actions/create-stories';
import { InputError } from '../src/actions/open-issues';
import { ACTIONS, CATALOG, POLICY } from '../src/app-config';
import { makeActionCall } from '../src/gate/canonical';
import { createLocalDecider } from '../src/gate/local-decider';
import type { JsonValue } from '../src/gate/types';

describe('parseStories', () => {
  it('reads one story per line, with optional descriptions and list markers', () => {
    expect(parseStories('1. Add login page :: Email and password\n- Reset password\n\n* Remember me ::  Keep me signed in ')).toEqual([
      { summary: 'Add login page', description: 'Email and password' },
      { summary: 'Reset password', description: '' },
      { summary: 'Remember me', description: 'Keep me signed in' },
    ]);
  });

  it.each([undefined, 7, '', '\n \n', ':: no summary', 'x'.repeat(256), `ok :: ${'d'.repeat(2001)}`])('rejects %j', (input) => {
    expect(() => parseStories(input)).toThrow(InputError);
  });

  it(`refuses more than ${MAX_STORIES} stories`, () => {
    expect(() => parseStories(Array.from({ length: MAX_STORIES + 1 }, (_, i) => `Story ${i}`).join('\n'))).toThrow(InputError);
  });
});

describe('pickStoryType', () => {
  it('prefers Story, then Task, never a subtask type', () => {
    expect(pickStoryType([{ id: '1', name: 'Task' }, { id: '2', name: 'Story' }])).toBe('2');
    expect(pickStoryType([{ id: '3', name: 'Subtask', subtask: true }, { id: '1', name: 'task' }])).toBe('1');
    expect(pickStoryType([{ id: '4', name: 'Story', subtask: true }, { id: '5', name: 'Bug' }])).toBeNull();
    expect(pickStoryType(undefined)).toBeNull();
  });
});

describe('bulkCreateBody', () => {
  it('marks every story as created by the Planner', () => {
    const body = bulkCreateBody('SAFE', '10001', [{ summary: 'A', description: 'Why' }, { summary: 'B', description: '' }]);
    expect(body.issueUpdates).toHaveLength(2);
    expect(body.issueUpdates[0]?.fields).toMatchObject({ project: { key: 'SAFE' }, issuetype: { id: '10001' }, summary: 'A' });
    expect(JSON.stringify(body.issueUpdates[0])).toContain('Why');
    expect(JSON.stringify(body.issueUpdates[1])).toContain('Created by ConsequenceOS Planner.');
  });
});

describe('toCreateResult', () => {
  const stories = [
    { summary: 'A', description: '' },
    { summary: 'B', description: '' },
    { summary: 'C', description: '' },
  ];

  it('matches created keys and failures to the stories in order', () => {
    const reply = {
      issues: [{ key: 'SAFE-11' }, { key: 'SAFE-12' }],
      errors: [{ failedElementNumber: 1, elementErrors: { errorMessages: [], errors: { summary: 'Too long.' } } }],
    };
    expect(toCreateResult('SAFE', stories, reply)).toEqual({
      status: 'partly_created',
      projectKey: 'SAFE',
      created: [
        { key: 'SAFE-11', summary: 'A' },
        { key: 'SAFE-12', summary: 'C' },
      ],
      notCreated: [{ summary: 'B', reason: 'Too long.' }],
    });
  });

  it('reports all created, or none', () => {
    expect(toCreateResult('SAFE', stories.slice(0, 1), { issues: [{ key: 'SAFE-11' }] }).status).toBe('created');
    expect(toCreateResult('SAFE', stories.slice(0, 1), { errors: [{ failedElementNumber: 0, elementErrors: {} }] })).toMatchObject({
      status: 'not_created',
      notCreated: [{ summary: 'A', reason: 'Jira refused it.' }],
    });
    expect(toCreateResult('SAFE', stories.slice(0, 1), null).status).toBe('not_created');
  });
});

describe('the gate on create-stories', () => {
  const decider = createLocalDecider({ catalog: CATALOG, policy: POLICY });
  const create = (n: number) =>
    decider.decide(
      makeActionCall('acc-1', ACTIONS.CREATE_STORIES, {
        projectKey: 'SAFE',
        stories: Array.from({ length: n }, (_, i) => ({ summary: `Story ${i + 1}`, description: '' })) as unknown as JsonValue,
      }),
    );

  it('allows up to 10 stories (score 50) and holds 11 (score 55)', async () => {
    expect(await create(10)).toMatchObject({ verdict: 'allow', score: 50 });
    expect(await create(11)).toMatchObject({ verdict: 'ask', score: 55, rule: 'high-score-changes-need-approval' });
  });

  it('describes the call with the first few titles', () => {
    const args = { projectKey: 'SAFE', stories: [1, 2, 3, 4].map((i) => ({ summary: `S${i}`, description: '' })) as unknown as JsonValue };
    expect(CATALOG[ACTIONS.CREATE_STORIES]?.describe?.(args)).toBe('Create 4 stories in SAFE: S1; S2; S3; and 1 more');
  });
});
