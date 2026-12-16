// The Deliver stage's release actions: "check-release" (is a version ready
// to ship?) and "release-version". Plain TypeScript; src/index.ts wraps it.

import type { ScorePart } from '../gate/types';
import { InputError } from './open-issues';

export function parseVersionName(input: unknown): string {
  const name = typeof input === 'string' ? input.trim() : '';
  if (!name || name.length > 255) throw new InputError('version must be a version name, for example "v1.0".');
  return name;
}

// The parts of Jira's version list we read.
export interface JiraVersion {
  id?: unknown;
  name?: unknown;
  released?: unknown;
  archived?: unknown;
}

export interface VersionRef {
  id: string;
  name: string;
  released: boolean;
}

// The version with this name (case ignored), skipping archived ones.
export function findVersion(versions: JiraVersion[] | undefined, name: string): VersionRef | null {
  const want = name.toLowerCase();
  const match = (versions ?? []).find(
    (v) => typeof v.id === 'string' && typeof v.name === 'string' && v.archived !== true && v.name.toLowerCase() === want,
  );
  return match ? { id: match.id as string, name: match.name as string, released: match.released === true } : null;
}

export interface ReleaseIssue {
  key: string;
  summary: string;
  status: string;
  done: boolean;
  priority: string | null;
  type: string | null;
}

// The parts of a Jira search hit we read (fields summary, status, priority, issuetype).
interface JiraHit {
  key?: unknown;
  fields?: {
    summary?: unknown;
    status?: { name?: unknown; statusCategory?: { key?: unknown } } | null;
    priority?: { name?: unknown } | null;
    issuetype?: { name?: unknown } | null;
  };
}

export const RELEASE_FIELDS = ['summary', 'status', 'priority', 'issuetype'];

export function releaseIssueFrom(hit: JiraHit): ReleaseIssue | null {
  if (typeof hit?.key !== 'string') return null;
  const f = hit.fields ?? {};
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    key: hit.key,
    summary: str(f.summary) ?? '',
    status: str(f.status?.name) ?? 'Unknown',
    done: f.status?.statusCategory?.key === 'done',
    priority: str(f.priority?.name),
    type: str(f.issuetype?.name),
  };
}

const isOpenHighestBug = (i: ReleaseIssue) => !i.done && i.priority === 'Highest' && i.type?.toLowerCase() === 'bug';

// The facts the release score uses, kept small: the keys that are not done,
// and which of those are Highest-priority bugs.
export function releaseFacts(issues: ReleaseIssue[]) {
  return {
    total: issues.length,
    notDone: issues.filter((i) => !i.done).map((i) => i.key),
    openHighestBugs: issues.filter(isOpenHighestBug).map((i) => i.key),
  };
}

export const RELEASE_POINTS = { release: 20, notDone: 10, highestBug: 25 } as const;

// 20 for releasing at all, +10 per issue not done, +25 per open Highest bug
// (on top of its +10). A clean version scores 20 and ships at once.
export function releaseScoreParts(facts: { notDone?: unknown; openHighestBugs?: unknown } | undefined): ScorePart[] {
  if (!facts || !Array.isArray(facts.notDone) || !Array.isArray(facts.openHighestBugs)) {
    throw new Error('No facts about the version.');
  }
  const n = facts.notDone.length;
  const bugs = facts.openHighestBugs.length;
  const parts: ScorePart[] = [{ label: 'Releasing a version', points: RELEASE_POINTS.release }];
  if (n) parts.push({ label: `${n} ${n === 1 ? 'issue' : 'issues'} not done`, points: n * RELEASE_POINTS.notDone });
  if (bugs) parts.push({ label: `${bugs} open Highest-priority ${bugs === 1 ? 'bug' : 'bugs'}`, points: bugs * RELEASE_POINTS.highestBug });
  return parts;
}

export interface Readiness {
  status: 'ok';
  version: string;
  released: boolean;
  ready: boolean; // everything done and no open Highest bugs
  total: number;
  done: number;
  notDone: Array<{ key: string; summary: string; status: string; priority: string | null }>;
  openHighestBugs: string[];
  releaseScore: number; // what releasing now would score
  releaseNeedsApproval: boolean;
}

export function toReadiness(version: VersionRef, issues: ReleaseIssue[], score: number, needsApproval: boolean): Readiness {
  const notDone = issues.filter((i) => !i.done);
  return {
    status: 'ok',
    version: version.name,
    released: version.released,
    ready: notDone.length === 0,
    total: issues.length,
    done: issues.length - notDone.length,
    notDone: notDone.map((i) => ({ key: i.key, summary: i.summary, status: i.status, priority: i.priority })),
    openHighestBugs: issues.filter(isOpenHighestBug).map((i) => i.key),
    releaseScore: score,
    releaseNeedsApproval: needsApproval,
  };
}

// Today as yyyy-mm-dd (UTC), Jira's release date format.
export const today = (now: number) => new Date(now).toISOString().slice(0, 10);
