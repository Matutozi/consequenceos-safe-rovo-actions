import api, { route } from '@forge/api';
import ResolverModule from '@forge/resolver';
import { addCommentAction, reasonsFor, TOOLS, transitionAction } from './actions.js';
import { createApprovalService } from './approvals.js';
import { createGuard } from './engine/guard.js';
import { JIRA_POLICY } from './engine/jira-policy.js';
import { ISSUE_FIELDS } from './jira-context.js';
import { createJiraExecutor } from './jira-executor.js';
import { createKvsStore } from './kvs-store.js';

async function jiraError(response, operation) {
  if (response.ok) return;
  const body = await response.text();
  throw new Error(`${operation} failed with Jira HTTP ${response.status}: ${body.slice(0, 500)}`);
}

async function jiraJSON(response, operation) {
  await jiraError(response, operation);
  return response.json();
}

// Jira, called with the app's own authority. The facts policy decides on
// and the facts the executor re-checks come from the same reader.
const jira = {
  async readIssue(issueKey) {
    const [issueResponse, transitionsResponse] = await Promise.all([
      api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=${ISSUE_FIELDS}`, {
        headers: { Accept: 'application/json' },
      }),
      api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
        headers: { Accept: 'application/json' },
      }),
    ]);
    const issue = await jiraJSON(issueResponse, `Reading ${issueKey}`);
    const { transitions } = await jiraJSON(transitionsResponse, `Reading transitions for ${issueKey}`);
    return { issue, transitions };
  },

  async addComment(issueKey, text) {
    const response = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
      }),
    });
    await jiraError(response, 'Adding the comment');
  },

  async transition(issueKey, transitionId) {
    const response = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ transition: { id: transitionId } }),
    });
    await jiraError(response, `Moving ${issueKey}`);
  },
};

// Everything the engine stores lives in this installation's Forge storage.
const engine = createGuard({
  store: createKvsStore(),
  policy: JIRA_POLICY,
  executeVerified: createJiraExecutor(jira),
  reasonsFor,
});

function unavailable(tool, error) {
  return { status: 'unavailable', tool, message: `Nothing was changed: ${error.message}` };
}

// --- Rovo actions and MCP tools ---

export async function addJiraComment(payload, context) {
  try {
    return await addCommentAction(payload, context, { guard: engine.guard });
  } catch (error) {
    return unavailable(TOOLS.ADD_COMMENT, error);
  }
}

export async function transitionJiraIssue(payload, context) {
  try {
    return await transitionAction(payload, context, { guard: engine.guard, readIssue: jira.readIssue });
  } catch (error) {
    return unavailable(TOOLS.TRANSITION, error);
  }
}

// --- the approval panel and approval queue ---

async function hasPermission(projectKey, permissions) {
  const path = projectKey
    ? route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=${permissions}`
    : route`/rest/api/3/mypermissions?permissions=${permissions}`;
  const response = await api.asUser().requestJira(path, { headers: { Accept: 'application/json' } });
  const { permissions: granted } = await jiraJSON(response, 'Checking permission');
  return permissions.split(',').some((p) => granted?.[p]?.havePermission === true);
}

// Project administrators of the issue's project, and Jira administrators,
// may approve. Asked as the viewer, so Jira answers for that person.
const approvals = createApprovalService({
  engine,
  canApprove: (_accountId, issueKey) => hasPermission(issueKey.split('-')[0], 'ADMINISTER_PROJECTS,ADMINISTER'),
  isSiteAdmin: () => hasPermission(null, 'ADMINISTER'),
});

function safely(fn) {
  return async ({ payload, context }) => {
    try {
      return { ok: true, data: await fn(payload ?? {}, context ?? {}) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  };
}

// The issue key comes from Forge context on the issue panel, never from
// the browser; on the global page there is no issue.
const issueFrom = (context) => context.extension?.issue?.key ?? null;

// The package is CommonJS: bundlers hand over the class, plain Node the module.
const Resolver = ResolverModule.default ?? ResolverModule;
const resolver = new Resolver();
resolver.define('listApprovals', safely((_p, context) => approvals.list({ issueKey: issueFrom(context) }, context.accountId)));
resolver.define('decideApproval', safely((payload, context) => approvals.decide(payload, context.accountId)));
resolver.define('runApproved', safely((payload, context) => approvals.run(payload, context.accountId)));
resolver.define('auditLog', safely((_p, context) => approvals.audit({ issueKey: issueFrom(context) }, context.accountId)));

export const approvalsResolver = resolver.getDefinitions();
