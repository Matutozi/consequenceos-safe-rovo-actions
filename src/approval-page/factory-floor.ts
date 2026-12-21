// The factory floor: what the agent did in each stage of the software
// lifecycle, and where people stepped in. Built from the audit log only,
// so it shows exactly what was recorded. Plain TypeScript.

import { ACTIONS } from '../app-config';
import type { AuditEntry } from '../gate/audit';
import type { Verdict } from '../gate/types';

export type Stage = 'plan' | 'triage' | 'deliver' | 'cleanup';

export const STAGES: Array<{ stage: Stage; label: string; actions: string[] }> = [
  { stage: 'plan', label: 'Plan', actions: [ACTIONS.CREATE_STORIES, ACTIONS.SUMMARISE_OPEN_ISSUES] },
  { stage: 'triage', label: 'Triage', actions: [ACTIONS.TRIAGE_ISSUES] },
  { stage: 'deliver', label: 'Deliver', actions: [ACTIONS.BULK_TRANSITION, ACTIONS.CHECK_RELEASE, ACTIONS.RELEASE_VERSION] },
  { stage: 'cleanup', label: 'Clean up', actions: [ACTIONS.DELETE_ISSUES] },
];

export interface StageView {
  stage: Stage;
  label: string;
  allowed: number;
  held: number;
  denied: number;
  approved: number;
  rejected: number;
  ranOnApproval: number;
  latest: { summary: string; verdict: Verdict; score: number | null; at: number } | null;
}

export interface FactoryFloor {
  stages: StageView[];
  decisions: number; // gate decisions in all stages
  held: number;
  approvals: number; // approvals and rejections by people
  onOwnRequest: number; // approvals and rejections by the person who asked
}

const stageOf = new Map(STAGES.flatMap((s) => s.actions.map((a) => [a, s.stage] as const)));

export function factoryFloor(entries: AuditEntry[]): FactoryFloor {
  const views = new Map<Stage, StageView>(
    STAGES.map((s) => [
      s.stage,
      { stage: s.stage, label: s.label, allowed: 0, held: 0, denied: 0, approved: 0, rejected: 0, ranOnApproval: 0, latest: null },
    ]),
  );
  let onOwnRequest = 0;

  for (const e of entries) {
    const stage = stageOf.get(e.action);
    const view = stage ? views.get(stage) : undefined;
    if (!view) continue; // for example check-approvals, which belongs to no stage
    if (e.type === 'decision') {
      if (e.verdict === 'allow') view.allowed++;
      else if (e.verdict === 'ask') view.held++;
      else view.denied++;
      if (e.verdict === 'allow' && e.approvedBy) view.ranOnApproval++;
      if (!view.latest || e.at >= view.latest.at) view.latest = { summary: e.summary, verdict: e.verdict, score: e.score, at: e.at };
    } else if (e.type === 'approval') {
      if (e.decision === 'approved') view.approved++;
      else view.rejected++;
      if (e.actor === e.requestedBy) onOwnRequest++; // rejections too, not only self-approvals
    }
  }

  const stages = [...views.values()];
  const sum = (fn: (v: StageView) => number) => stages.reduce((n, v) => n + fn(v), 0);
  return {
    stages,
    decisions: sum((v) => v.allowed + v.held + v.denied),
    held: sum((v) => v.held),
    approvals: sum((v) => v.approved + v.rejected),
    onOwnRequest,
  };
}
