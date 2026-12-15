const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/;

export function requireIssueKey(value) {
  const issueKey = String(value ?? '').trim().toUpperCase();
  if (!ISSUE_KEY.test(issueKey)) {
    throw new Error('issueKey must look like SAFE-12');
  }
  return issueKey;
}

export function requireText(value, field, maxLength) {
  const text = String(value ?? '').trim();
  if (!text) {
    throw new Error(`${field} is required`);
  }
  if (text.length > maxLength) {
    throw new Error(`${field} must be at most ${maxLength} characters`);
  }
  return text;
}

export function actorFrom(payload, context) {
  const accountId = context?.accountId ?? payload?.context?.accountId;
  if (typeof accountId !== 'string' || !accountId.trim()) {
    throw new Error('authenticated Atlassian account ID is unavailable');
  }
  return requireText(accountId, 'accountId', 256);
}
