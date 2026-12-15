// Jira REST shapes used across the tests.

export function issue({
  priority = 'Medium', type = 'Bug', status = 'In Progress', links = [], fixVersions = [],
} = {}) {
  return {
    key: 'SAFE-1',
    fields: {
      priority: { name: priority },
      issuetype: { name: type },
      status: { name: status, statusCategory: { key: 'indeterminate' } },
      issuelinks: links,
      fixVersions,
    },
  };
}

export function linked(key, { type = 'Task', category = 'indeterminate' } = {}) {
  return { key, fields: { issuetype: { name: type }, status: { name: 'x', statusCategory: { key: category } } } };
}

export const blocks = (target) => ({ type: { name: 'Blocks', outward: 'blocks', inward: 'is blocked by' }, outwardIssue: target });
export const relates = (target) => ({ type: { name: 'Relates', outward: 'relates to', inward: 'relates to' }, outwardIssue: target });
export const blockedBy = (target) => ({ type: { name: 'Blocks', outward: 'blocks', inward: 'is blocked by' }, inwardIssue: target });

export const TRANSITIONS = [
  { id: '11', name: 'Start', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
  { id: '31', name: 'Close', to: { name: 'Done', statusCategory: { key: 'done' } } },
];

export const NOW = new Date('2026-11-25T12:00:00Z');

export function reader(current) {
  return async () => ({ issue: current.issue, transitions: current.transitions ?? TRANSITIONS });
}
