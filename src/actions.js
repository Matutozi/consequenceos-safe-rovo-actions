import { buildIssueContext, resolveTransition, riskReasons } from './jira-context.js';
import { actorFrom, requireIssueKey, requireText } from './validation.js';

export const TOOLS = Object.freeze({
  ADD_COMMENT: 'jira.comment.add',
  TRANSITION: 'jira.issue.transition',
});

// transitionArguments reads the issue from Jira and builds the exact
// arguments policy decides on. The agent supplies only the issue key and the
// target status; the status name becomes the one Jira uses, so "done" and
// "Done" are the same request.
export async function transitionArguments(issueKey, toStatus, requestedBy, readIssue, now = new Date()) {
  const { issue, transitions } = await readIssue(issueKey);
  const transition = resolveTransition(transitions, toStatus);
  const issueContext = buildIssueContext(issue, transition, now);
  return {
    args: { issueKey, toStatus: transition.to.name, requestedBy, context: issueContext },
    transition,
  };
}

export function reasonsFor(tool, args) {
  return tool === TOOLS.TRANSITION ? riskReasons(args?.context) : [];
}

// guard is createGuard(...).guard: it decides, and runs the change only
// with a receipt.
export async function addCommentAction(payload, context, { guard }) {
  const args = {
    issueKey: requireIssueKey(payload?.issueKey),
    comment: requireText(payload?.comment, 'comment', 5000),
    requestedBy: actorFrom(payload, context),
  };
  return guard(TOOLS.ADD_COMMENT, args);
}

export async function transitionAction(payload, context, { guard, readIssue, now }) {
  const issueKey = requireIssueKey(payload?.issueKey);
  const toStatus = requireText(payload?.toStatus, 'toStatus', 255);
  const requestedBy = actorFrom(payload, context);
  const { args } = await transitionArguments(issueKey, toStatus, requestedBy, readIssue, now);
  const result = await guard(TOOLS.TRANSITION, args);
  return { ...result, toStatus: args.toStatus, riskReasons: result.reasons ?? reasonsFor(TOOLS.TRANSITION, args) };
}
