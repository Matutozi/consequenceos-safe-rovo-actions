// Times in words for the agent to pass on. Rovo functions run on the server and
// don't know the user's time zone, so a clock time would be in UTC and would
// not match the approvals page (which shows the browser's local time).
// Durations and "ago" avoid that.

// "1 minute", "12 minutes", "3 hours". Never negative.
export function span(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

// "just now", "1 minute ago", "3 hours ago".
export function ago(ms: number): string {
  return Math.round(ms / 60_000) <= 0 ? 'just now' : `${span(ms)} ago`;
}
