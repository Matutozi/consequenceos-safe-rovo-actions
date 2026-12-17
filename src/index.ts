import api, { route } from '@forge/api';
import { heldComment, parseIssueKeys, parseToStatus, toMoveResult } from './actions/bulk-transition';
import { toApprovalsResult } from './actions/check-approvals';
import { parseStories } from './actions/create-stories';
import { toDeleteResult } from './actions/delete-issues';
import { choose, type Replayable, replayOf, runnable } from './actions/run-approved';
import { parseVersionName, releaseFacts, toReadiness } from './actions/release';
import { parseAssignTo, parsePriority, toTriageResult } from './actions/triage';
import { FIELDS, InputError, MAX_ISSUES, openIssuesJql, parseProjectKey, toResult } from './actions/open-issues';
import { ACTIONS, CATALOG, POLICY } from './app-config';
import {
  addComment,
  approvalPageUrl,
  createStoriesInJira,
  deleteIssue,
  getIssueFacts,
  moveIssue,
  getVersion,
  MAX_RELEASE_ISSUES,
  releaseInJira,
  storyTypeFor,
  triageIssue,
} from './forge/jira';
import { approvals, decider, isJiraAdmin } from './forge/wiring';
import { makeActionCall } from './gate/canonical';
import { describeCall, findAction, scoreCall } from './gate/catalog';
import { evaluate } from './gate/policy';
import { IdentityError, resolveActor } from './gate/identity';
import type { Decision, JsonObject, JsonValue } from './gate/types';

// Forge function handlers. They hold the Forge-specific code; the logic they
// call lives in plain modules under src/actions, src/gate and src/approval-page.

export { handler as approvalsResolver } from './forge/approval-resolver';

interface ActionPayload {
  projectKey?: unknown;
  issueKeys?: unknown;
  toStatus?: unknown;
  context?: unknown;
  [key: string]: unknown;
}

interface ActionReply {
  status: 'error' | 'denied' | 'needs_approval';
  message: string;
  approvalPage?: string;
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
    return handleError(e);
  }
}

// Rovo action "bulk-transition" (actionVerb UPDATE): move issues to a status.
// A move with a consequence score above ASK_ABOVE_SCORE (more than 5 issues)
// waits for a person's approval.
export async function bulkTransition(payload: ActionPayload, invocation?: unknown): Promise<unknown> {
  try {
    const issueKeys = parseIssueKeys(payload?.issueKeys);
    const toStatus = parseToStatus(payload?.toStatus);
    const actor = resolveActor(payload?.context, invocation);

    const facts = await factsOrRefusal(issueKeys);
    if ('refusal' in facts) return facts.refusal;

    const args = { issueKeys, toStatus };
    const decision = await decider.decide(makeActionCall(actor, ACTIONS.BULK_TRANSITION, args, facts.value));
    logDecision(ACTIONS.BULK_TRANSITION, decision);
    if (decision.verdict === 'ask') return held(decision, issueKeys, describeCall(CATALOG, ACTIONS.BULK_TRANSITION, args));
    if (decision.verdict !== 'allow') return notAllowed(decision);

    // Allowed: run it now, once. One at a time, so a failure stops nothing
    // else and each issue's outcome is reported.
    const outcomes = [];
    for (const issueKey of issueKeys) outcomes.push(await moveIssue(issueKey, toStatus));
    const result = toMoveResult(toStatus, outcomes);
    console.log(`bulk-transition: moved=${result.moved.length} notMoved=${result.notMoved.length}`);
    return result;
  } catch (e) {
    return handleError(e);
  }
}

// Rovo action "delete-issues" (actionVerb DELETE): delete issues for good.
// Irreversible, so the policy always holds it for a person's approval.
export async function deleteIssues(payload: ActionPayload, invocation?: unknown): Promise<unknown> {
  try {
    const issueKeys = parseIssueKeys(payload?.issueKeys);
    const actor = resolveActor(payload?.context, invocation);

    const facts = await factsOrRefusal(issueKeys);
    if ('refusal' in facts) return facts.refusal;

    const args = { issueKeys };
    const decision = await decider.decide(makeActionCall(actor, ACTIONS.DELETE_ISSUES, args, facts.value));
    logDecision(ACTIONS.DELETE_ISSUES, decision);
    if (decision.verdict === 'ask') return held(decision, issueKeys, describeCall(CATALOG, ACTIONS.DELETE_ISSUES, args));
    if (decision.verdict !== 'allow') return notAllowed(decision);

    const outcomes = [];
    for (const issueKey of issueKeys) outcomes.push(await deleteIssue(issueKey));
    const result = toDeleteResult(outcomes);
    console.log(`delete-issues: deleted=${result.deleted.length} notDeleted=${result.notDeleted.length}`);
    return result;
  } catch (e) {
    return handleError(e);
  }
}

// Rovo action "create-stories" (actionVerb CREATE), for the Planner agent:
// create stories in a project. Over 10 stories waits for approval.
export async function createStories(payload: ActionPayload, invocation?: unknown): Promise<unknown> {
  try {
    const projectKey = parseProjectKey(payload?.projectKey);
    const stories = parseStories(payload?.stories);
    const actor = resolveActor(payload?.context, invocation);

    const issueTypeId = await storyTypeFor(projectKey);
    if (!issueTypeId) return reply('error', `Project ${projectKey} doesn't exist, or you can't see it. Nothing was created.`);

    const args = { projectKey, stories: stories as unknown as JsonValue };
    const decision = await decider.decide(makeActionCall(actor, ACTIONS.CREATE_STORIES, args));
    logDecision(ACTIONS.CREATE_STORIES, decision);
    // Held: there are no issues yet to comment on, so the reply carries the link.
    if (decision.verdict === 'ask') return held(decision, [], describeCall(CATALOG, ACTIONS.CREATE_STORIES, args));
    if (decision.verdict !== 'allow') return notAllowed(decision);

    const result = await createStoriesInJira(projectKey, issueTypeId, stories);
    console.log(`create-stories: created=${result.created.length} notCreated=${result.notCreated.length}`);
    return result;
  } catch (e) {
    return handleError(e);
  }
}

// Rovo action "triage-issues" (actionVerb UPDATE): set priority and/or owner.
// Owners are limited to the requester, unassigned or the project default.
export async function triageIssues(payload: ActionPayload, invocation?: unknown): Promise<unknown> {
  try {
    const issueKeys = parseIssueKeys(payload?.issueKeys);
    const priority = parsePriority(payload?.priority);
    const assignTo = parseAssignTo(payload?.assignTo);
    if (!priority && !assignTo) return reply('error', 'Say what to change: a priority, an owner (me, unassigned, default), or both.');
    const actor = resolveActor(payload?.context, invocation);

    const facts = await factsOrRefusal(issueKeys);
    if ('refusal' in facts) return facts.refusal;

    const args = { issueKeys, priority, assignTo };
    const decision = await decider.decide(makeActionCall(actor, ACTIONS.TRIAGE_ISSUES, args, facts.value));
    logDecision(ACTIONS.TRIAGE_ISSUES, decision);
    if (decision.verdict === 'ask') return held(decision, issueKeys, describeCall(CATALOG, ACTIONS.TRIAGE_ISSUES, args));
    if (decision.verdict !== 'allow') return notAllowed(decision);

    const outcomes = [];
    for (const issueKey of issueKeys) outcomes.push(await triageIssue(issueKey, priority, assignTo, actor));
    const result = toTriageResult(priority, assignTo, outcomes);
    console.log(`triage-issues: changed=${result.changed.length} notChanged=${result.notChanged.length}`);
    return result;
  } catch (e) {
    return handleError(e);
  }
}

// Rovo action "check-release" (actionVerb GET): is a version ready to ship?
// Also says what releasing it now would score, and whether that would wait
// for approval.
export async function checkRelease(payload: ActionPayload, invocation?: unknown): Promise<unknown> {
  try {
    const projectKey = parseProjectKey(payload?.projectKey);
    const versionName = parseVersionName(payload?.version);
    const actor = resolveActor(payload?.context, invocation);

    const decision = await decider.decide(makeActionCall(actor, ACTIONS.CHECK_RELEASE, { projectKey, versionName }));
    logDecision(ACTIONS.CHECK_RELEASE, decision);
    if (decision.verdict !== 'allow') return notAllowed(decision);

    const found = await getVersion(projectKey, versionName);
    if (!found) return reply('error', `There is no version "${versionName}" in ${projectKey}, or you can't see it.`);
    const facts = releaseFacts(found.issues);
    const spec = findAction(CATALOG, ACTIONS.RELEASE_VERSION);
    if (!spec) throw new Error('release-version is missing from the catalog');
    const releaseArgs = { projectKey, versionId: found.version.id, versionName: found.version.name };
    const { total: score } = scoreCall(spec, releaseArgs, facts);
    const preview = evaluate(POLICY, { action: ACTIONS.RELEASE_VERSION, level: spec.level, score, args: releaseArgs });
    const readiness = toReadiness(found.version, found.issues, score, preview.verdict !== 'allow');
    return found.tooMany ? { ...readiness, moreNotShown: true, note: `Only the first ${MAX_RELEASE_ISSUES} issues were read.` } : readiness;
  } catch (e) {
    return handleError(e);
  }
}

// Rovo action "release-version" (actionVerb UPDATE): mark a version released.
// Scored by what is not done in it; open Highest-priority bugs score most.
export async function releaseVersion(payload: ActionPayload, invocation?: unknown): Promise<unknown> {
  try {
    const projectKey = parseProjectKey(payload?.projectKey);
    const versionName = parseVersionName(payload?.version);
    const actor = resolveActor(payload?.context, invocation);

    const found = await getVersion(projectKey, versionName);
    if (!found) return reply('error', `There is no version "${versionName}" in ${projectKey}, or you can't see it. Nothing was released.`);
    if (found.version.released) return reply('error', `${found.version.name} is already released. Nothing was done.`);
    // Fail closed: the agent won't release what it hasn't fully read.
    if (found.tooMany) {
      return reply('error', `${found.version.name} has more than ${MAX_RELEASE_ISSUES} issues; release it in Jira. Nothing was done.`);
    }

    const args = { projectKey, versionId: found.version.id, versionName: found.version.name };
    const facts = releaseFacts(found.issues);
    const decision = await decider.decide(makeActionCall(actor, ACTIONS.RELEASE_VERSION, args, facts as unknown as JsonObject));
    logDecision(ACTIONS.RELEASE_VERSION, decision);
    if (decision.verdict === 'ask') return held(decision, [], describeCall(CATALOG, ACTIONS.RELEASE_VERSION, args));
    if (decision.verdict !== 'allow') return notAllowed(decision);

    const done = await releaseInJira(found.version.id);
    console.log(`release-version: released=${done.ok}`);
    if (!done.ok) return reply('error', `${found.version.name} was not released: ${done.reason}`);
    return {
      status: 'released',
      version: found.version.name,
      releaseDate: done.releaseDate,
      notDoneLeftInVersion: facts.notDone,
    };
  } catch (e) {
    return handleError(e);
  }
}

// Rovo action "check-approvals" (actionVerb GET): what happened to recent
// held requests. People see their own; Jira administrators see everyone's.
export async function checkApprovals(payload: ActionPayload, invocation?: unknown): Promise<unknown> {
  try {
    const filter = payload?.issueKeys;
    const issueKeys = typeof filter === 'string' && filter.trim() !== '' ? parseIssueKeys(filter) : [];
    const actor = resolveActor(payload?.context, invocation);

    const decision = await decider.decide(makeActionCall(actor, ACTIONS.CHECK_APPROVALS, { issueKeys }));
    logDecision(ACTIONS.CHECK_APPROVALS, decision);
    if (decision.verdict !== 'allow') return notAllowed(decision);

    const [recent, isAdmin] = await Promise.all([approvals.listRecent(), isJiraAdmin().catch(() => false)]);
    const result = toApprovalsResult(recent, { viewer: actor, isAdmin, catalog: CATALOG, now: Date.now(), issueKeys });
    try {
      result.approvalPage = await approvalPageUrl();
    } catch {
      // The answer is still useful without the link.
    }
    return result;
  } catch (e) {
    return handleError(e);
  }
}

// Rovo action "run-approved-request" (actionVerb TRIGGER): run a request a
// person approved, without the user retyping it. The approved arguments go
// back through the original action's handler, so the gate checks the call
// again and uses up the approval; this function decides nothing itself.
export async function runApprovedRequest(payload: ActionPayload, invocation?: unknown): Promise<unknown> {
  try {
    const actor = resolveActor(payload?.context, invocation);
    const choice = choose(runnable(await approvals.listRecent(), actor), payload?.which, CATALOG);
    if (choice.kind === 'reply') return choice.result;

    const replay = replayOf(choice.approval, CATALOG);
    console.log(`run-approved-request: replaying action=${replay.action}`);
    const result = await REPLAY_HANDLERS[replay.action]({ ...replay.payload, context: payload?.context }, invocation);
    return { ranApprovedRequest: replay.summary, result };
  } catch (e) {
    return handleError(e);
  }
}

const REPLAY_HANDLERS: Record<Replayable, (payload: ActionPayload, invocation?: unknown) => Promise<unknown>> = {
  [ACTIONS.CREATE_STORIES]: createStories,
  [ACTIONS.TRIAGE_ISSUES]: triageIssues,
  [ACTIONS.BULK_TRANSITION]: bulkTransition,
  [ACTIONS.RELEASE_VERSION]: releaseVersion,
  [ACTIONS.DELETE_ISSUES]: deleteIssues,
};

// What the gate needs to score a call on these issues. If any issue doesn't
// exist or the user can't see it, nothing is done: the gate won't score,
// and the agent won't touch, what nobody can see.
async function factsOrRefusal(issueKeys: string[]): Promise<{ value: JsonObject } | { refusal: ActionReply }> {
  const { facts, missing } = await getIssueFacts(issueKeys);
  if (missing.length > 0) {
    return { refusal: reply('error', `These issues don't exist, or you can't see them: ${missing.join(', ')}. Nothing was done.`) };
  }
  return { value: { issues: facts as unknown as JsonValue } };
}

// The call waits for approval. The reply carries a link to the Agent
// approvals page; the first time, each affected issue also gets a comment so
// people watching those issues know. Links are never logged.
async function held(decision: Decision, issueKeys: string[], summary: string): Promise<ActionReply> {
  const base = notAllowed(decision);
  let pageUrl: string;
  try {
    pageUrl = await approvalPageUrl();
  } catch (e) {
    console.warn('Could not work out the approval page address:', (e as Error).name);
    return { ...base, message: `${base.message} A Jira administrator can approve it on the Agent approvals page (Apps menu).` };
  }
  if (decision.newRequest) {
    const body = heldComment(summary, decision.reasons, pageUrl);
    for (const issueKey of issueKeys) {
      try {
        await addComment(issueKey, body);
      } catch (e) {
        console.warn('Adding the held-action comment failed:', (e as Error).name);
      }
    }
  }
  return {
    ...base,
    message: `${base.message} A Jira administrator can approve it at ${pageUrl}. Once it is approved, say "run my approved request" within 30 minutes.`,
    approvalPage: pageUrl,
  };
}

function handleError(e: unknown): ActionReply {
  if (e instanceof InputError) return reply('error', e.message);
  if (e instanceof IdentityError) {
    console.warn('Identity check failed:', e.message); // the reason only, never account IDs
    return reply('denied', `Nothing was done: ${e.message}`);
  }
  // Anything else propagates. Forge's docs say an uncaught asUser()
  // authorisation error is what prompts the user to grant the app access,
  // so swallowing it here would hide that prompt.
  throw e;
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
