import { contextParts, factsForKeys, total } from './actions/consequence';
import { releaseScoreParts } from './actions/release';
import { describeTriage } from './actions/triage';
import type { Catalog, ScoreResult } from './gate/catalog';
import type { Policy } from './gate/policy';
import type { JsonObject } from './gate/types';

// This app's actions and policy, as plain data. Change the policy here.

export const ACTIONS = {
  SUMMARISE_OPEN_ISSUES: 'summarise-open-issues',
  BULK_TRANSITION: 'bulk-transition',
  DELETE_ISSUES: 'delete-issues',
  CHECK_APPROVALS: 'check-approvals',
  CREATE_STORIES: 'create-stories',
  TRIAGE_ISSUES: 'triage-issues',
  CHECK_RELEASE: 'check-release',
  RELEASE_VERSION: 'release-version',
} as const;

// A reversible change with a consequence score above this needs a person's
// approval. Anything irreversible always does.
export const ASK_ABOVE_SCORE = 50;

const issueKeysOf = (args: JsonObject): string[] => {
  if (!Array.isArray(args.issueKeys) || !args.issueKeys.every((k) => typeof k === 'string')) {
    throw new Error('issueKeys must be a list of issue keys');
  }
  return args.issueKeys as string[];
};

const issueCount = (args: JsonObject): number => issueKeysOf(args).length;

// The base points for the action, then what the issues are connected to.
function scoreIssues(base: { label: string; points: number }, args: JsonObject, facts?: JsonObject): ScoreResult {
  const parts = [base, ...contextParts(factsForKeys(facts, issueKeysOf(args)))];
  return { total: total(parts), parts };
}

const keyList = (args: JsonObject): string => (Array.isArray(args.issueKeys) ? args.issueKeys.map(String).join(', ') : '');

const issues = (n: number) => `${n} issue${n === 1 ? '' : 's'}`;

// Each action's level and consequence score (0-100). The score is a base
// for the action plus points for what the issues touch: priority, links,
// subtasks, active sprints, watchers (src/actions/consequence.ts). issueKeys
// arrive sorted and unique (parseIssueKeys), so the same set of issues
// always has the same hash.
export const CATALOG: Catalog = {
  [ACTIONS.SUMMARISE_OPEN_ISSUES]: {
    level: 'read',
    score: () => 0,
    describe: (args) => `Summarise the open issues in ${String(args.projectKey)}`,
  },
  // Planner: 5 per story, so up to 10 stories run straight away. New issues
  // can be deleted again, so it is reversible.
  [ACTIONS.CREATE_STORIES]: {
    level: 'reversible',
    score: (args) => {
      if (!Array.isArray(args.stories)) throw new Error('stories must be a list');
      const n = args.stories.length;
      return { total: Math.min(100, n * 5), parts: [{ label: `${n} ${n === 1 ? 'story' : 'stories'} created (5 each)`, points: n * 5 }] };
    },
    describe: (args) => {
      const stories = Array.isArray(args.stories) ? args.stories : [];
      const titles = stories.map((s) => String((s as { summary?: unknown })?.summary ?? '')).filter(Boolean);
      const shown = titles.slice(0, 3).join('; ') + (titles.length > 3 ? `; and ${titles.length - 3} more` : '');
      return `Create ${stories.length} ${stories.length === 1 ? 'story' : 'stories'} in ${String(args.projectKey)}: ${shown}`;
    },
  },
  // Triage: 5 per issue, +10 for each issue raised to Highest (it pulls
  // people off other work), plus what the issues touch.
  [ACTIONS.TRIAGE_ISSUES]: {
    level: 'reversible',
    score: (args, facts) => {
      const keys = issueKeysOf(args);
      const issues = factsForKeys(facts, keys);
      const parts = [{ label: `${issues.length === 1 ? '1 issue' : `${issues.length} issues`} triaged (5 each)`, points: keys.length * 5 }];
      const raised = args.priority === 'Highest' ? issues.filter((i) => i.priority !== 'Highest').length : 0;
      if (raised) parts.push({ label: `${raised === 1 ? '1 issue' : `${raised} issues`} raised to Highest`, points: raised * 10 });
      parts.push(...contextParts(issues));
      return { total: total(parts), parts };
    },
    describe: (args) =>
      `Triage ${issues(issueCount(args))} (${describeTriage(args.priority, args.assignTo)}): ${keyList(args)}`,
  },
  // Deliver: is a version ready? Reads only.
  [ACTIONS.CHECK_RELEASE]: {
    level: 'read',
    score: () => 0,
    describe: (args) => `Check whether ${String(args.versionName)} in ${String(args.projectKey)} is ready to release`,
  },
  // Deliver: release a version. A released version can be unreleased, so it
  // is reversible; shipping unfinished work or open Highest bugs scores high.
  [ACTIONS.RELEASE_VERSION]: {
    level: 'reversible',
    score: (_args, facts) => {
      const parts = releaseScoreParts(facts as { notDone?: unknown; openHighestBugs?: unknown } | undefined);
      return { total: total(parts), parts };
    },
    describe: (args) => `Release ${String(args.versionName)} in ${String(args.projectKey)}`,
  },
  // Reads the app's own approval records; changes nothing.
  [ACTIONS.CHECK_APPROVALS]: {
    level: 'read',
    score: () => 0,
    describe: (args) =>
      Array.isArray(args.issueKeys) && args.issueKeys.length > 0
        ? `Check recent approval requests for ${keyList(args)}`
        : 'Check recent approval requests',
  },
  // 10 per issue moved, plus what they touch.
  [ACTIONS.BULK_TRANSITION]: {
    level: 'reversible',
    score: (args, facts) => {
      const n = issueCount(args);
      return scoreIssues({ label: `${issues(n)} moved (10 each)`, points: n * 10 }, args, facts);
    },
    describe: (args) => `Move ${issues(issueCount(args))} to ${String(args.toStatus)}: ${keyList(args)}`,
  },
  // Deleted issues can't be restored: 50 to start, 10 per issue, plus what
  // they touch.
  [ACTIONS.DELETE_ISSUES]: {
    level: 'irreversible',
    score: (args, facts) => {
      const n = issueCount(args);
      return scoreIssues({ label: `Deleting ${issues(n)} (50 + 10 each)`, points: 50 + n * 10 }, args, facts);
    },
    describe: (args) => `Delete ${issues(issueCount(args))} for good: ${keyList(args)}`,
  },
};

// First match wins; no match means deny. The rules look at the level and the
// consequence score, not at any one action, so a new action is governed by
// what it can do.
export const POLICY: Policy = {
  rules: [
    { name: 'reads-are-allowed', action: '*', level: 'read', verdict: 'allow', reason: 'Reading changes nothing.' },
    {
      name: 'irreversible-needs-approval',
      action: '*',
      level: 'irreversible',
      verdict: 'ask',
      reason: 'This cannot be undone.',
    },
    {
      name: 'low-score-changes-are-allowed',
      action: '*',
      level: 'reversible',
      when: [{ field: 'score', op: 'lte', value: ASK_ABOVE_SCORE }],
      verdict: 'allow',
      reason: `A reversible change with a consequence score of ${ASK_ABOVE_SCORE} or less.`,
    },
    {
      name: 'high-score-changes-need-approval',
      action: '*',
      level: 'reversible',
      when: [{ field: 'score', op: 'gt', value: ASK_ABOVE_SCORE }],
      verdict: 'ask',
      reason: `Its consequence score is above ${ASK_ABOVE_SCORE} out of 100.`,
    },
  ],
};
