import { type Approval, ApprovalError, type Approvals } from '../gate/approvals';
import { canonicalJson } from '../gate/canonical';
import { type Catalog, findAction } from '../gate/catalog';
import type { JsonObject, Level } from '../gate/types';

// The approval page's backend, as plain TypeScript. The Forge resolver
// (src/forge/approval-resolver.ts) passes in who is looking (from Forge's
// context, never from the browser) and how to check they may approve.
//
// Who may approve: Jira administrators. Self-approval is allowed and
// recorded as such (the user's decisions for judging with one account).

export class PageError extends Error {}

export interface RequestView {
  id: string;
  action: string;
  summary: string; // the call in plain words
  args: JsonObject; // the exact arguments, as approved
  argsHash: string;
  requestedBy: string;
  isOwnRequest: boolean;
  reasons: string[];
  rule: string | null;
  level: Level | null;
  score: number | null;
  createdAt: number;
  decideBy: number;
  status: Approval['status'];
  decidedBy: string | null;
  selfApproved: boolean;
  useBy: number | null;
}

export interface PageData {
  viewer: string;
  canDecide: boolean;
  requests: RequestView[];
}

const APPROVAL_ID = /^apr_[A-Za-z0-9_-]{1,64}$/;

export function createApprovalPage(options: {
  approvals: Approvals;
  catalog: Catalog;
  // Asks Jira whether this person is a Jira administrator.
  isApprover: (accountId: string) => Promise<boolean>;
}) {
  const { approvals, catalog } = options;

  // If Jira can't confirm the permission, the answer is no (fail closed).
  async function canDecide(viewer: string): Promise<boolean> {
    try {
      return (await options.isApprover(viewer)) === true;
    } catch {
      return false;
    }
  }

  function view(a: Approval, viewer: string): RequestView {
    let summary: string;
    try {
      summary = findAction(catalog, a.action)?.describe?.(a.args) ?? `${a.action} ${canonicalJson(a.args)}`;
    } catch {
      summary = `${a.action} ${canonicalJson(a.args)}`;
    }
    return {
      id: a.id,
      action: a.action,
      summary,
      args: a.args,
      argsHash: a.argsHash,
      requestedBy: a.actor,
      isOwnRequest: a.actor === viewer,
      reasons: a.reasons,
      rule: a.rule,
      level: a.level,
      score: a.score,
      createdAt: a.createdAt,
      decideBy: a.decideBy,
      status: a.status,
      decidedBy: a.decidedBy,
      selfApproved: a.selfApproved,
      useBy: a.useBy,
    };
  }

  return {
    async load(viewerInput: unknown): Promise<PageData> {
      const viewer = requireViewer(viewerInput);
      const [allowed, pending] = await Promise.all([canDecide(viewer), approvals.listPending()]);
      return { viewer, canDecide: allowed, requests: pending.map((a) => view(a, viewer)) };
    },

    async decide(viewerInput: unknown, input: unknown): Promise<{ request: RequestView; message: string }> {
      const viewer = requireViewer(viewerInput);
      const { id, decision } = (input ?? {}) as { id?: unknown; decision?: unknown };
      if (typeof id !== 'string' || !APPROVAL_ID.test(id)) throw new PageError('That is not a valid approval ID.');
      if (decision !== 'approve' && decision !== 'reject') throw new PageError('Choose approve or reject.');
      if (!(await canDecide(viewer))) throw new PageError('Only Jira administrators can approve or reject agent actions.');

      try {
        const decided = view(await approvals.decide(id, decision, viewer), viewer);
        const message =
          decision === 'reject'
            ? 'Rejected. The agent will be told no if it asks again.'
            : `Approved${decided.selfApproved ? ' (your own request, recorded as self-approved)' : ''}. ` +
              'Ask the agent again with the same request within 30 minutes and it will run once.';
        return { request: decided, message };
      } catch (error) {
        if (error instanceof ApprovalError) throw new PageError(error.message);
        throw error;
      }
    },
  };
}

function requireViewer(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') throw new PageError('Sign in to Jira to review agent actions.');
  return value;
}
