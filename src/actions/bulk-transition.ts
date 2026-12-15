// The "bulk-transition" action (move several issues to one status), as plain
// TypeScript with no Forge imports. src/index.ts wraps it with Jira calls.

import { InputError } from './open-issues';

export const MAX_ISSUES = 25;

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/;

// Rovo action inputs can only be text, so the keys arrive as one string such
// as "SAFE-1, SAFE-2 SAFE-3". They are upper-cased, de-duplicated and sorted,
// so the same set of issues always gives the same arguments, and the same hash.
export function parseIssueKeys(input: unknown): string[] {
  const raw = typeof input === 'string' ? input : '';
  const keys = [...new Set(raw.split(/[\s,;]+/).filter(Boolean).map((k) => k.toUpperCase()))];
  if (keys.length === 0) throw new InputError('issueKeys must list at least one issue key, for example "SAFE-1, SAFE-2".');
  const bad = keys.filter((k) => !ISSUE_KEY.test(k));
  if (bad.length) throw new InputError(`These are not Jira issue keys: ${bad.join(', ')}.`);
  if (keys.length > MAX_ISSUES) throw new InputError(`At most ${MAX_ISSUES} issues can be moved at once.`);
  return keys.sort(compareKeys);
}

// SAFE-2 before SAFE-10: by project, then by number.
function compareKeys(a: string, b: string): number {
  const [pa = '', na = '0'] = a.split(/-(?=\d+$)/);
  const [pb = '', nb = '0'] = b.split(/-(?=\d+$)/);
  return pa === pb ? Number(na) - Number(nb) : pa < pb ? -1 : 1;
}

export function parseToStatus(input: unknown): string {
  const status = typeof input === 'string' ? input.trim().replace(/\s+/g, ' ') : '';
  if (!status || status.length > 60) throw new InputError('toStatus must be a status name, for example "Done".');
  return status;
}

// The parts of Jira's "get transitions" response we read.
export interface JiraTransition {
  id?: string;
  name?: string;
  to?: { name?: string };
}

// The transition that ends in the wanted status (by status name, or by the
// transition's own name), compared without case. null if there is none.
export function pickTransition(transitions: JiraTransition[] | undefined, toStatus: string): string | null {
  const want = toStatus.toLowerCase();
  const list = (transitions ?? []).filter((t) => typeof t.id === 'string');
  const match =
    list.find((t) => t.to?.name?.toLowerCase() === want) ?? list.find((t) => t.name?.toLowerCase() === want);
  return match?.id ?? null;
}

export type IssueOutcome = { issueKey: string; moved: true } | { issueKey: string; moved: false; reason: string };

export interface MoveResult {
  status: 'moved' | 'partly_moved' | 'not_moved';
  toStatus: string;
  moved: string[];
  notMoved: Array<{ issueKey: string; reason: string }>;
}

export function toMoveResult(toStatus: string, outcomes: IssueOutcome[]): MoveResult {
  const moved = outcomes.filter((o) => o.moved).map((o) => o.issueKey);
  const notMoved = outcomes.flatMap((o) => (o.moved ? [] : [{ issueKey: o.issueKey, reason: o.reason }]));
  const status = notMoved.length === 0 ? 'moved' : moved.length === 0 ? 'not_moved' : 'partly_moved';
  return { status, toStatus, moved, notMoved };
}

// The comment the app adds to each affected issue when a move is held, in
// Atlassian Document Format (Jira's rich-text JSON).
export function heldComment(summary: string, reasons: string[], pageUrl: string) {
  const text = (t: string) => ({ type: 'text', text: t });
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'paragraph',
        content: [
          text('ConsequenceOS Guard is holding an agent action that includes this issue: '),
          { type: 'text', text: summary, marks: [{ type: 'strong' }] },
          text('. '),
          text(reasons.join(' ')),
        ],
      },
      {
        type: 'paragraph',
        content: [
          text('Nothing has changed yet. A Jira administrator can approve or reject it on '),
          { type: 'text', text: 'Agent approvals', marks: [{ type: 'link', attrs: { href: pageUrl } }] },
          text('.'),
        ],
      },
    ],
  };
}
