import api, { getAppContext, route } from '@forge/api';
import { type IssueOutcome, type JiraTransition, pickTransition } from '../actions/bulk-transition';

// Jira calls for the actions. Changes are made AS THE USER (asUser), so an
// agent can never do more than the person it acts for. Notices are posted
// AS THE APP (asApp), so it is clear they come from ConsequenceOS Guard.

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

// Move one issue. Never throws for a Jira refusal: it reports why instead.
export async function moveIssue(issueKey: string, toStatus: string): Promise<IssueOutcome> {
  const list = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
    headers: { Accept: 'application/json' },
  });
  if (!list.ok) return { issueKey, moved: false, reason: `Jira could not read it (HTTP ${list.status}).` };
  const { transitions } = (await list.json()) as { transitions?: JiraTransition[] };
  const transitionId = pickTransition(transitions, toStatus);
  if (!transitionId) return { issueKey, moved: false, reason: `It cannot be moved to "${toStatus}" from its current status.` };

  const done = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ transition: { id: transitionId } }),
  });
  return done.ok ? { issueKey, moved: true } : { issueKey, moved: false, reason: `Jira refused the move (HTTP ${done.status}).` };
}

// Returns true if the comment was added. A failed notice never changes the
// decision: the action stays held either way.
export async function addComment(issueKey: string, body: unknown): Promise<boolean> {
  const response = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ body }),
  });
  if (!response.ok) console.warn('Adding the held-action comment failed with HTTP', response.status);
  return response.ok;
}

// The Agent approvals page: /jira/apps/{appId}/{environmentId} on this site.
export async function approvalPageUrl(): Promise<string> {
  const response = await api.asApp().requestJira(route`/rest/api/3/serverInfo`, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Jira serverInfo failed with HTTP ${response.status}`);
  const { baseUrl } = (await response.json()) as { baseUrl?: string };
  if (!baseUrl) throw new Error('Jira did not return the site address');
  const app = getAppContext();
  return `${baseUrl.replace(/\/$/, '')}/jira/apps/${app.appAri.appId}/${app.environmentAri.environmentId}`;
}
