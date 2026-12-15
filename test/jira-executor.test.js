import assert from 'node:assert/strict';
import test from 'node:test';
import { TOOLS, transitionArguments } from '../src/actions.js';
import { createJiraExecutor } from '../src/jira-executor.js';
import { blocks, issue, linked, NOW, reader } from './fixtures.js';

function fakeJira(current) {
  const calls = { comments: [], transitions: [] };
  return {
    calls,
    readIssue: reader(current),
    addComment: async (key, text) => { calls.comments.push({ key, text }); },
    transition: async (key, id) => { calls.transitions.push({ key, id }); },
  };
}

async function approvedArgs(current) {
  const { args } = await transitionArguments('SAFE-1', 'Done', 'requester-1', reader(current), NOW);
  return args;
}

test('an approved transition runs when the issue is as the approver saw it', async () => {
  const current = { issue: issue({ priority: 'Highest' }) };
  const jira = fakeJira(current);
  const execute = createJiraExecutor(jira, { now: () => NOW });
  const text = await execute(TOOLS.TRANSITION, await approvedArgs(current));
  assert.match(text, /SAFE-1 moved to Done/);
  assert.deepEqual(jira.calls.transitions, [{ key: 'SAFE-1', id: '31' }]);
});

test('a transition is refused when the issue changed after authorization', async () => {
  const current = { issue: issue({ priority: 'Medium' }) };
  const args = await approvedArgs(current);
  current.issue = issue({ priority: 'Highest', links: [blocks(linked('SAFE-9'))] });
  const jira = fakeJira(current);
  const execute = createJiraExecutor(jira, { now: () => NOW });
  await assert.rejects(execute(TOOLS.TRANSITION, args), /changed after this action was authorized.*priority/);
  assert.equal(jira.calls.transitions.length, 0);
});

test('a transition without the approved context never runs', async () => {
  const jira = fakeJira({ issue: issue() });
  const execute = createJiraExecutor(jira, { now: () => NOW });
  await assert.rejects(
    execute(TOOLS.TRANSITION, { issueKey: 'SAFE-1', toStatus: 'Done', requestedBy: 'requester-1' }),
    /context is missing/,
  );
  assert.equal(jira.calls.transitions.length, 0);
});

test('comments run with the verified text only', async () => {
  const jira = fakeJira({ issue: issue() });
  const execute = createJiraExecutor(jira);
  await execute(TOOLS.ADD_COMMENT, { issueKey: 'SAFE-1', comment: 'hello', requestedBy: 'a' });
  assert.deepEqual(jira.calls.comments, [{ key: 'SAFE-1', text: 'hello' }]);
  await assert.rejects(execute('jira.issue.delete', { issueKey: 'SAFE-1', requestedBy: 'a' }), /unsupported tool/);
});
