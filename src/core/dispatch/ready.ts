import type { Card } from '../model/card';
import { FINISHED_STATUSES } from '../model/card';
import type { AgentRuntimeFile } from '../model/agent';
import type { Config } from '../config/schema';
import type { DagModel } from '../model/dag';
import { buildDag } from '../dag/build';
import { findScopeConflict } from '../dag/conflict';
import { occupiedSlots } from '../agents/status';

export interface DispatchBlocker {
  message: string;
  forceable: boolean;
}

export interface DispatchCheckInput {
  card: Card;
  cards: Card[];
  config: Config;
  now?: Date;
  agents: AgentRuntimeFile[];
  cardCheckErrorCount: number;
  specs: Record<string, { status: string; version: number }>;
  planExists: boolean;
  planApproved: boolean;
  dag?: DagModel;
}

export interface DispatchCheckResult {
  ok: boolean;
  blockers: DispatchBlocker[];
  dag: DagModel;
}

export function toDagCards(cards: Card[]) {
  return cards.map((c) => ({
    id: c.id,
    title: c.title,
    type: c.type,
    dependsOn: c.dependsOn,
    writeScope: c.writeScope,
    size: c.size,
    status: c.status,
    estimatedFiles: c.estimatedFiles,
  }));
}

export function wipCounts(cards: Card[]): { inProgress: number; inReview: number } {
  return {
    inProgress: cards.filter((c) => c.status === 'in_progress' || c.status === 'verified').length,
    inReview: cards.filter((c) => c.status === 'reviewed').length,
  };
}

export function checkContractRefs(card: Card, specs: Record<string, { status: string; version: number }>): string[] {
  const out: string[] = [];
  for (const ref of card.contractRefs) {
    const spec = specs[ref.spec];
    if (!spec) out.push(`契约引用 ${ref.spec}@v${ref.version} 的规格不存在`);
    else if (spec.status !== 'frozen') out.push(`契约引用 ${ref.spec} 的规格状态为 ${spec.status}（需 frozen）`);
    else if (Number(ref.version) !== Number(spec.version)) out.push(`契约引用 ${ref.spec}@v${ref.version} 与当前版本 v${spec.version} 不一致`);
  }
  return out;
}

export function checkDispatch(input: DispatchCheckInput): DispatchCheckResult {
  const { card, cards, config } = input;
  const now = input.now ?? new Date();
  const blockers: DispatchBlocker[] = [];
  const dag = input.dag ?? buildDag(toDagCards(cards), config);

  if (input.cardCheckErrorCount > 0) {
    blockers.push({ message: `card check 有 ${input.cardCheckErrorCount} 个 error → gatelane card check ${card.id}`, forceable: false });
  }
  if (!['ready', 'planned'].includes(card.status)) {
    blockers.push({ message: `卡片状态为 ${card.status}，只有 ready/planned 可以派单`, forceable: false });
  }
  const unfinished = card.dependsOn.filter((d) => {
    const dep = cards.find((c) => c.id === d);
    return !dep || !FINISHED_STATUSES.includes(dep.status);
  });
  if (unfinished.length) {
    blockers.push({ message: `依赖未完成（需 merged/done）：${unfinished.join('、')}`, forceable: false });
  }
  for (const msg of checkContractRefs(card, input.specs)) blockers.push({ message: msg, forceable: false });
  if (card.plan.required && !input.planApproved) {
    blockers.push({ message: `本卡需人审计划 → gatelane plan approve ${card.id} --by <you>`, forceable: false });
  }

  const wip = wipCounts(cards);
  if (wip.inProgress >= config.wip.in_progress) {
    blockers.push({ message: `WIP 已满（in_progress ${wip.inProgress}/${config.wip.in_progress}），等待合并或用 --force`, forceable: true });
  }
  if (wip.inReview >= config.wip.in_review) {
    blockers.push({ message: `在审卡已达上限（in_review ${wip.inReview}/${config.wip.in_review}），等待合并或用 --force`, forceable: true });
  }
  const usedSlots = occupiedSlots(input.agents, config, now);
  if (usedSlots >= config.agents.max_total) {
    blockers.push({ message: `Agent 槽位已满（${usedSlots}/${config.agents.max_total}），等待某个 Agent 退出或心跳过期，或用 --force`, forceable: true });
  }
  const level = dag.levels[card.id];
  if (level !== undefined) {
    const peers = cards.filter((c) => c.id !== card.id && dag.levels[c.id] === level && !FINISHED_STATUSES.includes(c.status) && c.status !== 'rejected');
    for (const peer of peers) {
      const conflict = findScopeConflict(card, peer);
      if (conflict) {
        blockers.push({ message: `与同波卡 ${peer.id} 写入范围冲突（${conflict.entries[0]} ↔ ${conflict.entries[1]}），用 --force 可越过`, forceable: true });
      }
    }
  }
  return { ok: blockers.length === 0, blockers, dag };
}

export interface NextCandidate {
  card: Card;
  wave: number;
  critical: boolean;
}

export function nextCandidates(cards: Card[], config: Config, onlyId?: string): { candidates: NextCandidate[]; wipFull: boolean; dag: DagModel } {
  const dag = buildDag(toDagCards(cards), config);
  const wip = wipCounts(cards);
  const wipFull = wip.inProgress >= config.wip.in_progress;
  if (wipFull) return { candidates: [], wipFull, dag };
  const crit = new Set(dag.criticalPath);
  const active = cards.filter((c) => ['in_progress', 'verified', 'reviewed'].includes(c.status));
  const eligible = cards.filter((c) => {
    if (onlyId && c.id !== onlyId) return false;
    if (!['ready', 'planned'].includes(c.status)) return false;
    return c.dependsOn.every((d) => {
      const dep = cards.find((x) => x.id === d);
      return !!dep && FINISHED_STATUSES.includes(dep.status);
    });
  });
  const sorted = eligible.sort((a, b) => {
    const wa = dag.levels[a.id] ?? 99;
    const wb = dag.levels[b.id] ?? 99;
    if (wa !== wb) return wa - wb;
    const ca = crit.has(a.id) ? 0 : 1;
    const cb = crit.has(b.id) ? 0 : 1;
    if (ca !== cb) return ca - cb;
    return a.id.localeCompare(b.id);
  });
  const chosen: Card[] = [];
  for (const c of sorted) {
    const conflictActive = active.some((p) => findScopeConflict(c, p));
    const conflictChosen = chosen.some((p) => findScopeConflict(c, p));
    if (conflictActive || conflictChosen) continue;
    chosen.push(c);
  }
  return {
    candidates: chosen.map((card) => ({ card, wave: dag.levels[card.id] ?? 1, critical: crit.has(card.id) })),
    wipFull,
    dag,
  };
}
