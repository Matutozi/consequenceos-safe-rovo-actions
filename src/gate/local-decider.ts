import { argsHash } from './canonical';
import { type Catalog, findAction } from './catalog';
import { evaluate, type Policy, validatePolicy } from './policy';
import type { ActionCall, Decider, Decision } from './types';

// The Decider that runs inside the Forge app. For now it decides from the
// catalog and the policy; approvals (step 3) and the audit log (step 4)
// join it later.
//
// Fail closed: any problem while deciding (an unknown action, arguments
// that don't match their hash, a score that can't be worked out, a bug)
// gives "deny" with a reason, never "allow".

export function createLocalDecider(options: { catalog: Catalog; policy: Policy }): Decider {
  const policy = validatePolicy(options.policy);
  const { catalog } = options;

  return {
    async decide(call: ActionCall): Promise<Decision> {
      const base = { argsHash: call.argsHash, level: null, score: null };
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
        return {
          verdict: result.verdict,
          rule: result.rule,
          reasons: [result.reason],
          argsHash: call.argsHash,
          level: spec.level,
          score,
        };
      } catch {
        return deny(base, 'The gate could not check this action, so it is denied.');
      }
    },
  };
}

function deny(base: Pick<Decision, 'argsHash' | 'level' | 'score'>, reason: string): Decision {
  return { verdict: 'deny', rule: null, reasons: [reason], ...base };
}
