import type { Approvals } from './approvals';
import { argsHash } from './canonical';
import { type Catalog, findAction } from './catalog';
import { evaluate, type Policy, validatePolicy } from './policy';
import type { ActionCall, Decider, Decision } from './types';

// The Decider that runs inside the Forge app: catalog, policy, approvals.
// The audit log joins it in a later step.
//
// Fail closed: any problem while deciding (an unknown action, arguments
// that don't match their hash, a score that can't be worked out, a storage
// error, a bug) gives "deny" with a reason, never "allow".
//
// When the policy says "ask", the call is held until a person approves this
// exact call. An approved call is allowed once: the approval is used up here,
// so the caller must run the action when it gets "allow".

export function createLocalDecider(options: { catalog: Catalog; policy: Policy; approvals?: Approvals }): Decider {
  const policy = validatePolicy(options.policy);
  const { catalog, approvals } = options;

  return {
    async decide(call: ActionCall): Promise<Decision> {
      const base = { argsHash: call.argsHash, level: null, score: null, approvalId: null, newRequest: false };
      try {
        const spec = findAction(catalog, call.action);
        if (!spec) return deny(base, `"${call.action}" is not an action this app knows.`);

        // The hash must name exactly these arguments, or an approval for one
        // call could be used for another.
        if (argsHash(call.action, call.args) !== call.argsHash) {
          return deny(base, 'The arguments do not match their hash.');
        }

        const score = spec.score(call.args);
        if (!Number.isFinite(score) || score < 0 || score > 100) {
          return deny(base, `The consequence score ${score} is outside 0-100.`);
        }

        const result = evaluate(policy, { action: call.action, level: spec.level, score, args: call.args });
        const decision: Decision = {
          verdict: result.verdict,
          rule: result.rule,
          reasons: [result.reason],
          argsHash: call.argsHash,
          level: spec.level,
          score,
          approvalId: null,
          newRequest: false,
        };
        if (decision.verdict !== 'ask' || !approvals) return decision;

        const gated = await approvals.gate(call, decision);
        const approvalId = gated.approval.id;
        if (gated.state === 'approved') {
          return { ...decision, verdict: 'allow', approvalId, reasons: [...decision.reasons, 'A person approved this exact action.'] };
        }
        if (gated.state === 'rejected') {
          return { ...decision, verdict: 'deny', approvalId, reasons: [...decision.reasons, 'A person rejected this exact action.'] };
        }
        return {
          ...decision,
          approvalId,
          newRequest: gated.created,
          reasons: [...decision.reasons, 'Waiting for a person to approve it.'],
        };
      } catch {
        return deny(base, 'The gate could not check this action, so it is denied.');
      }
    },
  };
}

function deny(base: Pick<Decision, 'argsHash' | 'level' | 'score' | 'approvalId' | 'newRequest'>, reason: string): Decision {
  return { verdict: 'deny', rule: null, reasons: [reason], ...base };
}
