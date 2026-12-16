import { canonicalJson, sha256Hex } from './canonical';
import type { KeyValueStore } from './store';
import type { JsonValue, Level, ScorePart, Verdict } from './types';

// The audit log: every gate decision and every approval decision, in order,
// as a hash chain. Each entry holds the hash of the entry before it, and its
// own hash covers its contents plus that link:
//
//   hash = SHA-256( canonical JSON of the entry without "hash" )
//
// Editing an entry changes its hash, so the check below finds it; rewriting
// the hash too breaks the link from the next entry. Entries are written once
// (createIfAbsent) and never edited by the app.
//
//   audit:<seq, 12 digits>   one entry; seq counts from 1
//   audit-head               { seq, hash } of the newest entry, a hint to
//                            find the end quickly; entries are the truth

export const GENESIS = '0'.repeat(64); // the "previous hash" of entry 1

export type AuditEvent =
  | {
      type: 'decision'; // the gate decided on an agent's call
      actor: string; // the person the agent acted for
      action: string;
      summary: string;
      argsHash: string;
      verdict: Verdict;
      rule: string | null;
      reasons: string[];
      level: Level | null;
      score: number | null;
      scoreParts?: ScorePart[]; // absent in entries written before scores had parts
      approvalId: string | null;
      approvedBy: string | null; // set when an approval let this call run
      selfApproved: boolean;
    }
  | {
      type: 'approval'; // a person approved or rejected a held call
      actor: string; // the person who decided
      action: string;
      summary: string;
      argsHash: string;
      approvalId: string;
      decision: 'approved' | 'rejected';
      requestedBy: string;
      selfApproved: boolean;
    }
  | {
      // The approval entry just before this one was written, but saving the
      // decision then failed (for example someone else decided first), so
      // it did not take effect.
      type: 'approval-void';
      actor: string;
      action: string;
      summary: string;
      argsHash: string;
      approvalId: string;
      reason: string;
    };

export type AuditEntry = AuditEvent & { seq: number; at: number; prevHash: string; hash: string };

export type ChainCheck =
  | { ok: true; count: number }
  | { ok: false; count: number; brokenAt: number; reason: string };

export interface AuditLog {
  // Adds one entry at the end of the chain. Throws if it can't: callers that
  // need a record before acting must treat that as "no".
  append(event: AuditEvent): Promise<AuditEntry>;
  // Every entry, oldest first (up to max).
  readAll(max?: number): Promise<AuditEntry[]>;
}

const HEAD = 'audit-head';
const MAX_ATTEMPTS = 10; // when several decisions race for the same place
const MAX_ENTRIES = 5000;

export const entryKey = (seq: number) => `audit:${String(seq).padStart(12, '0')}`;

export function hashEntry(entry: Omit<AuditEntry, 'hash'> | AuditEntry): string {
  const { hash: _ignored, ...content } = entry as AuditEntry;
  return sha256Hex(canonicalJson(content as unknown as JsonValue));
}

export function createAuditLog(options: { store: KeyValueStore; now?: () => number }): AuditLog {
  const { store } = options;
  const now = options.now ?? (() => Date.now());

  // The newest entry. Starts from the head hint and walks forward past any
  // entry written after it (the hint is updated after the entry, so it can
  // be one or two behind). Single-key reads are strongly consistent.
  async function findEnd(): Promise<{ seq: number; hash: string }> {
    const hint = (await store.get(HEAD)) as { seq?: unknown; hash?: unknown } | undefined;
    let end =
      typeof hint?.seq === 'number' && typeof hint.hash === 'string' ? { seq: hint.seq, hash: hint.hash } : { seq: 0, hash: GENESIS };
    for (;;) {
      const next = (await store.get(entryKey(end.seq + 1))) as AuditEntry | undefined;
      if (!next) return end;
      end = { seq: end.seq + 1, hash: next.hash };
    }
  }

  return {
    async append(event) {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const end = await findEnd();
        const content = { ...event, seq: end.seq + 1, at: now(), prevHash: end.hash };
        const entry = { ...content, hash: hashEntry(content) } as AuditEntry;
        // Atomic: of two writers racing for this seq, one wins; the other
        // goes round again and links to the winner's entry.
        if (await store.createIfAbsent(entryKey(entry.seq), entry as unknown as JsonValue)) {
          try {
            await store.set(HEAD, { seq: entry.seq, hash: entry.hash });
          } catch {
            // Only the hint is stale; findEnd walks past it next time.
          }
          return entry;
        }
      }
      throw new Error('The audit log is busy; the entry was not written.');
    },

    async readAll(max = MAX_ENTRIES) {
      const rows = await store.list('audit:', max);
      return rows.map((r) => r.value as unknown as AuditEntry).sort((a, b) => seqOf(a) - seqOf(b));
    },
  };
}

function seqOf(entry: unknown): number {
  const seq = (entry as { seq?: unknown } | null)?.seq;
  return typeof seq === 'number' ? seq : Number.MAX_SAFE_INTEGER;
}

// Checks the whole chain, oldest first, and reports the first entry that is
// out of place, missing, or doesn't match its hash.
export function verifyChain(entries: AuditEntry[]): ChainCheck {
  let prevHash = GENESIS;
  for (const [i, entry] of entries.entries()) {
    const expected = i + 1;
    const broken = (reason: string): ChainCheck => ({ ok: false, count: entries.length, brokenAt: expected, reason });
    if (entry?.seq !== expected) return broken(`Entry ${expected} is missing.`);
    if (entry.prevHash !== prevHash) return broken('It does not link to the entry before it, so that entry was changed or replaced.');
    let actual: string;
    try {
      actual = hashEntry(entry);
    } catch {
      return broken('It is not a valid entry.');
    }
    if (actual !== entry.hash) return broken('Its contents were changed after it was written.');
    prevHash = entry.hash;
  }
  return { ok: true, count: entries.length };
}
