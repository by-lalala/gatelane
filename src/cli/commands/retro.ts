import path from 'node:path';
import type { Command } from 'commander';
import { writeFileAtomic } from '../../adapters/fs/atomic';
import { aggregateMetrics } from '../../core/metrics/aggregate';
import { collectRetro } from '../../core/retro/collect';
import { renderRetroMarkdown, renderRulesDraft } from '../../core/retro/render';
import { loadProject, loadEventsFor, appendProjectEvent } from '../helpers';
import { emit } from '../../shared/output';
import { dateOnly } from '../../shared/time';
import { paint } from '../../shared/logger';

export function registerRetro(program: Command): void {
  program
    .command('retro')
    .description('生成复盘草稿与规则回写建议')
    .option('--since <date>', '只统计该日期之后的事件')
    .option('--draft-rules', '额外生成规则草稿（不修改 AGENTS.md）')
    .action(async (options, cmd) => {
      const { root, paths } = await loadProject();
      const events = await loadEventsFor(root);
      const data = collectRetro(events, options.since);
      const metrics = aggregateMetrics(events);
      const date = dateOnly(new Date());
      const md = renderRetroMarkdown(data, metrics, date);
      const retroPath = path.join(paths.retro, `${date}.md`);
      await writeFileAtomic(retroPath, md);
      let draftPath: string | null = null;
      if (options.draftRules) {
        draftPath = path.join(paths.retro, `${date}-rules-draft.md`);
        await writeFileAtomic(draftPath, renderRulesDraft(data, metrics, date));
      }
      const rel = path.relative(root, retroPath).replace(/\\/g, '/');
      await appendProjectEvent(root, 'retro_created', { file: rel, cards: data.cards, ...(draftPath ? { rules_draft: path.relative(root, draftPath).replace(/\\/g, '/') } : {}) }, null);
      const lines = [md];
      lines.push('');
      lines.push(`${paint.green('✓')} 已写入 ${rel}${draftPath ? ` 与 ${path.relative(root, draftPath).replace(/\\/g, '/')}` : ''}`);
      emit(cmd, 'retro', {
        ok: true,
        data: { file: rel, rulesDraft: draftPath ? path.relative(root, draftPath).replace(/\\/g, '/') : null, data, metrics },
        human: lines.join('\n'),
      });
    });
}
