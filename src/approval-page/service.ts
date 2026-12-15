import { type Approval, ApprovalError, type Approvals } from '../gate/approvals';
import { type AuditEntry, type AuditLog, type ChainCheck, verifyChain } from '../gate/audit';
import { type Catalog, describeCall } from '../gate/catalog';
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

// The audit section, for approvers only: the result of checking the whole
// chain, and the newest entries.
export interface AuditView {
  check: ChainCheck | null; // null if the log could not be read
  error: string | null;
  recent: AuditEntry[]; // newest first
}

export interface PageData {
  viewer: string;
  canDecide: boolean;
  requests: RequestView[];
  audit: AuditView | null;
}

export const RECENT_AUDIT_ENTRIES = 25;

const APPROVAL_ID = /^apr_[A-Za-z0-9_-]{1,64}$/;

export function createApprovalPage(options: {
  approvals: Approvals;
  catalog: Catalog;
  // Asks Jira whether this person is a Jira administrator.
  isApprover: (accountId: string) => Promise<boolean>;
  audit?: AuditLog;
}) {
  const { approvals, catalog, audit } = options;

  // If Jira can't confirm the permission, the answer is no (fail closed).
  async function canDecide(viewer: string): Promise<boolean> {
    try {
      return (await options.isApprover(viewer)) === true;
    } catch {
      return false;
    }
  }

  function view(a: Approval, viewer: string): RequestView {
    return {
      id: a.id,
      action: a.action,
      summary: describeCall(catalog, a.action, a.args),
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

  async function recordDecision(decided: RequestView, viewer: string): Promise<boolean> {
    if (!audit) return true;
    try {
      await audit.append({
        type: 'approval',
        actor: viewer,
        action: decided.action,
        summary: decided.summary,
        argsHash: decided.argsHash,
        approvalId: decided.id,
        decision: decided.status === 'rejected' ? 'rejected' : 'approved',
        requestedBy: decided.requestedBy,
        selfApproved: decided.selfApproved,
      });
      return true;
    } catch {
      return false;
    }
  }

  return {
    async load(viewerInput: unknown): Promise<PageData> {
      const viewer = requireViewer(viewerInput);
      const [allowed, pending] = await Promise.all([canDecide(viewer), approvals.listPending()]);
      const auditView = allowed && audit ? await readAudit(audit) : null;
      return { viewer, canDecide: allowed, requests: pending.map((a) => view(a, viewer)), audit: auditView };
    },

    async decide(viewerInput: unknown, input: unknown): Promise<{ request: RequestView; message: string }> {
      const viewer = requireViewer(viewerInput);
      const { id, decision } = (input ?? {}) as { id?: unknown; decision?: unknown };
      if (typeof id !== 'string' || !APPROVAL_ID.test(id)) throw new PageError('That is not a valid approval ID.');
      if (decision !== 'approve' && decision !== 'reject') throw new PageError('Choose approve or reject.');
      if (!(await canDecide(viewer))) throw new PageError('Only Jira administrators can approve or reject agent actions.');

      try {
        const decided = view(await approvals.decide(id, decision, viewer), viewer);
        let message =
          decision === 'reject'
            ? 'Rejected. The agent will be told no if it asks again.'
            : `Approved${decided.selfApproved ? ' (your own request, recorded as self-approved)' : ''}. ` +
              'Ask the agent again with the same request within 30 minutes and it will run once.';
        if (!(await recordDecision(decided, viewer))) {
          // The decision stands. The agent's run (or refusal) is still written
          // to the log, with who approved it, before anything happens.
          message += ' The audit log could not record this decision; the run itself will still be recorded.';
        }
        return { request: decided, message };
      } catch (error) {
        if (error instanceof ApprovalError) throw new PageError(error.message);
        throw error;
      }
    },
  };
}

async function readAudit(audit: AuditLog): Promise<AuditView> {
  try {
    const entries = await audit.readAll();
    return { check: verifyChain(entries), error: null, recent: entries.slice(-RECENT_AUDIT_ENTRIES).reverse() };
  } catch {
    return { check: null, error: 'The audit log could not be read, so it was not checked. Try Refresh.', recent: [] };
  }
}

function requireViewer(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') throw new PageError('Sign in to Jira to review agent actions.');
  return value;
}
