// Jira context for consequence decisions.
//
// The Forge app, not the agent, reads these facts from Jira and binds them
// into the guarded arguments. ConsequenceOS policy rules match on them, the
// approver sees them, and the receiver re-reads them before executing: an
// approval covers the issue as it was when the approver looked at it.

const DAY_MS = 24 * 60 * 60 * 1000;
export const NO_RELEASE = -1;

export const ISSUE_FIELDS = 'priority,issuetype,status,issuelinks,fixVersions';

function statusCategory(status) {
  return status?.statusCategory?.key ?? 'unknown';
}

function isOpen(linked) {
  return statusCategory(linked?.fields?.status) !== 'done';
}

function daysUntil(dateText, now) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText ?? '');
  if (!match) return null;
  const release = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.max(0, Math.floor((release - today) / DAY_MS));
}

// resolveTransition finds the transition that moves the issue to toStatus,
// by target status name or transition name, ignoring case.
export function resolveTransition(transitions, toStatus) {
  const wanted = String(toStatus ?? '').trim().toLowerCase();
  const list = Array.isArray(transitions) ? transitions : [];
  const found = list.find((t) => t?.to?.name?.toLowerCase() === wanted)
    ?? list.find((t) => t?.name?.toLowerCase() === wanted);
  if (!found?.id || !found.to?.name) {
    const options = [...new Set(list.map((t) => t?.to?.name).filter(Boolean))];
    const hint = options.length ? ` Available: ${options.join(', ')}.` : ' No transitions are available.';
    throw new Error(`the issue cannot move to "${toStatus}".${hint}`);
  }
  return found;
}

// buildIssueContext turns a Jira issue and the chosen transition into the
// facts policy rules match on. Every field is always present, so a rule
// never has to guess what a missing value means.
export function buildIssueContext(issue, transition, now = new Date()) {
  const fields = issue?.fields ?? {};
  const links = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];

  let blocksOpenIssues = 0;
  let openLinkedIncidents = 0;
  for (const link of links) {
    const linked = link?.outwardIssue ?? link?.inwardIssue;
    if (!linked || !isOpen(linked)) continue;
    if (link.outwardIssue && /^blocks$/i.test(link?.type?.outward ?? '')) blocksOpenIssues += 1;
    if (/incident/i.test(linked?.fields?.issuetype?.name ?? '')) openLinkedIncidents += 1;
  }

  let releaseDueInDays = NO_RELEASE;
  for (const version of Array.isArray(fields.fixVersions) ? fields.fixVersions : []) {
    if (version?.released) continue;
    const days = daysUntil(version?.releaseDate, now);
    if (days !== null && (releaseDueInDays === NO_RELEASE || days < releaseDueInDays)) {
      releaseDueInDays = days;
    }
  }

  return {
    priority: fields.priority?.name ?? 'None',
    issueType: fields.issuetype?.name ?? 'Unknown',
    fromStatus: fields.status?.name ?? 'Unknown',
    toStatus: transition.to.name,
    toCategory: statusCategory(transition.to),
    blocksOpenIssues,
    openLinkedIncidents,
    releaseDueInDays,
  };
}

// riskReasons explains, in words a person can check, why moving this issue
// could matter. The approval panel and the agent show them.
export function riskReasons(context) {
  if (!context || typeof context !== 'object') return [];
  const reasons = [];
  const closing = context.toCategory === 'done';
  if (['Highest', 'High'].includes(context.priority)) {
    reasons.push(`${context.priority} priority ${context.issueType ?? 'issue'}`);
  }
  if (context.blocksOpenIssues > 0) {
    const n = context.blocksOpenIssues;
    reasons.push(`Blocks ${n} open issue${n === 1 ? '' : 's'}`);
  }
  if (context.openLinkedIncidents > 0) {
    const n = context.openLinkedIncidents;
    reasons.push(`Linked to ${n} open incident${n === 1 ? '' : 's'}`);
  }
  if (context.releaseDueInDays >= 0 && context.releaseDueInDays <= 7) {
    const d = context.releaseDueInDays;
    reasons.push(d === 0 ? 'Fix version is due today' : `Fix version is due in ${d} day${d === 1 ? '' : 's'}`);
  }
  if (closing && reasons.length) reasons.unshift(`Moves to ${context.toStatus} (a done status)`);
  return reasons;
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

// contextDrift lists the facts that changed between approval and execution.
export function contextDrift(approved, current) {
  const changed = [];
  const keys = new Set([...Object.keys(approved ?? {}), ...Object.keys(current ?? {})]);
  for (const key of [...keys].sort()) {
    if (JSON.stringify(stable(approved?.[key])) !== JSON.stringify(stable(current?.[key]))) {
      changed.push(`${key}: ${JSON.stringify(approved?.[key])} → ${JSON.stringify(current?.[key])}`);
    }
  }
  return changed;
}
