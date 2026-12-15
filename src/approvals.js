import { requireIssueKey } from './validation.js';

// The approval panel's backend. It decides who may see the buttons and
// names the approver from Forge context, never from anything the browser
// sends. The engine refuses self-approval again on its own.

export function approvalView(approval, viewerAccountId, canApprove) {
  const args = approval.arguments ?? {};
  const isRequester = Boolean(viewerAccountId) && approval.requestedBy === viewerAccountId;
  return {
    id: approval.id,
    tool: approval.tool,
    issueKey: approval.issueKey ?? null,
    toStatus: typeof args.toStatus === 'string' ? args.toStatus : null,
    comment: typeof args.comment === 'string' ? args.comment : null,
    requestedBy: approval.requestedBy ?? null,
    context: args.context ?? null,
    reasons: approval.reasons ?? [],
    rule: approval.rule,
    status: approval.status,
    expiresAt: approval.expiresAt ?? null,
    validUntil: approval.validUntil ?? null,
    decidedBy: approval.decidedBy ?? null,
    isRequester,
    canDecide: approval.status === 'pending' && canApprove && !isRequester,
    canRun: approval.status === 'approved' && (canApprove || isRequester),
  };
}

function requireAccount(accountId) {
  if (typeof accountId !== 'string' || !accountId.trim()) throw new Error('Sign in to Jira to review approvals.');
  return accountId;
}

function requireApprovalId(id) {
  if (typeof id !== 'string' || !/^apr_[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error('approval ID must look like apr_...');
  return id;
}

// engine is createGuard(...); canApprove(accountId, issueKey) asks Jira
// whether this person administers the issue's project; isSiteAdmin(accountId)
// whether they administer Jira.
export function createApprovalService({ engine, canApprove, isSiteAdmin = async () => false }) {
  async function permittedFor(accountId, issueKey) {
    if (!issueKey) return false;
    try {
      return Boolean(await canApprove(accountId, issueKey));
    } catch {
      return false; // if Jira can't confirm the permission, nobody gets the buttons
    }
  }

  return {
    async list({ issueKey } = {}, accountId) {
      const viewer = requireAccount(accountId);
      const only = issueKey ? requireIssueKey(issueKey) : null;
      const pending = (await engine.listPending()).filter((a) => !only || a.issueKey === only);
      const permission = new Map();
      const views = [];
      for (const approval of pending) {
        if (!permission.has(approval.issueKey)) permission.set(approval.issueKey, await permittedFor(viewer, approval.issueKey));
        views.push(approvalView(approval, viewer, permission.get(approval.issueKey)));
      }
      return views;
    },

    async decide({ approvalId, decision } = {}, accountId) {
      const viewer = requireAccount(accountId);
      if (decision !== 'approve' && decision !== 'reject') throw new Error('decision must be approve or reject');
      const approval = await engine.getApproval(requireApprovalId(approvalId));
      const view = approvalView(approval, viewer, await permittedFor(viewer, approval.issueKey));
      if (view.isRequester) throw new Error('You asked for this action, so someone else must approve it.');
      if (approval.status !== 'pending') throw new Error(`This request is already ${approval.status}.`);
      if (!view.canDecide) throw new Error('Only project administrators can decide on this request.');
      return approvalView(await engine.decide(approval.id, decision, viewer), viewer, true);
    },

    async run({ approvalId } = {}, accountId) {
      const viewer = requireAccount(accountId);
      const approval = await engine.getApproval(requireApprovalId(approvalId));
      const view = approvalView(approval, viewer, await permittedFor(viewer, approval.issueKey));
      if (!view.canRun) {
        throw new Error(approval.status === 'approved'
          ? 'Only the requester or a project administrator can run this action.'
          : `This request is ${approval.status}, so it cannot run.`);
      }
      // The exact approved arguments go through the guard again: it uses the
      // approval, issues the receipt, and the executor checks the issue
      // hasn't changed since the approver looked at it.
      return engine.guard(approval.tool, approval.arguments);
    },

    // On an issue, its history is shown to anyone viewing the issue; the
    // issue key comes from Forge context, not the browser. The whole site's
    // log is for Jira administrators.
    async audit({ issueKey } = {}, accountId) {
      const viewer = requireAccount(accountId);
      if (issueKey) return engine.auditLog({ issueKey: requireIssueKey(issueKey), limit: 50 });
      let admin = false;
      try {
        admin = Boolean(await isSiteAdmin(viewer));
      } catch {
        admin = false;
      }
      if (!admin) throw new Error('Only Jira administrators can see the audit log for the whole site.');
      return engine.auditLog({ limit: 100 });
    },
  };
}
