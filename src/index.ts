import api, { route } from '@forge/api';
import { FIELDS, InputError, MAX_ISSUES, openIssuesJql, parseProjectKey, toResult } from './actions/open-issues';
import { ACTIONS } from './app-config';
import { decider } from './forge/wiring';
import { makeActionCall } from './gate/canonical';
import { IdentityError, resolveActor } from './gate/identity';
import type { Decision } from './gate/types';

// Forge function handlers. They hold the Forge-specific code; the logic they
// call lives in plain modules under src/actions, src/gate and src/approval-page.

export { handler as approvalsResolver } from './forge/approval-resolver';

interface ActionPayload {
  projectKey?: unknown;
  context?: unknown;
  [key: string]: unknown;
}

interface ActionReply {
  status: 'error' | 'denied' | 'needs_approval';
  message: string;
}

// Rovo action "summarise-open-issues" (actionVerb GET).
// `invocation` is Forge's own context for this call (it holds `principal`).
export async function summariseOpenIssues(payload: ActionPayload, invocation?: unknown): Promise<unknown> {
  try {
    const projectKey = parseProjectKey(payload?.projectKey);
    const actor = resolveActor(payload?.context, invocation);

    const decision = await decider.decide(makeActionCall(actor, ACTIONS.SUMMARISE_OPEN_ISSUES, { projectKey }));
    logDecision(ACTIONS.SUMMARISE_OPEN_ISSUES, decision);
    if (decision.verdict !== 'allow') return notAllowed(decision);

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
      return reply('error', `Jira could not list the issues in ${projectKey} (HTTP ${response.status}).`);
    }
    return toResult(projectKey, await response.json());
  } catch (e) {
    if (e instanceof InputError) return reply('error', e.message);
    if (e instanceof IdentityError) {
      console.warn('Identity check failed:', e.message); // the reason only, never account IDs
      return reply('denied', `Nothing was done: ${e.message}`);
    }
    // Anything else propagates. Forge's docs say an uncaught asUser()
    // authorisation error is what prompts the user to grant the app access,
    // so swallowing it here would hide that prompt. Nothing has run.
    throw e;
  }
}

// One line per decision: the verdict and the rule, never account IDs,
// arguments or approval links.
function logDecision(action: string, decision: Decision) {
  console.log(`decision: ${decision.verdict} action=${action} rule=${decision.rule ?? 'none'}`);
}

function notAllowed(decision: Decision): ActionReply {
  const why = decision.reasons.join(' ');
  return decision.verdict === 'ask'
    ? reply('needs_approval', `This needs a person's approval first. ${why}`)
    : reply('denied', `Nothing was done: ${why}`);
}

function reply(status: ActionReply['status'], message: string): ActionReply {
  return { status, message };
}
