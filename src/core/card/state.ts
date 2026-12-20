import type { Card, CardStatus } from '../model/card';
import { FINISHED_STATUSES } from '../model/card';
import type { ManualEvidence, VerifyEvidence } from '../model/evidence';
import type { Config } from '../config/schema';
import { reconcileAc } from '../verify/ac';
import { hasHumanVerification } from '../verify/evidence';

export interface TransitionContext {
  card: Card;
  target: CardStatus;
  reason?: string;
  by?: string;
  config: Config;
  cardsById: Record<string, Card>;
  cardCheckErrors: number;
  planExists: boolean;
  planApproved: boolean;
  verifyEvidence: VerifyEvidence | null;
  manual: ManualEvidence | null;
  headSha: string;
  reviewApproved: boolean;
  gatePassedAtHead: boolean;
  inProgressCount: number;
  inReviewCount: number;
}

export interface TransitionResult {
  ok: boolean;
  missing: string[];
}

export function validateTransition(ctx: TransitionContext): TransitionResult {
  const { card, target, config } = ctx;
  const missing: string[] = [];
  const from = card.status;

  const checkPlanGate = () => {
    if (!ctx.planExists) {
      missing.push(`缺少计划文件 plans/${card.id}.md（先按 prompts/plan.md 产出计划）`);
    } else if (card.plan.required && !ctx.planApproved) {
      missing.push(`计划未批准 → gatelane plan approve ${card.id} --by <you>`);
    }
  };

  switch (target) {
    case 'ready': {
      if (ctx.cardCheckErrors > 0) missing.push(`card check 仍有 ${ctx.cardCheckErrors} 个 error → gatelane card check ${card.id}`);
      if (!['backlog', 'blocked', 'rejected'].includes(from)) missing.push(`只允许从 backlog/blocked/rejected 迁移到 ready（当前 ${from}）`);
      break;
    }
    case 'planned': {
      if (!['ready', 'backlog'].includes(from)) missing.push(`只允许从 ready/backlog 迁移到 planned（当前 ${from}）`);
      checkPlanGate();
      break;
    }
    case 'in_progress': {
      if (!['ready', 'planned'].includes(from)) missing.push(`只允许从 ready/planned 迁移到 in_progress（当前 ${from}）`);
      const unfinished = card.dependsOn.filter((d) => {
        const dep = ctx.cardsById[d];
        return !dep || !FINISHED_STATUSES.includes(dep.status);
      });
      if (unfinished.length) missing.push(`依赖尚未 merged/done：${unfinished.join('、')}`);
      if (ctx.inProgressCount >= config.wip.in_progress) missing.push(`WIP 已满（${ctx.inProgressCount}/${config.wip.in_progress}），等待合并或 --force 走 dispatch`);
      checkPlanGate();
      break;
    }
    case 'verified': {
      if (from !== 'in_progress') missing.push(`只允许从 in_progress 迁移到 verified（当前 ${from}）`);
      if (!ctx.verifyEvidence) {
        missing.push(`缺少 evidence/${card.id}/verify.json → gatelane verify ${card.id}`);
      } else {
        if (!ctx.verifyEvidence.passed) missing.push('verify 未通过（passed=false）');
        if (ctx.verifyEvidence.head_sha !== ctx.headSha) missing.push('verify.json 的 head 与当前 HEAD 不一致（提交后需重新 verify）');
        const recs = reconcileAc(card, ctx.verifyEvidence, ctx.manual);
        for (const r of recs) {
          if (r.status !== 'PASS') missing.push(`AC ${r.ac} 未覆盖：${r.detail}`);
        }
      }
      break;
    }
    case 'reviewed': {
      if (from !== 'verified') missing.push(`只允许从 verified 迁移到 reviewed（当前 ${from}）`);
      if (!ctx.reviewApproved) missing.push(`缺少评审通过记录 → gatelane review record ${card.id} --by <you> --approve`);
      break;
    }
    case 'merged': {
      if (from !== 'reviewed') missing.push(`只允许从 reviewed 迁移到 merged（当前 ${from}）`);
      if (!ctx.gatePassedAtHead) missing.push(`当前 HEAD（${ctx.headSha.slice(0, 7)}）没有通过的 gate pr 记录 → gatelane gate pr --card ${card.id}`);
      if (!ctx.by) missing.push('缺少合并人 → 加 --by <name>');
      if (ctx.inReviewCount > config.wip.in_review) missing.push(`in_review 超过上限（${ctx.inReviewCount}/${config.wip.in_review}）`);
      break;
    }
    case 'done': {
      if (from !== 'merged') missing.push(`只允许从 merged 迁移到 done（当前 ${from}）`);
      if (!hasHumanVerification(ctx.manual)) missing.push(`缺少人工验证记录（卡片必须由人验证通过后才能验收完毕）→ gatelane card human-verify ${card.id} --by <you>`);
      break;
    }
    case 'blocked': {
      if (!ctx.reason) missing.push('进入 blocked 必须提供 --reason <text>');
      if (!card.plan) missing.push('invalid card');
      break;
    }
    case 'rejected': {
      if (!['in_progress', 'verified', 'reviewed'].includes(from)) missing.push(`只允许从 in_progress/verified/reviewed 迁移到 rejected（当前 ${from}）`);
      if (!ctx.reason) missing.push('进入 rejected 必须提供 --reason <text>');
      break;
    }
    default:
      missing.push(`不支持的目标状态：${target}`);
  }
  return { ok: missing.length === 0, missing };
}

export function transitionEventData(from: CardStatus, to: CardStatus, opts: { by?: string; reason?: string; force?: boolean } = {}): Record<string, unknown> {
  return {
    from,
    to,
    ...(opts.by ? { by: opts.by } : {}),
    ...(opts.reason ? { reason: opts.reason } : {}),
    ...(opts.force ? { force: true } : {}),
  };
}
