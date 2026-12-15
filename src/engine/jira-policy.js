import { validatePolicy } from './policy.js';

// The Jira change-control policy. The context.* facts are read from Jira by
// the app, never supplied by the agent. First match wins.
const closing = { arg: 'context.toCategory', op: 'eq', value: 'done', fold: true };

export const JIRA_POLICY = validatePolicy({
  rules: [
    { name: 'routine-jira-comments', tool: 'jira.comment.add', action: 'allow' },
    {
      name: 'closing-high-priority-work-needs-approval',
      tool: 'jira.issue.transition',
      when: [closing, { arg: 'context.priority', op: 'in', value: ['Highest', 'High'], fold: true }],
      action: 'ask',
    },
    {
      name: 'closing-work-that-blocks-open-issues-needs-approval',
      tool: 'jira.issue.transition',
      when: [closing, { arg: 'context.blocksOpenIssues', op: 'gt', value: 0 }],
      action: 'ask',
    },
    {
      name: 'closing-work-linked-to-an-open-incident-needs-approval',
      tool: 'jira.issue.transition',
      when: [closing, { arg: 'context.openLinkedIncidents', op: 'gt', value: 0 }],
      action: 'ask',
    },
    {
      name: 'closing-work-in-a-release-due-this-week-needs-approval',
      tool: 'jira.issue.transition',
      when: [
        closing,
        { arg: 'context.releaseDueInDays', op: 'gte', value: 0 },
        { arg: 'context.releaseDueInDays', op: 'lte', value: 7 },
      ],
      action: 'ask',
    },
    { name: 'routine-jira-transitions', tool: 'jira.issue.transition', action: 'allow' },
  ],
});
