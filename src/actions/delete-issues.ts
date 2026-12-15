// The "delete-issues" action, as plain TypeScript. Deleting is irreversible,
// so the policy always holds it for a person's approval. The issue keys are
// read with parseIssueKeys (bulk-transition.ts): same checks, same sorting.

import { type IssueOutcome, splitOutcomes } from './bulk-transition';

export interface DeleteResult {
  status: 'deleted' | 'partly_deleted' | 'not_deleted';
  deleted: string[];
  notDeleted: Array<{ issueKey: string; reason: string }>;
}

export function toDeleteResult(outcomes: IssueOutcome[]): DeleteResult {
  const { done: deleted, failed: notDeleted } = splitOutcomes(outcomes);
  const status = notDeleted.length === 0 ? 'deleted' : deleted.length === 0 ? 'not_deleted' : 'partly_deleted';
  return { status, deleted, notDeleted };
}
