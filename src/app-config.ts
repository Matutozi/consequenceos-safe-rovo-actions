import type { Catalog } from './gate/catalog';
import type { Policy } from './gate/policy';

// This app's actions and policy, as plain data. Change the policy here.

export const ACTIONS = {
  SUMMARISE_OPEN_ISSUES: 'summarise-open-issues',
  BULK_TRANSITION: 'bulk-transition',
} as const;

// Above this many issues, a bulk move needs a person's approval.
export const BULK_THRESHOLD = 5;

export const CATALOG: Catalog = {
  [ACTIONS.SUMMARISE_OPEN_ISSUES]: {
    level: 'read',
    score: () => 0,
    describe: (args) => `Summarise the open issues in ${String(args.projectKey)}`,
  },
  // Scored by how many issues it moves. issueKeys arrive sorted and unique
  // (parseIssueKeys), so the same set of issues always has the same hash.
  [ACTIONS.BULK_TRANSITION]: {
    level: 'reversible',
    score(args) {
      if (!Array.isArray(args.issueKeys)) throw new Error('issueKeys must be a list');
      return Math.min(100, args.issueKeys.length * 10);
    },
    describe(args) {
      const keys = Array.isArray(args.issueKeys) ? args.issueKeys.map(String) : [];
      return `Move ${keys.length} issue${keys.length === 1 ? '' : 's'} to ${String(args.toStatus)}: ${keys.join(', ')}`;
    },
  },
};

export const POLICY: Policy = {
  rules: [
    { name: 'reads-are-allowed', action: '*', level: 'read', verdict: 'allow', reason: 'Reading changes nothing.' },
    {
      name: 'small-bulk-moves-are-allowed',
      action: ACTIONS.BULK_TRANSITION,
      when: [{ field: 'args.issueKeys.length', op: 'lte', value: BULK_THRESHOLD }],
      verdict: 'allow',
      reason: `Moves ${BULK_THRESHOLD} issues or fewer.`,
    },
    {
      name: 'big-bulk-moves-need-approval',
      action: ACTIONS.BULK_TRANSITION,
      when: [{ field: 'args.issueKeys.length', op: 'gt', value: BULK_THRESHOLD }],
      verdict: 'ask',
      reason: `Moves more than ${BULK_THRESHOLD} issues at once.`,
    },
    {
      name: 'irreversible-needs-approval',
      action: '*',
      level: 'irreversible',
      verdict: 'ask',
      reason: 'This cannot be undone.',
    },
  ],
};
