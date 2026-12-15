import type { Catalog } from './gate/catalog';
import type { Policy } from './gate/policy';
import type { JsonObject } from './gate/types';

// This app's actions and policy, as plain data. Change the policy here.

export const ACTIONS = {
  SUMMARISE_OPEN_ISSUES: 'summarise-open-issues',
  BULK_TRANSITION: 'bulk-transition',
  DELETE_ISSUES: 'delete-issues',
} as const;

// A reversible change with a consequence score above this needs a person's
// approval. Anything irreversible always does.
export const ASK_ABOVE_SCORE = 50;

const issueCount = (args: JsonObject): number => {
  if (!Array.isArray(args.issueKeys)) throw new Error('issueKeys must be a list');
  return args.issueKeys.length;
};

const keyList = (args: JsonObject): string => (Array.isArray(args.issueKeys) ? args.issueKeys.map(String).join(', ') : '');

const issues = (n: number) => `${n} issue${n === 1 ? '' : 's'}`;

// Each action's level and consequence score (0-100). issueKeys arrive sorted
// and unique (parseIssueKeys), so the same set of issues always has the same
// hash and the same score.
export const CATALOG: Catalog = {
  [ACTIONS.SUMMARISE_OPEN_ISSUES]: {
    level: 'read',
    score: () => 0,
    describe: (args) => `Summarise the open issues in ${String(args.projectKey)}`,
  },
  // 10 per issue moved: up to 5 issues stays at or under 50.
  [ACTIONS.BULK_TRANSITION]: {
    level: 'reversible',
    score: (args) => Math.min(100, issueCount(args) * 10),
    describe: (args) => `Move ${issues(issueCount(args))} to ${String(args.toStatus)}: ${keyList(args)}`,
  },
  // Deleted issues can't be restored: 50 to start, plus 10 per issue.
  [ACTIONS.DELETE_ISSUES]: {
    level: 'irreversible',
    score: (args) => Math.min(100, 50 + issueCount(args) * 10),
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
