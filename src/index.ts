import api, { route } from '@forge/api';
import { FIELDS, InputError, MAX_ISSUES, openIssuesJql, parseProjectKey, toResult } from './actions/open-issues';

// Forge function handlers. They hold the Forge-specific code; the logic they
// call lives in plain modules under src/actions (and later src/gate).

interface ActionPayload {
  projectKey?: unknown;
  [key: string]: unknown;
}

interface ActionError {
  status: 'error';
  message: string;
}

// Rovo action "summarise-open-issues" (actionVerb GET).
export async function summariseOpenIssues(payload: ActionPayload, invocation?: unknown): Promise<unknown> {
  // Temporary: log only the NAMES of the fields Forge passes in, to find
  // where the user's accountId is. Never the values.
  console.log('summarise-open-issues payload keys:', Object.keys(payload ?? {}));
  console.log('summarise-open-issues payload.context keys:', keysOf(payload?.context));
  console.log('summarise-open-issues second argument keys:', keysOf(invocation));

  try {
    const projectKey = parseProjectKey(payload?.projectKey);
    const query = new URLSearchParams({
      jql: openIssuesJql(projectKey),
      fields: FIELDS.join(','),
      maxResults: String(MAX_ISSUES),
    });
    // As the user, so Rovo only sees issues this person can already see.
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql?${query}`, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      console.error('Jira search failed with HTTP', response.status);
      return error(`Jira could not list the issues in ${projectKey} (HTTP ${response.status}).`);
    }
    return toResult(projectKey, await response.json());
  } catch (e) {
    if (e instanceof InputError) return error(e.message);
    // Anything else propagates. Forge's docs say an uncaught asUser()
    // authorisation error is what prompts the user to grant the app access,
    // so swallowing it here would hide that prompt.
    throw e;
  }
}

function keysOf(value: unknown): string[] | string {
  return value && typeof value === 'object' ? Object.keys(value) : typeof value;
}

function error(message: string): ActionError {
  return { status: 'error', message };
}
