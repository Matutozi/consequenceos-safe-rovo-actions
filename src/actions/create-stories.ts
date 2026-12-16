// The Planner's "create-stories" action, as plain TypeScript. src/index.ts
// wraps it with Jira calls.

import { InputError } from './open-issues';

export const MAX_STORIES = 25;
const MAX_SUMMARY = 255; // Jira's limit for a summary
const MAX_DESCRIPTION = 2000;

export interface Story {
  summary: string;
  description: string; // may be empty
}

// Rovo passes the stories as one text: one story per line, optionally
// "Summary :: description". List markers ("1.", "-", "*") are removed.
export function parseStories(input: unknown): Story[] {
  const text = typeof input === 'string' ? input : '';
  const stories = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter(Boolean)
    .map((line) => {
      const [summary = '', ...rest] = line.split('::');
      return { summary: summary.trim().replace(/\s+/g, ' '), description: rest.join('::').trim() };
    });
  if (stories.length === 0) throw new InputError('stories must list at least one story, one per line.');
  if (stories.length > MAX_STORIES) throw new InputError(`At most ${MAX_STORIES} stories can be created at once.`);
  for (const s of stories) {
    if (!s.summary) throw new InputError('Every story needs a summary.');
    if (s.summary.length > MAX_SUMMARY) throw new InputError(`A story summary is longer than ${MAX_SUMMARY} characters.`);
    if (s.description.length > MAX_DESCRIPTION) throw new InputError(`A story description is longer than ${MAX_DESCRIPTION} characters.`);
  }
  return stories;
}

// The issue type to create: "Story" if the project has it, else "Task",
// never a subtask type. null if neither exists.
export function pickStoryType(types: Array<{ id?: unknown; name?: unknown; subtask?: unknown }> | undefined): string | null {
  const usable = (types ?? []).filter((t) => typeof t.id === 'string' && t.subtask !== true);
  const named = (name: string) => usable.find((t) => typeof t.name === 'string' && t.name.toLowerCase() === name);
  const found = named('story') ?? named('task');
  return found ? (found.id as string) : null;
}

// The body of POST /rest/api/3/issue/bulk. Every story says where it came
// from, so people can trace agent-made work.
export function bulkCreateBody(projectKey: string, issueTypeId: string, stories: Story[]) {
  return {
    issueUpdates: stories.map((s) => ({
      fields: {
        project: { key: projectKey },
        issuetype: { id: issueTypeId },
        summary: s.summary,
        description: {
          type: 'doc',
          version: 1,
          content: [
            ...(s.description ? [{ type: 'paragraph', content: [{ type: 'text', text: s.description }] }] : []),
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Created by ConsequenceOS Planner.', marks: [{ type: 'em' }] }],
            },
          ],
        },
      },
    })),
  };
}

export interface CreateResult {
  status: 'created' | 'partly_created' | 'not_created';
  projectKey: string;
  created: Array<{ key: string; summary: string }>;
  notCreated: Array<{ summary: string; reason: string }>;
}

// Reads Jira's bulk-create reply. Jira numbers failed stories from 0 in the
// order they were sent; created issues come back in that order too.
export function toCreateResult(projectKey: string, stories: Story[], reply: unknown): CreateResult {
  const body = (reply ?? {}) as {
    issues?: Array<{ key?: unknown }>;
    errors?: Array<{ failedElementNumber?: unknown; elementErrors?: { errorMessages?: unknown; errors?: unknown } }>;
  };
  const failed = new Map<number, string>();
  for (const e of body.errors ?? []) {
    if (typeof e.failedElementNumber !== 'number') continue;
    const messages = [
      ...(Array.isArray(e.elementErrors?.errorMessages) ? e.elementErrors.errorMessages : []),
      ...Object.values((e.elementErrors?.errors as Record<string, unknown>) ?? {}),
    ].map(String);
    failed.set(e.failedElementNumber, messages.join(' ') || 'Jira refused it.');
  }
  const keys = (body.issues ?? []).map((i) => (typeof i.key === 'string' ? i.key : null));
  const created: CreateResult['created'] = [];
  const notCreated: CreateResult['notCreated'] = [];
  let next = 0;
  for (const [i, s] of stories.entries()) {
    const reason = failed.get(i);
    if (reason !== undefined) {
      notCreated.push({ summary: s.summary, reason });
      continue;
    }
    const key = keys[next++];
    if (key) created.push({ key, summary: s.summary });
    else notCreated.push({ summary: s.summary, reason: 'Jira did not return an issue for it.' });
  }
  const status = notCreated.length === 0 ? 'created' : created.length === 0 ? 'not_created' : 'partly_created';
  return { status, projectKey, created, notCreated };
}
