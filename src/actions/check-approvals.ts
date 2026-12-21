// The "check-approvals" action: what happened to recent held requests, in
// words the agent can pass on. Plain TypeScript; src/index.ts wraps it.

import { type Approval, DECIDE_WITHIN_MS } from '../gate/approvals';
import { type Catalog, describeCall } from '../gate/catalog';
import { ago, span } from './time-words';

export type RequestState = 'waiting_for_approval' | 'approved_ready_to_run' | 'rejected' | 'already_ran' | 'expired';

export interface RequestStatus {
  summary: string;
  state: RequestState;
  explanation: string;
  score: number | null;
  asked: string; // for example "12 minutes ago"; no clock times, see time-words.ts
  ownRequest: boolean;
  selfApproved: boolean;
}

export interface ApprovalsResult {
  status: 'ok';
  showing: 'your requests' | 'all requests';
  count: number;
  requests: RequestStatus[];
  approvalPage?: string;
}

function stateOf(a: Approval, now: number): { state: RequestState; explanation: string } {
  switch (a.status) {
    case 'pending':
      return {
        state: 'waiting_for_approval',
        explanation: `Waiting for a Jira administrator to approve or reject it. If nobody decides in the next ${span(a.decideBy - now)}, it expires.`,
      };
    case 'approved': {
      const minutes = Math.max(1, Math.floor(((a.useBy ?? now) - now) / 60_000));
      return {
        state: 'approved_ready_to_run',
        explanation: `Approved. Say "run my approved request" within ${minutes} minutes and it will run once.`,
      };
    }
    case 'rejected':
      return {
        state: 'rejected',
        explanation: `Rejected. The same request will be refused for another ${span((a.decidedAt ?? now) + DECIDE_WITHIN_MS - now)}.`,
      };
    case 'used':
      return { state: 'already_ran', explanation: 'Approved and already run. Running it again needs a new approval.' };
    default:
      return {
        state: 'expired',
        explanation: 'Expired: nobody decided in time, or the approval was not used within 30 minutes. Ask again to start a new request.',
      };
  }
}

// Non-admins see only their own requests; Jira administrators see everyone's.
// With issueKeys, only requests that touch one of those issues.
export function toApprovalsResult(
  recent: Approval[],
  options: { viewer: string; isAdmin: boolean; catalog: Catalog; now: number; issueKeys: string[] },
): ApprovalsResult {
  const { viewer, isAdmin, catalog, now, issueKeys } = options;
  const touches = (a: Approval) =>
    issueKeys.length === 0 || (Array.isArray(a.args.issueKeys) && a.args.issueKeys.some((k) => issueKeys.includes(String(k))));
  const requests = recent
    .filter((a) => (isAdmin || a.actor === viewer) && touches(a))
    .map((a) => ({
      summary: describeCall(catalog, a.action, a.args),
      ...stateOf(a, now),
      score: a.score,
      asked: ago(now - a.createdAt),
      ownRequest: a.actor === viewer,
      selfApproved: a.selfApproved,
    }));
  return { status: 'ok', showing: isAdmin ? 'all requests' : 'your requests', count: requests.length, requests };
}
