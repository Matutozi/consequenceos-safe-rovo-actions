import { ApprovalError, createApprovals } from './approvals.js';
import { createAudit, OUTCOMES } from './audit.js';
import { paramsHash } from './canonical.js';
import { ACTIONS, evaluate } from './policy.js';
import { createReceipts } from './receipts.js';

// createGuard puts change control in front of a Jira executor:
//
//   policy -> (allow | approved) -> signed receipt -> executor verifies and uses it -> Jira
//          -> ask                -> held for a person, nothing runs
//          -> deny               -> refused, nothing runs
//
// executeVerified(tool, args) is the only code that changes Jira. It is
// called only after the receipt for exactly this call has been verified and
// used, inside run().
export function createGuard({ store, policy, executeVerified, reasonsFor = () => [], now = () => Date.now() }) {
  const approvals = createApprovals(store);
  const receipts = createReceipts(store);
  const audit = createAudit(store);

  // run executes one call that holds a receipt. Kept separate from the
  // decision so the executor can't be reached without one.
  async function run(token, tool, args) {
    const hash = paramsHash(tool, args);
    const claims = await receipts.verifyAndUse(token, { tool, hash }, now());
    return { claims, message: await executeVerified(tool, args) };
  }

  async function guard(tool, args) {
    const at = now();
    const hash = paramsHash(tool, args);
    const decision = evaluate(policy, tool, args);
    const reasons = reasonsFor(tool, args);
    const base = { tool, issueKey: args.issueKey ?? null, rule: decision.rule, reasons };

    if (decision.action === ACTIONS.DENY) {
      await audit.record({ tool, args, outcome: OUTCOMES.DENIED, rule: decision.rule }, at);
      return { ...base, status: 'blocked', message: `Refused by policy rule "${decision.rule}".` };
    }

    let approvalId = null;
    let approvedBy = null;
    if (decision.action === ACTIONS.ASK) {
      let gated;
      try {
        gated = await approvals.gate({
          tool, args, hash, rule: decision.rule, reasons, requestedBy: args.requestedBy, issueKey: args.issueKey,
        }, at);
      } catch (error) {
        if (error instanceof ApprovalError) return { ...base, status: 'blocked', message: error.message };
        throw error;
      }
      const { state, approval } = gated;
      if (state === 'pending') {
        if (gated.created) {
          await audit.record({ tool, args, outcome: OUTCOMES.HELD, rule: decision.rule, approvalId: approval.id }, at);
        }
        return {
          ...base,
          status: 'approval_pending',
          approvalID: approval.id,
          expiresAt: approval.expiresAt,
          message: `Approval pending: a project administrator other than the requester must approve this in the `
            + `"ConsequenceOS approvals" panel on ${args.issueKey}. Nothing has changed yet.`,
        };
      }
      if (state === 'rejected') {
        return {
          ...base, status: 'blocked', approvalID: approval.id,
          message: 'Rejected: an approver declined this exact change. Do not retry it; tell the user it was declined.',
        };
      }
      approvalId = approval.id;
      approvedBy = approval.decidedBy;
    }

    const { token, claims } = await receipts.issue({
      tool, hash, decision: decision.action === ACTIONS.ASK ? 'approved' : 'allowed', rule: decision.rule, approvalId,
    }, at);
    try {
      const { message } = await run(token, tool, args);
      await audit.record({
        tool, args, outcome: OUTCOMES.EXECUTED, rule: decision.rule, approvalId, receiptId: claims.id, by: approvedBy,
      }, now());
      return { ...base, status: 'executed', receiptID: claims.id, ...(approvalId ? { approvalID: approvalId } : {}), message };
    } catch (error) {
      await audit.record({
        tool, args, outcome: OUTCOMES.REFUSED, rule: decision.rule, approvalId, receiptId: claims.id, by: approvedBy,
        detail: error.message,
      }, now());
      return { ...base, status: 'blocked', receiptID: claims.id, message: `Not executed: ${error.message}` };
    }
  }

  async function decide(id, decision, approver) {
    const at = now();
    const decided = await approvals.decide(id, decision, approver, at);
    await audit.record({
      tool: decided.tool, args: decided.arguments,
      outcome: decision === 'approve' ? OUTCOMES.APPROVED : OUTCOMES.DECLINED,
      rule: decided.rule, approvalId: id, by: approver,
    }, at);
    return decided;
  }

  return {
    guard,
    run,
    decide,
    getApproval: (id) => approvals.get(id, now()),
    listPending: () => approvals.listPending(now()),
    auditLog: (options) => audit.recent(options),
  };
}
