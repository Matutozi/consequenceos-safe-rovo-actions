// The whole app on in-memory storage and an in-memory Jira: the same guard,
// policy, executor, actions and panel service the Forge functions use.
import { addCommentAction, reasonsFor, transitionAction } from '../src/actions.js';
import { createApprovalService } from '../src/approvals.js';
import { createGuard } from '../src/engine/guard.js';
import { JIRA_POLICY } from '../src/engine/jira-policy.js';
import { createMemoryStore } from '../src/engine/store.js';
import { createJiraExecutor } from '../src/jira-executor.js';

const DONE = { name: 'Done', statusCategory: { key: 'done' } };
const IN_PROGRESS = { name: 'In Progress', statusCategory: { key: 'indeterminate' } };

export function createSite({ admins = ['priya'], siteAdmins = ['priya'], clock } = {}) {
  const issues = new Map();
  const log = { comments: [], transitions: [] };
  const time = clock ?? { now: Date.UTC(2026, 10, 25, 12) };

  const jira = {
    async readIssue(key) {
      const issue = issues.get(key);
      if (!issue) throw new Error(`no issue ${key}`);
      return {
        issue: structuredClone(issue),
        transitions: [{ id: '31', name: 'Close', to: DONE }, { id: '11', name: 'Start', to: IN_PROGRESS }],
      };
    },
    async addComment(key, text) { log.comments.push({ key, text }); },
    async transition(key, id) {
      log.transitions.push({ key, id });
      issues.get(key).fields.status = id === '31' ? DONE : IN_PROGRESS;
    },
  };

  const store = createMemoryStore();
  const engine = createGuard({
    store, policy: JIRA_POLICY, reasonsFor,
    executeVerified: createJiraExecutor(jira, { now: () => new Date(time.now) }),
    now: () => time.now,
  });
  const panel = createApprovalService({
    engine,
    canApprove: async (accountId) => admins.includes(accountId),
    isSiteAdmin: async (accountId) => siteAdmins.includes(accountId),
  });

  return {
    store, engine, panel, jira, log, time, issues,
    addIssue(key, { priority = 'Medium', links = [], fixVersions = [] } = {}) {
      issues.set(key, {
        key, fields: { priority: { name: priority }, issuetype: { name: 'Bug' }, status: IN_PROGRESS, issuelinks: links, fixVersions },
      });
    },
    statusOf: (key) => issues.get(key).fields.status.name,
    move: (key, toStatus, accountId = 'sam', extra = {}) => transitionAction(
      { issueKey: key, toStatus, ...extra }, { accountId }, { guard: engine.guard, readIssue: jira.readIssue, now: new Date(time.now) },
    ),
    comment: (key, comment, accountId = 'sam') => addCommentAction({ issueKey: key, comment }, { accountId }, { guard: engine.guard }),
  };
}

export const blocking = (key) => ({
  type: { outward: 'blocks' }, outwardIssue: { key, fields: { issuetype: { name: 'Task' }, status: IN_PROGRESS } },
});
