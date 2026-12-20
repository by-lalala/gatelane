import path from 'node:path';
import type { Command } from 'commander';
import { writeFileAtomic } from '../../adapters/fs/atomic';
import { parsePlan, checkPlanDoc, buildApprovedPlan } from '../../core/plan';
import { loadProject, loadCardEntries, requireCardEntry, loadPlan, appendProjectEvent, formatIssuesText } from '../helpers';
import { emit } from '../../shared/output';
import { paint } from '../../shared/logger';

export function registerPlan(program: Command): void {
  const plan = program.command('plan').description('计划门：查看 / 批准人审计划');

  plan
    .command('show <id>')
    .description('打印 plans/<id>.md')
    .action(async (id: string, _options, cmd) => {
      const { root } = await loadProject();
      const entries = await loadCardEntries(root);
      const card = requireCardEntry(entries, id);
      const info = await loadPlan(root, card.card.id);
      if (!info.exists || info.raw === null) {
        emit(cmd, 'plan show', {
          ok: false,
          data: { id: card.card.id, exists: false },
          issues: [],
          human: `✗ 尚未找到 .gatelane/plans/${card.card.id}.md，请先让 Agent 按 .gatelane/prompts/plan.md 产出计划`,
          exitCode: 1,
        });
        return;
      }
      emit(cmd, 'plan show', {
        ok: true,
        data: { id: card.card.id, exists: true, approved: info.approved, raw: info.raw },
        human: info.raw,
      });
    });

  plan
    .command('approve <id>')
    .description('批准人审计划')
    .requiredOption('--by <name>', '批准人')
    .action(async (id: string, options, cmd) => {
      const { root } = await loadProject();
      const entries = await loadCardEntries(root);
      const card = requireCardEntry(entries, id);
      const info = await loadPlan(root, card.card.id);
      if (!info.exists || info.raw === null || !info.plan) {
        emit(cmd, 'plan approve', {
          ok: false,
          data: { id: card.card.id, exists: false },
          issues: [],
          human: `✗ 缺少计划文件 .gatelane/plans/${card.card.id}.md，先按 prompts/plan.md 产出计划`,
          exitCode: 1,
        });
        return;
      }
      const doc = info.plan;
      if (doc.status === 'approved' && doc.approvedBy) {
        emit(cmd, 'plan approve', {
          ok: true,
          data: { id: card.card.id, status: 'approved', approvedBy: doc.approvedBy, approvedAt: doc.approvedAt, already: true },
          human: `计划 ${card.card.id} 已由 ${doc.approvedBy} 批准（${doc.approvedAt ?? ''}）`,
        });
        return;
      }
      const issues = checkPlanDoc(parsePlan(info.raw, info.filePath));
      if (issues.length) {
        emit(cmd, 'plan approve', {
          ok: false,
          data: { id: card.card.id, issues },
          issues,
          human: `✗ 计划必要章节不完整：\n${formatIssuesText(issues)}`,
          exitCode: 1,
        });
        return;
      }
      const updated = buildApprovedPlan(info.raw, String(options.by));
      await writeFileAtomic(info.filePath, updated);
      const rel = path.relative(root, info.filePath).replace(/\\/g, '/');
      await appendProjectEvent(root, 'plan_approved', { by: String(options.by), file: rel }, card.card.id);
      emit(cmd, 'plan approve', {
        ok: true,
        data: { id: card.card.id, status: 'approved', approvedBy: String(options.by), file: rel },
        human: `${paint.green('✓')} 计划 ${card.card.id} 已批准（by ${String(options.by)}）`,
      });
    });
}
