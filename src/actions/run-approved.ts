// The "run-approved-request" action: run a request a person has approved,
// without the user retyping it. Plain TypeScript; src/index.ts wraps it.
//
// It does not run anything itself. It rebuilds the original action's input
// from the arguments that were approved, and src/index.ts sends that through
// the original action's handler. So the request passes the same gate again:
// Jira is read afresh, the call is scored again, and the approval is used up
// atomically (or the call is held again if its score rose).

import { ACTIONS } from '../app-config';
import type { Approval } from '../gate/approvals';
import { canonicalJson } from '../gate/canonical';
import { type Catalog, describeCall } from '../gate/catalog';
import type { JsonObject } from '../gate/types';
import { parseIssueKeys, parseToStatus } from './bulk-transition';
import { parseStories } from './create-stories';
import { InputError, parseProjectKey } from './open-issues';
import { parseVersionName } from './release';
import { parseAssignTo, parsePriority } from './triage';

// The actions a request can be approved for: those that change Jira.
export const REPLAYABLE = [
  ACTIONS.CREATE_STORIES,
  ACTIONS.TRIAGE_ISSUES,
  ACTIONS.BULK_TRANSITION,
  ACTIONS.RELEASE_VERSION,
  ACTIONS.DELETE_ISSUES,
] as const;
export type Replayable = (typeof REPLAYABLE)[number];

export interface Replay {
  action: Replayable;
  payload: Record<string, string>; // the action's input, as Rovo would send it
  summary: string;
}

export interface ChoiceItem {
  number: number;
  summary: string;
  approvedMinutesAgo: number;
  minutesLeftToRun: number | null;
}

export type Choice =
  | { kind: 'run'; approval: Approval }
  | { kind: 'reply'; result: { status: 'nothing_to_run' | 'choose'; message: string; requests?: ChoiceItem[] } };

// Whole minutes between two times, never below 0.
const minutesBetween = (from: number, to: number) => Math.max(0, Math.round((to - from) / 60_000));

// "just now", "1 minute ago", "12 minutes ago". Relative times avoid time
// zones: the function runs on the server and does not know the user's zone,
// so a clock time here would not match the approvals page, which shows the
// browser's local time.
function ago(minutes: number): string {
  if (minutes === 0) return 'just now';
  return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
}

// This person's approved requests that have not run yet, newest first.
// Only the person who asked can run an approval: it is bound to them.
export function runnable(recent: Approval[], actor: string): Approval[] {
  return recent.filter((a) => a.actor === actor && a.status === 'approved').sort((a, b) => b.createdAt - a.createdAt);
}

// Which request to run. With one approved request, that one. With several,
// the user picks by number ("which" is 1 for the newest); without a number
// the agent gets the list to ask with.
export function choose(requests: Approval[], which: unknown, catalog: Catalog, now: number = Date.now()): Choice {
  if (requests.length === 0) {
    return {
      kind: 'reply',
      result: {
        status: 'nothing_to_run',
        message: 'You have no approved request waiting to run. Approvals last 30 minutes, and each one runs once.',
      },
    };
  }
  const text = typeof which === 'string' ? which.trim() : '';
  if (text === '' && requests.length === 1) return { kind: 'run', approval: requests[0]! };
  const n = Number(text);
  if (text !== '' && Number.isInteger(n) && n >= 1 && n <= requests.length) return { kind: 'run', approval: requests[n - 1]! };
  if (text !== '') throw new InputError(`which must be a number from 1 to ${requests.length}.`);
  const items: ChoiceItem[] = requests.map((a, i) => ({
    number: i + 1,
    summary: describeCall(catalog, a.action, a.args),
    approvedMinutesAgo: minutesBetween(a.decidedAt ?? a.createdAt, now),
    minutesLeftToRun: a.useBy === null ? null : minutesBetween(now, a.useBy),
  }));
  // The numbered list is part of the message, so the user sees the same
  // numbers the action accepts, whatever list style the agent would use.
  const lines = items.map((r) => {
    const left = r.minutesLeftToRun === null ? '' : `, ${r.minutesLeftToRun} min left to run it`;
    return `${r.number}. ${r.summary} (approved ${ago(r.approvedMinutesAgo)}${left})`;
  });
  return {
    kind: 'reply',
    result: {
      status: 'choose',
      message: `You have ${requests.length} approved requests:\n${lines.join('\n')}\nWhich one should I run? Reply with its number, for example "run 1".`,
      requests: items,
    },
  };
}

// The original action's input, rebuilt from the approved arguments. Before
// returning it, it is parsed again the way the action will parse it; if that
// does not give back exactly the approved arguments, nothing runs (fail
// closed), rather than running something slightly different.
export function replayOf(approval: Approval, catalog: Catalog): Replay {
  const action = approval.action as Replayable;
  if (!REPLAYABLE.includes(action)) throw new InputError('That request cannot be run this way.');
  const args = approval.args;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const keys = (v: unknown) => (Array.isArray(v) ? v.map(str).join(', ') : '');

  let payload: Record<string, string>;
  let reparsed: JsonObject;
  switch (action) {
    case ACTIONS.BULK_TRANSITION:
      payload = { issueKeys: keys(args.issueKeys), toStatus: str(args.toStatus) };
      reparsed = { issueKeys: parseIssueKeys(payload.issueKeys), toStatus: parseToStatus(payload.toStatus) };
      break;
    case ACTIONS.DELETE_ISSUES:
      payload = { issueKeys: keys(args.issueKeys) };
      reparsed = { issueKeys: parseIssueKeys(payload.issueKeys) };
      break;
    case ACTIONS.TRIAGE_ISSUES:
      payload = { issueKeys: keys(args.issueKeys), priority: str(args.priority), assignTo: str(args.assignTo) };
      reparsed = {
        issueKeys: parseIssueKeys(payload.issueKeys),
        priority: parsePriority(payload.priority),
        assignTo: parseAssignTo(payload.assignTo),
      };
      break;
    case ACTIONS.CREATE_STORIES: {
      const stories = Array.isArray(args.stories) ? args.stories : [];
      const lines = stories.map((s) => {
        const story = (s ?? {}) as { summary?: unknown; description?: unknown };
        return str(story.description) ? `${str(story.summary)} :: ${str(story.description)}` : str(story.summary);
      });
      payload = { projectKey: str(args.projectKey), stories: lines.join('\n') };
      reparsed = { projectKey: parseProjectKey(payload.projectKey), stories: parseStories(payload.stories) as unknown as JsonObject[] };
      break;
    }
    case ACTIONS.RELEASE_VERSION:
      // The action finds the version by name again; its ID must still match,
      // which the gate checks, because the ID is part of the hashed arguments.
      payload = { projectKey: str(args.projectKey), version: str(args.versionName) };
      reparsed = { ...args, projectKey: parseProjectKey(payload.projectKey), versionName: parseVersionName(payload.version) };
      break;
  }
  if (canonicalJson(reparsed) !== canonicalJson(args)) {
    throw new InputError('That approved request could not be rebuilt exactly, so nothing was run. Ask for it again in the original words.');
  }
  return { action, payload, summary: describeCall(catalog, action, args) };
}
