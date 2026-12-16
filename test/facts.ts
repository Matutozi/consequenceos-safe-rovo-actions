import type { IssueFacts } from '../src/actions/consequence';
import type { JsonObject } from '../src/gate/types';

// Facts for issues that add nothing to the score: Medium priority, no
// links, subtasks, sprint or watchers. Override per key where needed.
export function plainFacts(keys: string[], overrides: Record<string, Partial<IssueFacts>> = {}): JsonObject {
  const issues: IssueFacts[] = keys.map((key) => ({
    key,
    priority: 'Medium',
    links: 0,
    subtasks: 0,
    watchers: 0,
    inActiveSprint: false,
    ...overrides[key],
  }));
  return { issues } as unknown as JsonObject;
}
