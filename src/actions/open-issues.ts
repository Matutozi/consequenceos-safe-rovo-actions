// The "summarise open issues" read action, as plain TypeScript with no Forge
// imports, so it can be unit tested. src/index.ts wraps it with the Forge
// Jira client.
//
// The action only fetches the open issues. Rovo writes the summary from the
// list this returns.

export const MAX_ISSUES = 50;

// Jira search fields we ask for, and the only ones we pass on to Rovo.
export const FIELDS = ['summary', 'status', 'priority', 'assignee', 'issuetype', 'updated'] as const;

// Project keys start with a letter and contain only letters, digits and
// underscores. Checking this also means the key can be put into JQL safely.
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,49}$/;

export function parseProjectKey(input: unknown): string {
  const key = typeof input === 'string' ? input.trim().toUpperCase() : '';
  if (!PROJECT_KEY.test(key)) {
    throw new InputError('projectKey must be a Jira project key, for example SAFE.');
  }
  return key;
}

export function openIssuesJql(projectKey: string): string {
  return `project = "${projectKey}" AND statusCategory != Done ORDER BY priority DESC, updated DESC`;
}

export class InputError extends Error {}

// The parts of a Jira search response we read. Everything is optional,
// because we don't trust the shape of data from outside.
export interface JiraSearchResponse {
  issues?: Array<{
    key?: string;
    fields?: {
      summary?: string;
      status?: { name?: string };
      priority?: { name?: string };
      assignee?: { displayName?: string } | null;
      issuetype?: { name?: string };
      updated?: string;
    };
  }>;
  isLast?: boolean;
  nextPageToken?: string;
}

export interface OpenIssue {
  key: string;
  summary: string;
  status: string | null;
  priority: string | null;
  assignee: string | null;
  type: string | null;
  updated: string | null;
}

export interface OpenIssuesResult {
  status: 'ok';
  projectKey: string;
  count: number;
  moreNotShown: boolean;
  issues: OpenIssue[];
}

export function toResult(projectKey: string, response: JiraSearchResponse): OpenIssuesResult {
  const issues = (response.issues ?? [])
    .filter((issue) => typeof issue.key === 'string')
    .slice(0, MAX_ISSUES)
    .map((issue) => {
      const f = issue.fields ?? {};
      return {
        key: issue.key as string,
        summary: f.summary ?? '',
        status: f.status?.name ?? null,
        priority: f.priority?.name ?? null,
        assignee: f.assignee?.displayName ?? null,
        type: f.issuetype?.name ?? null,
        updated: f.updated ?? null,
      };
    });
  const moreNotShown = Boolean(response.nextPageToken) || response.isLast === false;
  return { status: 'ok', projectKey, count: issues.length, moreNotShown, issues };
}
