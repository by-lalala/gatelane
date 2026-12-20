import type { RequirementMeta, RequirementStatus } from './model';
import { REQUIREMENT_STEPS } from './model';

export type RequirementAction = 'save' | 'ai-optimize' | 'confirm' | 'split' | 'submit-split' | 'import-cards' | 'start' | 'complete';

export interface ActionPermission {
  ok: boolean;
  reason?: string;
}

export function canPerform(meta: Pick<RequirementMeta, 'status' | 'aiState'>, action: RequirementAction): ActionPermission {
  const s = meta.status;
  switch (action) {
    case 'save':
      if (s === 'draft') return { ok: true };
      if (s === 'ai_review') {
        if (meta.aiState === 'running') return { ok: false, reason: 'AI 优化进行中，完成后再编辑保存' };
        return { ok: true };
      }
      return { ok: false, reason: `当前状态「${s}」下文档只读` };
    case 'ai-optimize':
      if (meta.aiState === 'running') return { ok: false, reason: 'AI 优化正在进行中，请等待完成' };
      if (s === 'draft' || s === 'ai_review') return { ok: true };
      return { ok: false, reason: `只有草稿或待审阅（AI 优化）阶段可以发起 AI 优化（当前 ${s}）` };
    case 'confirm':
      if (s !== 'ai_review') return { ok: false, reason: '需求需先完成 AI 优化并处于「AI 优化（待审阅）」状态' };
      if (meta.aiState !== 'done') return { ok: false, reason: 'AI 优化尚未完成，不能确认' };
      return { ok: true };
    case 'split':
      if (s !== 'confirmed') return { ok: false, reason: '需求需先由人工确认后才能提交 Agent 拆卡' };
      return { ok: true };
    case 'submit-split':
      if (s !== 'splitting') return { ok: false, reason: '需求需处于「任务拆分」状态才能写入拆卡结果' };
      return { ok: true };
    case 'import-cards':
      if (s !== 'splitting') return { ok: false, reason: '需求需处于「任务拆分」状态才能导入拆卡结果' };
      return { ok: true };
    case 'start':
      if (s !== 'splitting') return { ok: false, reason: '需求需处于「任务拆分」状态，且已导入并审核任务卡后才能开始执行' };
      return { ok: true };
    case 'complete':
      if (s !== 'developing') return { ok: false, reason: '只有「开发中」的需求才能确认开发完毕' };
      return { ok: true };
    default:
      return { ok: false, reason: '未知操作' };
  }
}

export interface RequirementProgress {
  total: number;
  done: number;
  inProgress: number;
  blocked: number;
  todo: number;
  percent: number;
  allDone: boolean;
}

/** Only human-accepted cards (done = 验收完毕) count as done for requirement progress. */
const DONE = new Set(['done']);
/** merged still awaits final acceptance; verified/reviewed are actively in the flow. */
const ACTIVE = new Set(['in_progress', 'verified', 'reviewed', 'merged']);

export function computeRequirementProgress(linkedCards: { status: string }[]): RequirementProgress {
  let done = 0;
  let inProgress = 0;
  let blocked = 0;
  let todo = 0;
  for (const c of linkedCards) {
    if (DONE.has(c.status)) done++;
    else if (ACTIVE.has(c.status)) inProgress++;
    else if (c.status === 'blocked') blocked++;
    else todo++;
  }
  const total = linkedCards.length;
  return {
    total,
    done,
    inProgress,
    blocked,
    todo,
    percent: total ? Math.round((done / total) * 100) : 0,
    allDone: total > 0 && done === total,
  };
}

export interface CardCompletionCheckItem {
  id: string;
  status: string;
  humanVerified: boolean;
}

export interface RequirementCompletionCheck {
  ok: boolean;
  blockers: string[];
}

/**
 * A requirement can only be confirmed 开发完毕 (completed) when every linked card is
 * 验收完毕 (status=done) AND carries a human verification record.
 */
export function checkRequirementComplete(linked: CardCompletionCheckItem[]): RequirementCompletionCheck {
  const blockers: string[] = [];
  if (!linked.length) {
    blockers.push('还没有关联任务卡，无法确认开发完毕');
    return { ok: false, blockers };
  }
  for (const c of linked) {
    if (c.status !== 'done') {
      blockers.push(`任务卡 ${c.id} 尚未验收完毕（当前状态：${c.status}）`);
    } else if (!c.humanVerified) {
      blockers.push(`任务卡 ${c.id} 缺少人工验证记录（验收完毕前必须由人验证通过）`);
    }
  }
  return { ok: blockers.length === 0, blockers };
}

/**
 * Effective status: completed is no longer auto-derived — a requirement stays 开发中 until a
 * human confirms 开发完毕 via the `complete` action once all cards are accepted.
 */
export function effectiveStatus(meta: Pick<RequirementMeta, 'status'>, _linkedCards?: { status: string }[]): RequirementStatus {
  return meta.status;
}

export interface RequirementStepState {
  key: RequirementStatus;
  label: string;
  done: boolean;
  active: boolean;
}

export function stepStates(status: RequirementStatus): RequirementStepState[] {
  const idx = REQUIREMENT_STEPS.findIndex((s) => s.key === status);
  return REQUIREMENT_STEPS.map((s, i) => ({
    key: s.key,
    label: s.label,
    done: i < idx,
    active: i === idx,
  }));
}
