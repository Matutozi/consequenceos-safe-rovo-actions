import { randomBytes } from 'node:crypto';
import { canonicalJson, sha256Hex } from './canonical';
import type { KeyValueStore } from './store';
import type { ActionCall, JsonObject, JsonValue, Level, ScorePart } from './types';

// Approvals for held ("ask") actions, bound to one exact call by one person:
// who asked, the action name and the hash of its arguments. An approval
// for Alice's call can't be used by Bob making the same call.
//
// Records are written once and never edited. The decision and the use are
// separate records created with the store's atomic createIfAbsent, so there
// can only ever be one decision and one use, even when two people click, or
// two retries arrive, at the same moment.
//
//   apr:<id>                the request: action, arguments, hash, who asked, why
//   apr-latest:<callKey>    the newest request for exactly this call by this
//                           person (callKey = hash of [actor, argsHash])
//   apr-decision:<id>       { approved | rejected, by, at, selfApproved }
//   apr-used:<id>           { at }   the one run this approval allowed
//   apr-open:<id>           index of recent requests (page and agent);
//                           storage deletes it when the decision window ends

export const DECIDE_WITHIN_MS = 24 * 60 * 60 * 1000; // a person has 24 hours to decide
export const USE_WITHIN_MS = 30 * 60 * 1000; // an approval can be used for 30 minutes

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'used' | 'expired';

interface ApprovalRecord {
  id: string;
  action: string;
  args: JsonObject;
  argsHash: string;
  actor: string; // who the agent asked for
  rule: string | null;
  reasons: string[];
  level: Level | null;
  score: number | null;
  scoreParts?: ScorePart[]; // absent in requests made before scores had parts
  createdAt: number;
  decideBy: number;
}

export interface HoldReason {
  rule: string | null;
  reasons: string[];
  level: Level | null;
  score: number | null;
  scoreParts?: ScorePart[];
}

interface DecisionRecord {
  status: 'approved' | 'rejected';
  by: string;
  at: number;
  selfApproved: boolean;
  useBy: number | null;
}

export interface Approval extends ApprovalRecord {
  status: ApprovalStatus;
  decidedBy: string | null;
  decidedAt: number | null;
  selfApproved: boolean;
  useBy: number | null;
  usedAt: number | null;
}

export type GateResult =
  | { state: 'pending'; approval: Approval; created: boolean }
  | { state: 'approved'; approval: Approval }
  | { state: 'rejected'; approval: Approval };

export class ApprovalError extends Error {
  constructor(
    readonly reason: 'not_found' | 'not_pending' | 'bad_request',
    message: string,
  ) {
    super(message);
  }
}

export interface Approvals {
  // What happens to a call the policy says needs a person. If an approval
  // is ready, this uses it up: the caller must then run the action once.
  // An approval is not used if the call's consequence score has risen since
  // it was approved (the issues gained links, priority, ...): the call is
  // held again so a person sees the new score.
  gate(call: ActionCall, why: HoldReason): Promise<GateResult>;
  get(id: string): Promise<Approval | null>;
  // Requests still waiting for a decision, oldest first (for the page).
  listPending(limit?: number): Promise<Approval[]>;
  // Requests made in the last 24 hours in any state, newest first (for the
  // agent's "what's pending?" answer).
  listRecent(limit?: number): Promise<Approval[]>;
  // Record one person's decision. Who may decide is checked by the caller
  // (the approval page); this only makes sure there is one decision.
  decide(id: string, decision: 'approve' | 'reject', approver: string): Promise<Approval>;
}

export function createApprovals(options: {
  store: KeyValueStore;
  now?: () => number;
  newId?: () => string;
}): Approvals {
  const { store } = options;
  const now = options.now ?? (() => Date.now());
  const newId = options.newId ?? (() => `apr_${randomBytes(12).toString('base64url')}`);

  async function load(id: string, at: number): Promise<Approval | null> {
    const record = (await store.get(`apr:${id}`)) as ApprovalRecord | undefined;
    if (!record) return null;
    const [decision, used] = (await Promise.all([store.get(`apr-decision:${id}`), store.get(`apr-used:${id}`)])) as [
      DecisionRecord | undefined,
      { at: number } | undefined,
    ];
    return {
      ...record,
      status: statusOf(record, decision, used, at),
      decidedBy: decision?.by ?? null,
      decidedAt: decision?.at ?? null,
      selfApproved: decision?.selfApproved ?? false,
      useBy: decision?.useBy ?? null,
      usedAt: used?.at ?? null,
    };
  }

  return {
    async gate(call, why) {
      const at = now();
      const latestId = await store.get(`apr-latest:${callKey(call)}`);
      let reasons = why.reasons;
      if (typeof latestId === 'string') {
        const latest = await load(latestId, at);
        if (latest?.status === 'pending') return { state: 'pending', approval: latest, created: false };
        if (latest?.status === 'rejected') return { state: 'rejected', approval: latest };
        const rose = latest?.status === 'approved' && (why.score === null || latest.score === null || why.score > latest.score);
        if (latest && rose) {
          reasons = [...why.reasons, `Its consequence score rose from ${latest.score ?? '?'} to ${why.score ?? '?'} after it was approved.`];
        } else if (latest?.status === 'approved') {
          // The atomic step: only one caller can create the "used" record.
          if (await store.createIfAbsent(`apr-used:${latest.id}`, { at })) {
            return { state: 'approved', approval: { ...latest, status: 'used', usedAt: at } };
          }
          // Someone used it a moment ago: fall through and ask again.
        }
      }

      const record: ApprovalRecord = {
        id: newId(),
        action: call.action,
        args: call.args,
        argsHash: call.argsHash,
        actor: call.actor,
        rule: why.rule,
        reasons,
        level: why.level,
        score: why.score,
        scoreParts: why.scoreParts ?? [],
        createdAt: at,
        decideBy: at + DECIDE_WITHIN_MS,
      };
      await store.set(`apr:${record.id}`, json(record));
      await store.set(`apr-latest:${callKey(call)}`, record.id);
      await store.set(`apr-open:${record.id}`, record.id, DECIDE_WITHIN_MS / 1000);
      const approval = await load(record.id, at);
      if (!approval) throw new Error('The new approval request could not be read back.');
      return { state: 'pending', approval, created: true };
    },

    get: (id) => load(id, now()),

    async listPending(limit = 100) {
      const at = now();
      const entries = await store.list('apr-open:', limit);
      const loaded = await Promise.all(entries.map((e) => (typeof e.value === 'string' ? load(e.value, at) : null)));
      return loaded
        .filter((a): a is Approval => a !== null && a.status === 'pending')
        .sort((a, b) => a.createdAt - b.createdAt);
    },

    async listRecent(limit = 100) {
      const at = now();
      const entries = await store.list('apr-open:', limit);
      const loaded = await Promise.all(entries.map((e) => (typeof e.value === 'string' ? load(e.value, at) : null)));
      return loaded.filter((a): a is Approval => a !== null).sort((a, b) => b.createdAt - a.createdAt);
    },

    async decide(id, decision, approver) {
      if (decision !== 'approve' && decision !== 'reject') {
        throw new ApprovalError('bad_request', 'The decision must be approve or reject.');
      }
      if (!approver) throw new ApprovalError('bad_request', 'The approver is required.');
      const at = now();
      const current = await load(id, at);
      if (!current) throw new ApprovalError('not_found', 'There is no approval request with that ID.');
      if (current.status !== 'pending') throw new ApprovalError('not_pending', `This request is already ${current.status}.`);

      const record: DecisionRecord = {
        status: decision === 'approve' ? 'approved' : 'rejected',
        by: approver,
        at,
        selfApproved: approver === current.actor,
        useBy: decision === 'approve' ? at + USE_WITHIN_MS : null,
      };
      if (!(await store.createIfAbsent(`apr-decision:${id}`, json(record)))) {
        throw new ApprovalError('not_pending', 'Someone else decided on this request a moment ago.');
      }
      const decided = await load(id, at);
      if (!decided) throw new Error('The decision could not be read back.');
      return decided;
    },
  };
}

// One key per person and exact call. Hashed so account IDs don't shape keys.
function callKey(call: ActionCall): string {
  return sha256Hex(canonicalJson([call.actor, call.argsHash]));
}

// The records above hold only strings, numbers, booleans, null, lists and
// plain objects, so they are JSON; this tells TypeScript so in one place.
function json(record: ApprovalRecord | DecisionRecord): JsonValue {
  return record as unknown as JsonValue;
}

// A rejection blocks the identical call for as long as a request could have
// waited, then it counts as expired and the call may be asked for again.
function statusOf(
  record: ApprovalRecord,
  decision: DecisionRecord | undefined,
  used: { at: number } | undefined,
  at: number,
): ApprovalStatus {
  if (used) return 'used';
  if (decision?.status === 'rejected') return at < decision.at + DECIDE_WITHIN_MS ? 'rejected' : 'expired';
  if (decision?.status === 'approved') return decision.useBy !== null && at < decision.useBy ? 'approved' : 'expired';
  return at < record.decideBy ? 'pending' : 'expired';
}
