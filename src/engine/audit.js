import { randomBytes } from 'node:crypto';

// The audit log: one entry per decision and outcome, newest first. Entries
// name the issue, the change, who asked, who approved, the rule and the
// receipt, but never the text of a comment.
//
//   audit:<inverted time>:<inverted sequence>:<random>
// so a prefix scan returns the newest first, and entries written in the same
// millisecond by one invocation keep their order.

const RETENTION_SECONDS = 365 * 24 * 60 * 60;
const MAX_TIME = 9_999_999_999_999;
const MAX_SEQ = 999_999;
let sequence = 0;

export const OUTCOMES = Object.freeze({
  EXECUTED: 'executed',
  HELD: 'held',
  REJECTED: 'rejected',
  DENIED: 'denied',
  APPROVED: 'approved',
  DECLINED: 'declined',
  REFUSED: 'refused',
  FAILED: 'failed',
});

function summarize(tool, args) {
  if (tool === 'jira.issue.transition') return `Move ${args.issueKey} to ${args.toStatus}`;
  if (tool === 'jira.comment.add') return `Comment on ${args.issueKey}`;
  return `${tool} on ${args?.issueKey ?? 'an issue'}`;
}

export function createAudit(store) {
  return {
    async record({ tool, args, outcome, rule = null, approvalId = null, receiptId = null, by = null, detail = null }, now) {
      const entry = {
        at: now,
        tool,
        issueKey: args?.issueKey ?? null,
        change: summarize(tool, args ?? {}),
        requestedBy: args?.requestedBy ?? null,
        outcome,
        rule,
        approvalId,
        receiptId,
        by,
        detail: detail ? String(detail).slice(0, 500) : null,
      };
      sequence = (sequence + 1) % MAX_SEQ;
      const key = `audit:${String(MAX_TIME - now).padStart(13, '0')}:${String(MAX_SEQ - sequence).padStart(6, '0')}`
        + `:${randomBytes(4).toString('hex')}`;
      await store.set(key, entry, RETENTION_SECONDS);
      return entry;
    },

    async recent({ issueKey = null, limit = 50 } = {}) {
      const entries = await store.listByPrefix('audit:', issueKey ? 500 : limit);
      return entries.map((e) => e.value).filter((e) => !issueKey || e.issueKey === issueKey).slice(0, limit);
    },
  };
}
