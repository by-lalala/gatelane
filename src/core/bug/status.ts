import type { BugFixMode, BugMeta, BugStatus } from './model';
import { BUG_STATUS_LABELS } from './model';

export type BugAction =
  | 'save'
  | 'confirm'
  | 'reject'
  | 'duplicate'
  | 'wontfix'
  | 'analyze'
  | 'split'
  | 'start'
  | 'submitVerify'
  | 'rejectVerification'
  | 'mergeBranch'
  | 'close'
  | 'reopen';

export const BUG_ACTIONS: BugAction[] = [
  'save',
  'confirm',
  'reject',
  'duplicate',
  'wontfix',
  'analyze',
  'split',
  'start',
  'submitVerify',
  'rejectVerification',
  'mergeBranch',
  'close',
  'reopen',
];

export interface BugActionPermission {
  ok: boolean;
  reason?: string;
}

export function canPerformBug(meta: Pick<BugMeta, 'status' | 'fixMode'>, action: BugAction): BugActionPermission {
  const s = meta.status;
  const label = BUG_STATUS_LABELS[s] ?? s;
  switch (action) {
    case 'save':
      if (s === 'new' || s === 'confirmed' || s === 'analyzing') return { ok: true };
      return { ok: false, reason: `当前状态「${label}」下缺陷单只读` };
    case 'confirm':
      if (s !== 'new') return { ok: false, reason: `只有待分诊（new）的缺陷可以确认（当前 ${label}）` };
      return { ok: true };
    case 'reject':
    case 'wontfix':
      if (s !== 'new' && s !== 'confirmed') return { ok: false, reason: `只有待分诊或已确认的缺陷可以标记（当前 ${label}）` };
      return { ok: true };
    case 'duplicate':
      if (s !== 'new' && s !== 'confirmed') return { ok: false, reason: `只有待分诊或已确认的缺陷可以标记为重复（当前 ${label}）` };
      return { ok: true };
    case 'analyze':
      if (s !== 'confirmed') return { ok: false, reason: '缺陷需处于「已确认」状态才能开始复现定位' };
      if (meta.fixMode === 'hotfix') {
        return { ok: false, reason: 'hotfix 快速通道跳过独立「复现定位」状态，请生成修复卡后直接开始修复' };
      }
      return { ok: true };
    case 'split':
      if (s !== 'confirmed' && s !== 'analyzing') {
        return { ok: false, reason: `只有已确认或复现定位阶段可以生成修复卡（当前 ${label}）` };
      }
      return { ok: true };
    case 'start':
      if (meta.fixMode === 'hotfix') {
        if (s !== 'confirmed') return { ok: false, reason: `hotfix 快速通道需在「已确认」状态直接开始修复（当前 ${label}）` };
        return { ok: true };
      }
      if (s !== 'analyzing') return { ok: false, reason: `标准流程需先在「复现定位」阶段完成复现与根因分析后开始修复（当前 ${label}）` };
      return { ok: true };
    case 'submitVerify':
      if (s !== 'fixing') return { ok: false, reason: `只有「修复中」的缺陷可以提交验证（当前 ${label}）` };
      return { ok: true };
    case 'rejectVerification':
      if (s !== 'verifying') return { ok: false, reason: `只有「待验证」的缺陷可以退回修复（当前 ${label}）` };
      return { ok: true };
    case 'mergeBranch':
      if (s !== 'verifying') return { ok: false, reason: `只有「待验证」的缺陷可以合并修复分支（当前 ${label}）` };
      return { ok: true };
    case 'close':
      if (s !== 'verifying') return { ok: false, reason: `只有「待验证」的缺陷可以关闭（当前 ${label}）` };
      return { ok: true };
    case 'reopen':
      if (s === 'duplicate') return { ok: false, reason: '重复缺陷不可直接重开，请重新创建缺陷或指向主缺陷' };
      if (s !== 'closed' && s !== 'rejected' && s !== 'wontfix') {
        return { ok: false, reason: `只有已关闭 / 已拒绝 / 暂不修复的缺陷可以重新打开（当前 ${label}）` };
      }
      return { ok: true };
    default:
      return { ok: false, reason: '未知操作' };
  }
}

export interface BugProgress {
  total: number;
  done: number;
  verified: number;
  percent: number;
}

export function computeBugProgress(linkedCards: { status: string; humanVerified?: boolean }[]): BugProgress {
  let done = 0;
  let verified = 0;
  for (const c of linkedCards) {
    if (c.status === 'done') done++;
    if (c.humanVerified) verified++;
  }
  const total = linkedCards.length;
  return { total, done, verified, percent: total ? Math.round((done / total) * 100) : 0 };
}

export function isBugEditable(status: BugStatus): boolean {
  return status === 'new' || status === 'confirmed' || status === 'analyzing';
}

export function isBugOpen(status: BugStatus): boolean {
  return status !== 'closed' && status !== 'rejected' && status !== 'duplicate' && status !== 'wontfix';
}

export function isHotfixAllowed(severity: string): boolean {
  return severity === 'S1' || severity === 'S2';
}
