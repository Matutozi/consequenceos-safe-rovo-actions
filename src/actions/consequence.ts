// What a change to some issues could affect, as points on top of an action's
// base score. Plain TypeScript: src/forge/jira.ts reads the facts from Jira,
// this turns them into a score breakdown a person can read.

import type { JsonObject, ScorePart } from '../gate/types';

// The facts about one issue the score looks at.
export interface IssueFacts {
  key: string;
  priority: string | null; // "Highest", "High", ...
  links: number; // linked issues (blocks, relates to, ...)
  subtasks: number;
  watchers: number;
  inActiveSprint: boolean | null; // null: Jira could not say
}

// Points added per issue for what it is connected to.
export const POINTS = {
  highest: 10, // Highest priority
  high: 5, // High priority
  link: 2, // each linked issue
  hasSubtasks: 5, // has subtasks
  activeSprint: 5, // in a sprint the team is working on now
  watched: 3, // watched by WATCHED_BY people or more
} as const;

export const WATCHED_BY = 3;

// The parts of a Jira issue response we read (GET /issue/{key}).
interface JiraIssue {
  key?: unknown;
  fields?: {
    priority?: { name?: unknown } | null;
    issuelinks?: unknown;
    subtasks?: unknown;
    watches?: { watchCount?: unknown } | null;
  };
}

export const FACT_FIELDS = ['priority', 'issuelinks', 'subtasks', 'watches'];

export function issueFactsFrom(issue: JiraIssue, inSprint: Set<string> | null): IssueFacts | null {
  if (typeof issue?.key !== 'string') return null;
  const f = issue.fields ?? {};
  const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  const watchers = f.watches?.watchCount;
  return {
    key: issue.key,
    priority: typeof f.priority?.name === 'string' ? f.priority.name : null,
    links: count(f.issuelinks),
    subtasks: count(f.subtasks),
    watchers: typeof watchers === 'number' && Number.isFinite(watchers) ? watchers : 0,
    inActiveSprint: inSprint === null ? null : inSprint.has(issue.key),
  };
}

// Turns the facts into score lines, one per kind, totalled over the issues.
export function contextParts(issues: IssueFacts[]): ScorePart[] {
  const sum = (fn: (i: IssueFacts) => number) => issues.reduce((n, i) => n + fn(i), 0);
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  const highest = sum((i) => (i.priority === 'Highest' ? 1 : 0));
  const high = sum((i) => (i.priority === 'High' ? 1 : 0));
  const links = sum((i) => i.links);
  const withSubtasks = sum((i) => (i.subtasks > 0 ? 1 : 0));
  const inSprint = sum((i) => (i.inActiveSprint ? 1 : 0));
  const watched = sum((i) => (i.watchers >= WATCHED_BY ? 1 : 0));

  const parts: ScorePart[] = [];
  if (highest) parts.push({ label: `${plural(highest, 'issue')} with Highest priority`, points: highest * POINTS.highest });
  if (high) parts.push({ label: `${plural(high, 'issue')} with High priority`, points: high * POINTS.high });
  if (links) parts.push({ label: plural(links, 'linked issue'), points: links * POINTS.link });
  if (withSubtasks) parts.push({ label: `${plural(withSubtasks, 'issue')} with subtasks`, points: withSubtasks * POINTS.hasSubtasks });
  if (inSprint) parts.push({ label: `${plural(inSprint, 'issue')} in an active sprint`, points: inSprint * POINTS.activeSprint });
  if (watched) parts.push({ label: `${plural(watched, 'issue')} watched by ${WATCHED_BY}+ people`, points: watched * POINTS.watched });
  if (issues.some((i) => i.inActiveSprint === null)) parts.push({ label: 'Sprint data unavailable', points: 0 });
  return parts;
}

// Reads the facts back out of an ActionCall's facts, and checks there is
// one for every issue key in the call. Throws otherwise, so the decider
// denies rather than scoring what it can't see (fail closed).
export function factsForKeys(facts: JsonObject | undefined, keys: string[]): IssueFacts[] {
  const list = facts?.issues;
  if (!Array.isArray(list)) throw new Error('No facts about the issues.');
  const byKey = new Map<string, IssueFacts>();
  for (const item of list as unknown as IssueFacts[]) if (typeof item?.key === 'string') byKey.set(item.key, item);
  return keys.map((key) => {
    const found = byKey.get(key);
    if (!found) throw new Error(`No facts about ${key}.`);
    return found;
  });
}

export function total(parts: ScorePart[]): number {
  return Math.min(100, parts.reduce((n, p) => n + p.points, 0));
}
