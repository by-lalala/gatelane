import type { Card } from '../model/card';
import { EDITABLE_DEP_STATUSES } from '../model/card';
import type { Config } from '../config/schema';
import type { GatelaneEvent } from '../model/event';
import type { AgentRuntimeFile } from '../model/agent';
import type { FlowRuntime } from '../model/flow';
import type { BoardSnapshot } from '../model/board';
import { buildDag } from '../dag/build';
import type { ContractRegistryEntry } from '../rules/dag/registry';
import { summarizeAgents } from '../agents/status';
import { wipCounts, toDagCards } from '../dispatch/ready';
import { isoNow } from '../../shared/time';

export interface SnapshotInput {
  project: string;
  config: Config;
  cards: Card[];
  hashByCard: Record<string, string>;
  events: GatelaneEvent[];
  agentFiles: AgentRuntimeFile[];
  flowRuntimes?: FlowRuntime[];
  contractRegistry?: ContractRegistryEntry[];
  now?: Date;
  seq: number;
}

export function buildBoardSnapshot(input: SnapshotInput): BoardSnapshot {
  const now = input.now ?? new Date();
  const cards = [...input.cards].sort((a, b) => a.id.localeCompare(b.id));
  const dag = buildDag(toDagCards(cards), input.config, { contractRegistry: input.contractRegistry });
  const crit = new Set(dag.criticalPath);
  const agentSummary = summarizeAgents(input.agentFiles, input.config, now);
  const wip = wipCounts(cards);

  const byStatus: Record<string, number> = {
    backlog: 0,
    ready: 0,
    planned: 0,
    in_progress: 0,
    verified: 0,
    reviewed: 0,
    merged: 0,
    done: 0,
    blocked: 0,
    rejected: 0,
  };
  for (const c of cards) byStatus[c.status] = (byStatus[c.status] ?? 0) + 1;

  const flowByCard = new Map<string, FlowRuntime>();
  for (const fr of input.flowRuntimes ?? []) flowByCard.set(fr.card, fr);

  return {
    seq: input.seq,
    generatedAt: isoNow(now),
    project: input.project,
    counts: {
      workingAgents: agentSummary.slots.working,
      slots: { used: agentSummary.slots.used, total: input.config.agents.max_total },
      wip: {
        inProgress: wip.inProgress,
        inReview: wip.inReview,
        limitInProgress: input.config.wip.in_progress,
        limitInReview: input.config.wip.in_review,
      },
      blocked: byStatus.blocked,
      byStatus,
    },
    cards: cards.map((c) => {
      const fr = flowByCard.get(c.id);
      const base = {
        id: c.id,
        title: c.title,
        type: c.type,
        status: c.status,
        risk: c.risk,
        size: c.size,
        wave: dag.levels[c.id] ?? null,
        critical: crit.has(c.id),
        dependsOn: [...c.dependsOn],
        writeScope: [...c.writeScope],
        locked: !EDITABLE_DEP_STATUSES.includes(c.status),
        cardHash: input.hashByCard[c.id] ?? '',
        requirement: c.requirement ?? null,
        bug: c.bug ?? null,
        agentRole: c.agentRole ?? null,
      };
      if (fr && !['completed', 'aborted'].includes(fr.status)) {
        return { ...base, flow: { id: fr.flowId, step: fr.step, attempt: fr.attempt, max: fr.maxAttempts, status: fr.status } };
      }
      return base;
    }),
    agents: agentSummary.agents.map((a) => ({
      card: a.card,
      agent: a.agent,
      state: a.state,
      ...(a.step ? { step: a.step } : {}),
      ...(a.branch ? { branch: a.branch } : {}),
      ...(a.worktree ? { worktree: a.worktree } : {}),
      ...(a.role_id ? { roleId: a.role_id } : {}),
      ...(a.model ? { model: a.model } : {}),
      ...(a.tokens_used !== undefined ? { tokensUsed: a.tokens_used } : {}),
      alive: a.alive,
      stale: a.stale,
      category: a.category,
      heartbeatAgeMs: a.heartbeatAgeMs,
    })),
    dag: {
      waves: dag.waves,
      criticalPath: dag.criticalPath,
      conflicts: dag.conflicts,
      issues: dag.issues,
    },
    events: input.events.slice(-50).map((e) => ({ ts: e.ts, event: e.event, card: e.card, data: e.data })),
    ...(agentSummary.warnings.length ? { warnings: agentSummary.warnings } : {}),
  };
}
