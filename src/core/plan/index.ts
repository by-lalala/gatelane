import { parseFrontmatter, updateFrontmatterFields } from '../../adapters/fs/frontmatter';
import type { PlanDoc } from '../model/plan';
import { finding, type RuleFinding } from '../rules/registry';
import { isoNow } from '../../shared/time';

export const REQUIRED_PLAN_SECTIONS = ['实施计划', '风险与应对'];

export function parsePlan(raw: string, filePath: string): PlanDoc {
  const { data, body } = parseFrontmatter(raw);
  const id = String(data.id ?? data.card ?? filePath.split(/[\\/]/).pop()?.replace(/\.md$/, '') ?? '');
  return {
    id,
    card: String(data.card ?? data.id ?? id),
    status: (data.status ?? 'draft') as PlanDoc['status'],
    approvedBy: data.approved_by ?? null,
    approvedAt: data.approved_at ?? null,
    body,
    raw,
    filePath,
    data,
  };
}

export function checkPlanDoc(plan: PlanDoc): RuleFinding[] {
  const out: RuleFinding[] = [];
  for (const sec of REQUIRED_PLAN_SECTIONS) {
    const re = new RegExp(`^#{1,3}\\s+.*${sec}`, 'm');
    if (!re.test(plan.body)) {
      out.push(finding('PLAN', 'error', `计划缺少章节「${sec}」`, { target: plan.filePath, hint: `按 plans 模板补充「## ${sec}」` }));
    }
  }
  return out;
}

export function buildApprovedPlan(raw: string, by: string, now: Date = new Date()): string {
  return updateFrontmatterFields(raw, {
    status: 'approved',
    approved_by: by,
    approved_at: isoNow(now),
  });
}
