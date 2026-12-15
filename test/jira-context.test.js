import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildIssueContext, contextDrift, NO_RELEASE, resolveTransition, riskReasons,
} from '../src/jira-context.js';
import { blockedBy, blocks, issue, linked, NOW, relates, TRANSITIONS } from './fixtures.js';

const done = TRANSITIONS[1];

test('transitions resolve by target status or transition name, ignoring case', () => {
  assert.equal(resolveTransition(TRANSITIONS, 'done').id, '31');
  assert.equal(resolveTransition(TRANSITIONS, 'close').id, '31');
  assert.throws(() => resolveTransition(TRANSITIONS, 'Shipped'), /Available: In Progress, Done/);
  assert.throws(() => resolveTransition([], 'Done'), /No transitions/);
});

test('a routine issue produces neutral facts and no risk reasons', () => {
  const context = buildIssueContext(issue(), done, NOW);
  assert.deepEqual(context, {
    priority: 'Medium', issueType: 'Bug', fromStatus: 'In Progress', toStatus: 'Done', toCategory: 'done',
    blocksOpenIssues: 0, openLinkedIncidents: 0, releaseDueInDays: NO_RELEASE,
  });
  assert.deepEqual(riskReasons(context), []);
});

test('only open issues this one blocks count as blocked work', () => {
  const context = buildIssueContext(issue({
    links: [
      blocks(linked('SAFE-2')),
      blocks(linked('SAFE-3', { category: 'done' })),
      blockedBy(linked('SAFE-4')),
      relates(linked('SAFE-5')),
    ],
  }), done, NOW);
  assert.equal(context.blocksOpenIssues, 1);
});

test('open linked incidents are counted whatever the link type', () => {
  const context = buildIssueContext(issue({
    links: [relates(linked('OPS-1', { type: 'Incident' })), blockedBy(linked('OPS-2', { type: 'Incident', category: 'done' }))],
  }), done, NOW);
  assert.equal(context.openLinkedIncidents, 1);
});

test('the nearest unreleased fix version sets the release countdown', () => {
  const context = buildIssueContext(issue({
    fixVersions: [
      { name: '1.0', released: true, releaseDate: '2026-11-26' },
      { name: '2.0', released: false, releaseDate: '2026-12-20' },
      { name: '1.1', released: false, releaseDate: '2026-11-28' },
      { name: 'later', released: false },
    ],
  }), done, NOW);
  assert.equal(context.releaseDueInDays, 3);
  const overdue = buildIssueContext(issue({ fixVersions: [{ released: false, releaseDate: '2026-11-01' }] }), done, NOW);
  assert.equal(overdue.releaseDueInDays, 0);
});

test('risk reasons explain a risky close in plain words', () => {
  const context = buildIssueContext(issue({
    priority: 'Highest',
    links: [blocks(linked('SAFE-2')), relates(linked('OPS-1', { type: 'Incident' }))],
    fixVersions: [{ released: false, releaseDate: '2026-11-26' }],
  }), done, NOW);
  assert.deepEqual(riskReasons(context), [
    'Moves to Done (a done status)',
    'Highest priority Bug',
    'Blocks 1 open issue',
    'Linked to 1 open incident',
    'Fix version is due in 1 day',
  ]);
});

test('drift lists exactly the facts that changed', () => {
  const before = buildIssueContext(issue(), done, NOW);
  assert.deepEqual(contextDrift(before, { ...before }), []);
  assert.deepEqual(contextDrift(before, { ...before, priority: 'Highest', blocksOpenIssues: 2 }), [
    'blocksOpenIssues: 0 → 2',
    'priority: "Medium" → "Highest"',
  ]);
});
