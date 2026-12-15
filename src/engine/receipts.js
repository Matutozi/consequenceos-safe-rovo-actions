import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Receipts are the only way into the Jira executor. The decision step issues
// one for a single allowed or approved call; the executor verifies it and
// uses it up before touching Jira. A receipt names the tool and the hash of
// the exact arguments, so it can't be reused for a different change, and it
// expires after five minutes.
//
// The signing key is generated for each installation on first use and kept
// as a Forge storage secret, so no site can forge another's receipts and
// nobody has to configure a key.

export const RECEIPT_TTL_MS = 5 * 60 * 1000;
const KEY_NAME = 'receipt-signing-key';
const USED_RETENTION_SECONDS = 24 * 60 * 60;

export class ReceiptError extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

async function signingKey(store) {
  let key = await store.getSecret(KEY_NAME);
  if (!key) {
    await store.createSecretIfAbsent(KEY_NAME, randomBytes(32).toString('base64url'));
    key = await store.getSecret(KEY_NAME); // whichever call created it, everyone uses the stored key
  }
  if (!key) throw new ReceiptError('unavailable', 'the receipt signing key is unavailable');
  return Buffer.from(key, 'base64url');
}

function mac(key, payload) {
  return createHmac('sha256', key).update(payload).digest('base64url');
}

export function createReceipts(store) {
  return {
    async issue({ tool, hash, decision, rule, approvalId = null }, now) {
      const claims = {
        v: 1, id: `rcpt_${randomBytes(12).toString('base64url')}`, tool, hash, decision, rule, approvalId,
        iat: now, exp: now + RECEIPT_TTL_MS,
      };
      const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
      return { token: `${payload}.${mac(await signingKey(store), payload)}`, claims };
    },

    // verifyAndUse checks a receipt against the call about to run and marks
    // it used. It throws unless all of it holds; a receipt passes once.
    async verifyAndUse(token, { tool, hash }, now) {
      const [payload, signature, extra] = String(token ?? '').split('.');
      if (!payload || !signature || extra !== undefined) throw new ReceiptError('malformed', 'a receipt is required');
      const want = Buffer.from(mac(await signingKey(store), payload));
      const got = Buffer.from(signature);
      if (got.length !== want.length || !timingSafeEqual(got, want)) {
        throw new ReceiptError('bad_signature', 'the receipt signature is not valid');
      }
      let claims;
      try {
        claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
      } catch {
        throw new ReceiptError('malformed', 'the receipt cannot be read');
      }
      if (claims.v !== 1 || typeof claims.id !== 'string') throw new ReceiptError('malformed', 'unknown receipt version');
      if (now >= claims.exp) throw new ReceiptError('expired', 'the receipt has expired');
      if (claims.tool !== tool) throw new ReceiptError('wrong_tool', `the receipt is for ${claims.tool}, not ${tool}`);
      if (claims.hash !== hash) throw new ReceiptError('wrong_arguments', 'the receipt is for different arguments');
      if (!(await store.createIfAbsent(`rcpt-used:${claims.id}`, { at: now }, USED_RETENTION_SECONDS))) {
        throw new ReceiptError('replayed', 'the receipt was already used');
      }
      return claims;
    },
  };
}
