import assert from 'node:assert/strict';
import test from 'node:test';
import { JIRA_POLICY } from '../src/engine/jira-policy.js';
import { evaluate, validatePolicy } from '../src/engine/policy.js';

const context = (overrides = {}) => ({
  priority: 'Medium', issueType: 'Bug', fromStatus: 'In Progress', toStatus: 'Done', toCategory: 'done',
  blocksOpenIssues: 0, openLinkedIncidents: 0, releaseDueInDays: -1, ...overrides,
});
const move = (overrides) => ({ issueKey: 'SAFE-1', toStatus: 'Done', requestedBy: 'a', context: context(overrides) });

const CASES = [
  ['a routine comment goes through', 'jira.comment.add', { issueKey: 'SAFE-1', comment: 'x', requestedBy: 'a' }, 'allow', 'routine-jira-comments'],
  ['closing a medium bug with nothing depending on it goes through', 'jira.issue.transition', move({}), 'allow', 'routine-jira-transitions'],
  ['starting work on a Highest bug goes through', 'jira.issue.transition',
    move({ priority: 'Highest', toStatus: 'In Progress', toCategory: 'indeterminate', blocksOpenIssues: 2, openLinkedIncidents: 1, releaseDueInDays: 1 }),
    'allow', 'routine-jira-transitions'],
  ['closing a Highest bug needs approval', 'jira.issue.transition', move({ priority: 'Highest' }), 'ask', 'closing-high-priority-work-needs-approval'],
  ['priority matching ignores case', 'jira.issue.transition', move({ priority: 'high', toCategory: 'DONE' }), 'ask', 'closing-high-priority-work-needs-approval'],
  ['closing work that blocks an open issue needs approval', 'jira.issue.transition', move({ priority: 'Low', blocksOpenIssues: 1 }), 'ask', 'closing-work-that-blocks-open-issues-needs-approval'],
  ['closing work linked to an open incident needs approval', 'jira.issue.transition', move({ priority: 'Low', openLinkedIncidents: 1 }), 'ask', 'closing-work-linked-to-an-open-incident-needs-approval'],
  ['closing work in a release due in three days needs approval', 'jira.issue.transition', move({ priority: 'Low', releaseDueInDays: 3 }), 'ask', 'closing-work-in-a-release-due-this-week-needs-approval'],
  ['closing work in a release a month away goes through', 'jira.issue.transition', move({ priority: 'Low', releaseDueInDays: 30 }), 'allow', 'routine-jira-transitions'],
];

for (const [name, tool, args, action, rule] of CASES) {
  test(`policy: ${name}`, () => {
    assert.deepEqual(evaluate(JIRA_POLICY, tool, args), { action, rule });
  });
}

test('policy: every rule is exercised by a case', () => {
  const used = new Set(CASES.map((c) => c[4]));
  for (const rule of JIRA_POLICY.rules) assert.ok(used.has(rule.name), `no case for ${rule.name}`);
});

test('policy: missing context fails safe, and unknown tools wait for a person', () => {
  assert.equal(evaluate(JIRA_POLICY, 'jira.issue.transition', { issueKey: 'SAFE-1', toStatus: 'Done' }).action, 'ask');
  assert.equal(evaluate(JIRA_POLICY, 'jira.issue.transition', move({ blocksOpenIssues: 'many' })).action, 'ask');
  assert.deepEqual(evaluate(JIRA_POLICY, 'jira.issue.delete', { issueKey: 'SAFE-1' }), { action: 'ask', rule: 'no-rule-matched' });
});

test('policy: allow rules never match on a value they cannot read', () => {
  const policy = validatePolicy({ rules: [
    { name: 'small', tool: 't', when: [{ arg: 'n', op: 'lte', value: 5 }], action: 'allow' },
    { name: 'deny-big', tool: 't', when: [{ arg: 'n', op: 'gt', value: 5 }], action: 'deny' },
  ] });
  assert.equal(evaluate(policy, 't', { n: 3 }).rule, 'small');
  assert.equal(evaluate(policy, 't', {}).rule, 'deny-big');
  assert.equal(evaluate(policy, 't', { n: '3' }).rule, 'deny-big');
});

test('policy: mistakes are rejected when the policy loads', () => {
  assert.throws(() => validatePolicy({ rules: [] }), /at least one rule/);
  assert.throws(() => validatePolicy({ rules: [{ name: 'a', tool: 't', action: 'maybe' }] }), /unknown action/);
  assert.throws(() => validatePolicy({ rules: [{ name: 'a', tool: 't', action: 'ask', when: [{ arg: 'x', op: 'in', value: 'y' }] }] }), /non-empty list/);
  assert.throws(() => validatePolicy({ rules: [{ name: 'a', tool: 't', action: 'ask' }, { name: 'a', tool: 't', action: 'ask' }] }), /unique/);
});
