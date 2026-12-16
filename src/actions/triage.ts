// The Triage stage's "triage-issues" action: set issues' priority and/or
// owner. Plain TypeScript; src/index.ts wraps it with Jira calls.

import { type IssueOutcome, splitOutcomes } from './bulk-transition';
import { InputError } from './open-issues';

export const PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'] as const;
export type Priority = (typeof PRIORITIES)[number];

// Who to assign to. "me" is the person the agent acts for; nobody else can
// be named, so the app needs no permission to look people up.
export type AssignTo = 'me' | 'unassigned' | 'default';

export function parsePriority(input: unknown): Priority | null {
  if (input === undefined || input === null || (typeof input === 'string' && input.trim() === '')) return null;
  const want = typeof input === 'string' ? input.trim().toLowerCase() : '';
  const found = PRIORITIES.find((p) => p.toLowerCase() === want);
  if (!found) throw new InputError(`priority must be one of ${PRIORITIES.join(', ')}.`);
  return found;
}

const ASSIGN_WORDS: Record<string, AssignTo> = {
  me: 'me',
  myself: 'me',
  unassigned: 'unassigned',
  unassign: 'unassigned',
  nobody: 'unassigned',
  none: 'unassigned',
  default: 'default',
  'project default': 'default',
  automatic: 'default',
};

export function parseAssignTo(input: unknown): AssignTo | null {
  if (input === undefined || input === null || (typeof input === 'string' && input.trim() === '')) return null;
  const found = typeof input === 'string' ? ASSIGN_WORDS[input.trim().toLowerCase().replace(/\s+/g, ' ')] : undefined;
  if (!found) throw new InputError('assignTo must be "me", "unassigned" or "default" (the project default assignee).');
  return found;
}

// The body of PUT /issue/{key}/assignee for each choice. "-1" asks Jira for
// the project's default assignee; null leaves the issue unassigned.
export function assigneeBody(assignTo: AssignTo, actor: string): { accountId: string | null } {
  if (assignTo === 'me') return { accountId: actor };
  return { accountId: assignTo === 'default' ? '-1' : null };
}

export interface TriageResult {
  status: 'triaged' | 'partly_triaged' | 'not_triaged';
  priority: Priority | null;
  assignTo: AssignTo | null;
  changed: string[];
  notChanged: Array<{ issueKey: string; reason: string }>;
}

export function toTriageResult(priority: Priority | null, assignTo: AssignTo | null, outcomes: IssueOutcome[]): TriageResult {
  const { done: changed, failed: notChanged } = splitOutcomes(outcomes);
  const status = notChanged.length === 0 ? 'triaged' : changed.length === 0 ? 'not_triaged' : 'partly_triaged';
  return { status, priority, assignTo, changed, notChanged };
}

export function describeTriage(priority: unknown, assignTo: unknown): string {
  const owner: Record<string, string> = { me: 'assign to the requester', unassigned: 'unassign', default: 'assign to the project default' };
  const parts = [
    typeof priority === 'string' ? `set priority ${priority}` : null,
    typeof assignTo === 'string' ? (owner[assignTo] ?? `assign to ${assignTo}`) : null,
  ].filter(Boolean);
  return parts.join(' and ') || 'no change';
}
