import type { Approval, Approvals } from './approvals';
import type { AuditLog } from './audit';
import { argsHash } from './canonical';
import { type Catalog, describeCall, findAction, scoreCall } from './catalog';
import { evaluate, type Policy, validatePolicy } from './policy';
import type { ActionCall, Decider, Decision } from './types';

// The Decider that runs inside the Forge app: catalog, policy, approvals,
// audit log.
//
// Fail closed: any problem while deciding (an unknown action, arguments
// that don't match their hash, a score that can't be worked out, a storage
// error, a bug) gives "deny" with a reason, never "allow".
//
// When the policy says "ask", the call is held until a person approves this
// exact call. An approved call is allowed once: the approval is used up here,
// so the caller must run the action when it gets "allow".
//
// With an audit log, every decision is written to it before it is returned.
// If it can't be written, the answer is "deny": nothing runs unrecorded.

export function createLocalDecider(options: {
  catalog: Catalog;
  policy: Policy;
  approvals?: Approvals;
  audit?: AuditLog;
}): Decider {
  const policy = validatePolicy(options.policy);
  const { catalog, approvals, audit } = options;

  async function decideCall(call: ActionCall): Promise<{ decision: Decision; approval?: Approval }> {
    const base = baseOf(call);
    try {
      const spec = findAction(catalog, call.action);
      if (!spec) return { decision: deny(base, `"${call.action}" is not an action this app knows.`) };

      // The hash must name exactly these arguments, or an approval for one
      // call could be used for another.
      if (argsHash(call.action, call.args) !== call.argsHash) {
        return { decision: deny(base, 'The arguments do not match their hash.') };
      }

      const { total: score, parts: scoreParts } = scoreCall(spec, call.args, call.facts);
      if (!Number.isFinite(score) || score < 0 || score > 100) {
        return { decision: deny(base, `The consequence score ${score} is outside 0-100.`) };
      }

      const result = evaluate(policy, { action: call.action, level: spec.level, score, args: call.args });
      const decision: Decision = {
        verdict: result.verdict,
        rule: result.rule,
        reasons: [result.reason],
        argsHash: call.argsHash,
        level: spec.level,
        score,
        scoreParts,
        approvalId: null,
        newRequest: false,
      };
      if (decision.verdict !== 'ask' || !approvals) return { decision };

      const gated = await approvals.gate(call, decision);
      const { approval } = gated;
      const approvalId = approval.id;
      if (gated.state === 'approved') {
        const reasons = [...decision.reasons, 'A person approved this exact action.'];
        return { decision: { ...decision, verdict: 'allow', approvalId, reasons }, approval };
      }
      if (gated.state === 'rejected') {
        const reasons = [...decision.reasons, 'A person rejected this exact action.'];
        return { decision: { ...decision, verdict: 'deny', approvalId, reasons }, approval };
      }
      // The request's own reasons: they can say more than the policy (for
      // example that the score rose after an earlier approval).
      const reasons = [...approval.reasons, 'Waiting for a person to approve it.'];
      return { decision: { ...decision, approvalId, newRequest: gated.created, reasons }, approval };
    } catch {
      return { decision: deny(base, 'The gate could not check this action, so it is denied.') };
    }
  }

  return {
    async decide(call: ActionCall): Promise<Decision> {
      const { decision, approval } = await decideCall(call);
      if (!audit) return decision;
      const ranOnApproval = decision.verdict === 'allow' && approval !== undefined;
      try {
        await audit.append({
          type: 'decision',
          actor: String(call.actor),
          action: String(call.action),
          summary: describeCall(catalog, call.action, call.args),
          argsHash: String(call.argsHash),
          verdict: decision.verdict,
          rule: decision.rule,
          reasons: decision.reasons,
          level: decision.level,
          score: decision.score,
          scoreParts: decision.scoreParts,
          approvalId: decision.approvalId,
          approvedBy: ranOnApproval ? approval.decidedBy : null,
          selfApproved: ranOnApproval ? approval.selfApproved : false,
        });
        return decision;
      } catch {
        return deny(baseOf(call), 'The decision could not be written to the audit log, so it is denied.');
      }
    },
  };
}

function baseOf(call: ActionCall): Pick<Decision, 'argsHash' | 'level' | 'score' | 'scoreParts' | 'approvalId' | 'newRequest'> {
  return { argsHash: call.argsHash, level: null, score: null, scoreParts: [], approvalId: null, newRequest: false };
}

function deny(base: ReturnType<typeof baseOf>, reason: string): Decision {
  return { verdict: 'deny', rule: null, reasons: [reason], ...base };
}
