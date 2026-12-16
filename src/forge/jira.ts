import api, { getAppContext, route } from '@forge/api';
import { type IssueOutcome, type JiraTransition, pickTransition } from '../actions/bulk-transition';
import { FACT_FIELDS, type IssueFacts, issueFactsFrom } from '../actions/consequence';
import {
  findVersion,
  type JiraVersion,
  RELEASE_FIELDS,
  type ReleaseIssue,
  releaseIssueFrom,
  today,
  type VersionRef,
} from '../actions/release';
import { type AssignTo, assigneeBody, type Priority } from '../actions/triage';
import { bulkCreateBody, type CreateResult, pickStoryType, type Story, toCreateResult } from '../actions/create-stories';

// Jira calls for the actions. Everything that touches an issue is done AS
// THE USER (asUser), so an agent can never do more than the person it acts
// for, and Jira's own permissions apply to every issue key it names. Only
// the site address is read as the app.

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

// The facts the consequence score needs, read as the user, so only issues
// they can see count. `missing` lists keys that don't exist or that the
// user can't see; the caller refuses the whole call then.
export async function getIssueFacts(issueKeys: string[]): Promise<{ facts: IssueFacts[]; missing: string[] }> {
  const fields = FACT_FIELDS.join(',');
  const responses = await Promise.all(
    issueKeys.map((key) =>
      api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=${fields}`, { headers: { Accept: 'application/json' } }),
    ),
  );
  const found: Array<Record<string, unknown>> = [];
  const missing: string[] = [];
  for (const [i, response] of responses.entries()) {
    if (response.ok) found.push((await response.json()) as Record<string, unknown>);
    else if (response.status === 404) missing.push(issueKeys[i] as string);
    else throw new Error(`Jira could not read ${issueKeys[i]} (HTTP ${response.status})`);
  }
  const inSprint = await issuesInActiveSprints(found.map((issue) => String(issue.key)));
  const facts = found.map((issue) => issueFactsFrom(issue, inSprint)).filter((f): f is IssueFacts => f !== null);
  return { facts, missing };
}

// Which of these issues are in an open sprint, or null if Jira can't say
// (for example a site or project without sprints).
async function issuesInActiveSprints(keys: string[]): Promise<Set<string> | null> {
  if (keys.length === 0) return new Set();
  // The keys were checked against a strict pattern (parseIssueKeys).
  const query = new URLSearchParams({
    jql: `issuekey in (${keys.join(', ')}) AND sprint in openSprints()`,
    fields: 'summary',
    maxResults: String(keys.length),
  });
  const response = await api.asUser().requestJira(route`/rest/api/3/search/jql?${query}`, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { issues?: Array<{ key?: unknown }> };
  return new Set((body.issues ?? []).map((i) => i.key).filter((k): k is string => typeof k === 'string'));
}

// The project's story issue type, as the user: null if the project doesn't
// exist or they can't see it; throws if it has no Story or Task type.
export async function storyTypeFor(projectKey: string): Promise<string | null> {
  const response = await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}`, { headers: { Accept: 'application/json' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Jira could not read project ${projectKey} (HTTP ${response.status})`);
  const project = (await response.json()) as { issueTypes?: Array<{ id?: unknown; name?: unknown; subtask?: unknown }> };
  const typeId = pickStoryType(project.issueTypes);
  if (!typeId) throw new Error(`Project ${projectKey} has no Story or Task issue type`);
  return typeId;
}

// Create the stories in one request, as the user.
export async function createStoriesInJira(projectKey: string, issueTypeId: string, stories: Story[]): Promise<CreateResult> {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/bulk`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(bulkCreateBody(projectKey, issueTypeId, stories)),
  });
  // 201: some or all were created; 400: none were. Both bodies list errors.
  if (response.status !== 201 && response.status !== 400) {
    const reason = `Jira refused to create them (HTTP ${response.status}).`;
    return { status: 'not_created', projectKey, created: [], notCreated: stories.map((s) => ({ summary: s.summary, reason })) };
  }
  return toCreateResult(projectKey, stories, await response.json());
}

// Triage one issue, as the user: priority first, then owner. Reports the
// first step Jira refuses.
export async function triageIssue(
  issueKey: string,
  priority: Priority | null,
  assignTo: AssignTo | null,
  actor: string,
): Promise<IssueOutcome> {
  if (priority) {
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}`, {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify({ fields: { priority: { name: priority } } }),
    });
    if (!response.ok) return { issueKey, ok: false, reason: `Jira refused the priority change (HTTP ${response.status}).` };
  }
  if (assignTo) {
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/assignee`, {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify(assigneeBody(assignTo, actor)),
    });
    if (!response.ok) {
      const done = priority ? ' The priority was changed.' : '';
      return { issueKey, ok: false, reason: `Jira refused the new owner (HTTP ${response.status}).${done}` };
    }
  }
  return { issueKey, ok: true };
}

export const MAX_RELEASE_ISSUES = 100;

// A version and the issues in it, as the user. null if the project or the
// version doesn't exist or they can't see it. tooMany: the version has more
// issues than the agent reads, so it won't judge (or release) it.
export async function getVersion(
  projectKey: string,
  versionName: string,
): Promise<{ version: VersionRef; issues: ReleaseIssue[]; tooMany: boolean } | null> {
  const list = await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}/versions`, {
    headers: { Accept: 'application/json' },
  });
  if (list.status === 404) return null;
  if (!list.ok) throw new Error(`Jira could not list versions (HTTP ${list.status})`);
  const version = findVersion((await list.json()) as JiraVersion[], versionName);
  if (!version) return null;

  // The version ID is Jira's own number, and the project key was checked
  // against a strict pattern, so the JQL can't be changed by the agent.
  const query = new URLSearchParams({
    jql: `project = "${projectKey}" AND fixVersion = ${Number(version.id)} ORDER BY priority DESC`,
    fields: RELEASE_FIELDS.join(','),
    maxResults: String(MAX_RELEASE_ISSUES),
  });
  const search = await api.asUser().requestJira(route`/rest/api/3/search/jql?${query}`, { headers: { Accept: 'application/json' } });
  if (!search.ok) throw new Error(`Jira could not list the version's issues (HTTP ${search.status})`);
  const body = (await search.json()) as { issues?: unknown[]; isLast?: unknown; nextPageToken?: unknown };
  const issues = (body.issues ?? []).map((hit) => releaseIssueFrom(hit as never)).filter((i): i is ReleaseIssue => i !== null);
  const tooMany = body.isLast === false || typeof body.nextPageToken === 'string';
  return { version, issues, tooMany };
}

// Mark a version released today, as the user. Unfinished issues stay in it.
export async function releaseInJira(versionId: string): Promise<{ ok: true; releaseDate: string } | { ok: false; reason: string }> {
  const releaseDate = today(Date.now());
  const response = await api.asUser().requestJira(route`/rest/api/3/version/${versionId}`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ released: true, releaseDate }),
  });
  if (response.ok) return { ok: true, releaseDate };
  const reason =
    response.status === 403
      ? 'Releasing needs the Administer Projects permission, which you do not have here.'
      : `Jira refused to release it (HTTP ${response.status}).`;
  return { ok: false, reason };
}

// Move one issue. Never throws for a Jira refusal: it reports why instead.
export async function moveIssue(issueKey: string, toStatus: string): Promise<IssueOutcome> {
  const list = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
    headers: { Accept: 'application/json' },
  });
  if (!list.ok) return { issueKey, ok: false, reason: `Jira could not read it (HTTP ${list.status}).` };
  const { transitions } = (await list.json()) as { transitions?: JiraTransition[] };
  const transitionId = pickTransition(transitions, toStatus);
  if (!transitionId) return { issueKey, ok: false, reason: `It cannot be moved to "${toStatus}" from its current status.` };

  const done = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ transition: { id: transitionId } }),
  });
  return done.ok ? { issueKey, ok: true } : { issueKey, ok: false, reason: `Jira refused the move (HTTP ${done.status}).` };
}

// Delete one issue, as the user, so Jira checks their "Delete issues"
// permission. deleteSubtasks is never set: Jira then refuses an issue that
// has subtasks (HTTP 400) instead of deleting more than was asked for.
export async function deleteIssue(issueKey: string): Promise<IssueOutcome> {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}`, { method: 'DELETE' });
  if (response.status === 204) return { issueKey, ok: true };
  const reason: Record<number, string> = {
    400: 'It has subtasks, and this action never deletes subtasks.',
    403: 'You do not have permission to delete it.',
    404: 'It does not exist, or you cannot see it.',
  };
  return { issueKey, ok: false, reason: reason[response.status] ?? `Jira refused to delete it (HTTP ${response.status}).` };
}

// Returns true if the comment was added. A failed notice never changes the
// decision: the action stays held either way. Posted as the user, so nobody
// can make the app comment on an issue they can't see or comment on.
export async function addComment(issueKey: string, body: unknown): Promise<boolean> {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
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
