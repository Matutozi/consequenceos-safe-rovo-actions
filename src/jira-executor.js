import { TOOLS, transitionArguments } from './actions.js';
import { contextDrift } from './jira-context.js';
import { requireIssueKey, requireText } from './validation.js';

// createJiraExecutor runs a verified tool call against Jira. jira provides:
//   readIssue(issueKey)               -> { issue, transitions }
//   addComment(issueKey, text)        -> void
//   transition(issueKey, transitionId) -> void
// The guard calls it only after the receipt for exactly this call has been
// verified and used.
export function createJiraExecutor(jira, { now = () => new Date() } = {}) {
  return async function execute(tool, args) {
    const issueKey = requireIssueKey(args.issueKey);
    const requestedBy = requireText(args.requestedBy, 'requestedBy', 256);

    if (tool === TOOLS.ADD_COMMENT) {
      const comment = requireText(args.comment, 'comment', 5000);
      await jira.addComment(issueKey, comment);
      return `Comment added to ${issueKey} after receipt verification.`;
    }

    if (tool === TOOLS.TRANSITION) {
      const toStatus = requireText(args.toStatus, 'toStatus', 255);
      if (!args.context || typeof args.context !== 'object') throw new Error('the approved Jira context is missing');
      const current = await transitionArguments(issueKey, toStatus, requestedBy, jira.readIssue, now());
      const drift = contextDrift(args.context, current.args.context);
      if (drift.length) {
        throw new Error(`${issueKey} changed after this action was authorized (${drift.join('; ')}). `
          + 'Ask again so the decision is made on the issue as it is now.');
      }
      await jira.transition(issueKey, current.transition.id);
      return `${issueKey} moved to ${current.args.toStatus} after receipt verification.`;
    }

    throw new Error(`unsupported tool: ${tool}`);
  };
}
