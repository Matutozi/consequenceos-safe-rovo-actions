import { randomBytes } from 'node:crypto';

// Approvals for held calls. A record is written once and never changed.
// Its decision and its use are separate markers created with
// createIfAbsent, so only one decision and one use can ever win, even
// when two people press the button at the same moment.
//
//   apr:<id>           the record: tool, exact arguments, hash, rule, reasons, requester, deadline
//   apr-open:<id>      an index entry that expires with the decision deadline
//   apr-latest:<hash>  the newest approval for exactly these arguments
//   apr-decision:<id>  { status: approved | rejected, by, at, validUntil }
//   apr-used:<id>      { at }

export const APPROVAL_TIMEOUT_MS = 60 * 60 * 1000; // a person has an hour to decide
export const APPROVAL_VALIDITY_MS = 10 * 60 * 1000; // an approval can be used for ten minutes
const RETENTION_SECONDS = 90 * 24 * 60 * 60;
export const MAX_PENDING = 50;

export class ApprovalError extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

export function newApprovalId() {
  return `apr_${randomBytes(12).toString('base64url')}`;
}

export function statusOf(record, decision, used, now) {
  if (used) return 'used';
  if (decision?.status === 'rejected') return 'rejected';
  if (decision?.status === 'approved') return now < decision.validUntil ? 'approved' : 'expired';
  return now < record.expiresAt ? 'pending' : 'expired';
}

export function createApprovals(store) {
  async function load(id) {
    const record = await store.get(`apr:${id}`);
    if (!record) return null;
    const [decision, used] = await Promise.all([store.get(`apr-decision:${id}`), store.get(`apr-used:${id}`)]);
    return { record, decision, used };
  }

  function view({ record, decision, used }, now) {
    return {
      ...record,
      status: statusOf(record, decision, used, now),
      decidedBy: decision?.by ?? null,
      decidedAt: decision?.at ?? null,
      validUntil: decision?.validUntil ?? null,
      usedAt: used?.at ?? null,
    };
  }

  async function listPending(now) {
    const entries = await store.listByPrefix('apr-open:', 500);
    const loaded = await Promise.all(entries.map((e) => load(e.value.id)));
    return loaded.filter(Boolean).map((a) => view(a, now))
      .filter((a) => a.status === 'pending')
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  return {
    async get(id, now) {
      const loaded = await load(id);
      if (!loaded) throw new ApprovalError('not_found', 'No approval with that ID.');
      return view(loaded, now);
    },

    listPending,

    // gate decides what happens to a call that policy says needs a person:
    //   { state: 'pending', approval }   still waiting (an existing or new request)
    //   { state: 'approved', approval }  approved, and this call has used it up
    //   { state: 'rejected', approval }  an approver declined these exact arguments
    async gate({ tool, args, hash, rule, reasons, requestedBy, issueKey }, now) {
      const latestId = await store.get(`apr-latest:${hash}`);
      const latest = latestId ? await load(latestId) : null;
      if (latest) {
        const current = view(latest, now);
        if (current.status === 'pending') return { state: 'pending', approval: current };
        if (current.status === 'rejected') return { state: 'rejected', approval: current };
        if (current.status === 'approved') {
          if (await store.createIfAbsent(`apr-used:${current.id}`, { at: now }, RETENTION_SECONDS)) {
            return { state: 'approved', approval: { ...current, status: 'used', usedAt: now } };
          }
          // Someone else used it a moment ago: fall through to a new request.
        }
      }

      if ((await listPending(now)).length >= MAX_PENDING) {
        throw new ApprovalError('too_many_pending', `More than ${MAX_PENDING} requests are already waiting for approval.`);
      }
      const record = {
        id: newApprovalId(), tool, arguments: args, hash, rule, reasons, requestedBy, issueKey,
        createdAt: now, expiresAt: now + APPROVAL_TIMEOUT_MS,
      };
      await store.set(`apr:${record.id}`, record, RETENTION_SECONDS);
      await store.set(`apr-latest:${hash}`, record.id, RETENTION_SECONDS);
      await store.set(`apr-open:${record.id}`, { id: record.id }, APPROVAL_TIMEOUT_MS / 1000);
      return { state: 'pending', approval: view({ record }, now), created: true };
    },

    // decide records one person's decision. The approver comes from Forge
    // context; the requester can never approve their own request.
    async decide(id, decision, approver, now) {
      if (decision !== 'approve' && decision !== 'reject') {
        throw new ApprovalError('malformed', 'decision must be approve or reject');
      }
      if (typeof approver !== 'string' || !approver) throw new ApprovalError('malformed', 'approver is required');
      const loaded = await load(id);
      if (!loaded) throw new ApprovalError('not_found', 'No approval with that ID.');
      const { record } = loaded;
      if (!record.requestedBy || record.requestedBy === approver) {
        throw new ApprovalError('self_approval', 'You asked for this action, so someone else must approve it.');
      }
      const status = statusOf(record, loaded.decision, loaded.used, now);
      if (status !== 'pending') throw new ApprovalError('not_pending', `This request is already ${status}.`);
      const marker = {
        status: decision === 'approve' ? 'approved' : 'rejected',
        by: approver,
        at: now,
        validUntil: decision === 'approve' ? now + APPROVAL_VALIDITY_MS : null,
      };
      if (!(await store.createIfAbsent(`apr-decision:${id}`, marker, RETENTION_SECONDS))) {
        throw new ApprovalError('not_pending', 'Someone else decided on this request a moment ago.');
      }
      return view({ ...loaded, decision: marker }, now);
    },
  };
}
