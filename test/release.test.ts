import { describe, expect, it } from 'vitest';
import { InputError } from '../src/actions/open-issues';
import {
  findVersion,
  parseVersionName,
  releaseFacts,
  releaseIssueFrom,
  releaseScoreParts,
  toReadiness,
  today,
} from '../src/actions/release';
import { ACTIONS, CATALOG, POLICY } from '../src/app-config';
import { makeActionCall } from '../src/gate/canonical';
import { createLocalDecider } from '../src/gate/local-decider';
import type { JsonObject } from '../src/gate/types';

const hit = (key: string, done: boolean, priority = 'Medium', type = 'Story') => ({
  key,
  fields: {
    summary: `Summary of ${key}`,
    status: { name: done ? 'Done' : 'In Progress', statusCategory: { key: done ? 'done' : 'indeterminate' } },
    priority: { name: priority },
    issuetype: { name: type },
  },
});

describe('parseVersionName', () => {
  it('trims the name and refuses empty or overlong ones', () => {
    expect(parseVersionName('  v1.0 ')).toBe('v1.0');
    expect(() => parseVersionName('')).toThrow(InputError);
    expect(() => parseVersionName('x'.repeat(256))).toThrow(InputError);
    expect(() => parseVersionName(3)).toThrow(InputError);
  });
});

describe('findVersion', () => {
  const versions = [
    { id: '1', name: 'v0.9', released: true },
    { id: '2', name: 'V1.0', released: false },
    { id: '3', name: 'v2.0', archived: true },
  ];

  it('finds a version by name, ignoring case and archived versions', () => {
    expect(findVersion(versions, 'v1.0')).toEqual({ id: '2', name: 'V1.0', released: false });
    expect(findVersion(versions, 'v0.9')?.released).toBe(true);
    expect(findVersion(versions, 'v2.0')).toBeNull();
    expect(findVersion(undefined, 'v1.0')).toBeNull();
  });
});

describe('releaseIssueFrom and releaseFacts', () => {
  it('reads status category, priority and type, and picks out open Highest bugs', () => {
    const issues = [hit('SAFE-1', false, 'Highest', 'Bug'), hit('SAFE-2', true, 'Highest', 'Bug'), hit('SAFE-3', false), hit('SAFE-4', true)]
      .map(releaseIssueFrom)
      .filter((i) => i !== null);
    expect(issues[0]).toEqual({ key: 'SAFE-1', summary: 'Summary of SAFE-1', status: 'In Progress', done: false, priority: 'Highest', type: 'Bug' });
    expect(releaseFacts(issues)).toEqual({ total: 4, notDone: ['SAFE-1', 'SAFE-3'], openHighestBugs: ['SAFE-1'] });
    expect(releaseIssueFrom({})).toBeNull();
  });
});

describe('releaseScoreParts', () => {
  it('scores 20 to release, +10 per issue not done, +25 per open Highest bug', () => {
    expect(releaseScoreParts({ notDone: [], openHighestBugs: [] })).toEqual([{ label: 'Releasing a version', points: 20 }]);
    expect(releaseScoreParts({ notDone: ['A', 'B'], openHighestBugs: ['A'] })).toEqual([
      { label: 'Releasing a version', points: 20 },
      { label: '2 issues not done', points: 20 },
      { label: '1 open Highest-priority bug', points: 25 },
    ]);
  });

  it('refuses to score without facts', () => {
    expect(() => releaseScoreParts(undefined)).toThrow();
    expect(() => releaseScoreParts({ notDone: 'A' })).toThrow();
  });
});

describe('the gate on releases', () => {
  const decider = createLocalDecider({ catalog: CATALOG, policy: POLICY });
  const args = { projectKey: 'SAFE', versionId: '2', versionName: 'v1.0' };
  const release = (facts?: object) => decider.decide(makeActionCall('acc-1', ACTIONS.RELEASE_VERSION, args, facts as JsonObject));

  it('ships a clean version at once (score 20)', async () => {
    expect(await release({ notDone: [], openHighestBugs: [] })).toMatchObject({ verdict: 'allow', score: 20 });
  });

  it('holds a release with an open Highest bug and unfinished work', async () => {
    const d = await release({ notDone: ['SAFE-1', 'SAFE-3'], openHighestBugs: ['SAFE-1'] });
    expect(d).toMatchObject({ verdict: 'ask', score: 65, rule: 'high-score-changes-need-approval' });
  });

  it('denies a release with no facts', async () => {
    expect((await release()).verdict).toBe('deny');
  });

  it('allows the readiness check as a read', async () => {
    const d = await decider.decide(makeActionCall('acc-1', ACTIONS.CHECK_RELEASE, { projectKey: 'SAFE', versionName: 'v1.0' }));
    expect(d).toMatchObject({ verdict: 'allow', rule: 'reads-are-allowed' });
  });
});

describe('toReadiness and today', () => {
  it('summarises a version for the agent', () => {
    const issues = [hit('SAFE-1', false, 'Highest', 'Bug'), hit('SAFE-4', true)].map(releaseIssueFrom).filter((i) => i !== null);
    expect(toReadiness({ id: '2', name: 'v1.0', released: false }, issues, 55, true)).toEqual({
      status: 'ok',
      version: 'v1.0',
      released: false,
      ready: false,
      total: 2,
      done: 1,
      notDone: [{ key: 'SAFE-1', summary: 'Summary of SAFE-1', status: 'In Progress', priority: 'Highest' }],
      openHighestBugs: ['SAFE-1'],
      releaseScore: 55,
      releaseNeedsApproval: true,
    });
    expect(today(Date.UTC(2026, 11, 16, 23, 59))).toBe('2026-12-16');
  });
});
