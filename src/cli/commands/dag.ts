import path from 'node:path';
import type { Command } from 'commander';
import { writeFileAtomic, writeJsonAtomic } from '../../adapters/fs/atomic';
import { buildDag } from '../../core/dag/build';
import { toDagCards } from '../../core/dispatch/ready';
import { renderDagText, renderDagMarkdown, renderDagMermaid, renderDagDot, type RenderCardInfo } from '../../core/dag/render';
import { loadProject, loadCardEntries, loadRegistryEntries, formatIssuesText } from '../helpers';
import { emit } from '../../shared/output';
import { paint } from '../../shared/logger';

export function registerDag(program: Command): void {
  const dag = program.command('dag').description('DAG：建图 / 展示 / 检查');

  dag
    .command('build')
    .description('依据任务卡构建 DAG，写入 generated/dag.json')
    .action(async (_options, cmd) => {
      const { root, paths, config } = await loadProject();
      const entries = await loadCardEntries(root);
      const cards = entries.map((e) => e.card);
      const registry = await loadRegistryEntries(root);
      const model = buildDag(toDagCards(cards), config, { contractRegistry: registry });
      await writeJsonAtomic(path.join(paths.generated, 'dag.json'), model);
      const info: RenderCardInfo[] = cards.map((c) => ({ id: c.id, title: c.title, type: c.type, size: c.size, risk: c.risk }));
      const human = renderDagText(model, info, config.project.name) + `\n\n已写入 ${path.relative(root, path.join(paths.generated, 'dag.json')).replace(/\\/g, '/')}`;
      const hasError = model.issues.some((i) => i.level === 'error');
      emit(cmd, 'dag build', { ok: !hasError, data: model, issues: model.issues, human, exitCode: hasError ? 1 : 0 });
    });

  dag
    .command('show')
    .description('输出波次表 + 关键路径 + 并行分组')
    .option('--format <fmt>', 'text | md | mermaid | dot', 'text')
    .action(async (options, cmd) => {
      const { root, paths, config } = await loadProject();
      const entries = await loadCardEntries(root);
      const cards = entries.map((e) => e.card);
      const registry = await loadRegistryEntries(root);
      const model = buildDag(toDagCards(cards), config, { contractRegistry: registry });
      const info: RenderCardInfo[] = cards.map((c) => ({ id: c.id, title: c.title, type: c.type, size: c.size, risk: c.risk }));
      const fmt = String(options.format ?? 'text');
      let human: string;
      if (fmt === 'md') {
        human = renderDagMarkdown(model, info, config.project.name);
        await writeFileAtomic(path.join(paths.generated, 'dag.md'), human);
      } else if (fmt === 'mermaid') {
        human = renderDagMermaid(model, toDagCards(cards) as any);
      } else if (fmt === 'dot') {
        human = renderDagDot(model, toDagCards(cards) as any);
      } else if (fmt === 'text') {
        human = renderDagText(model, info, config.project.name);
      } else {
        human = `未知格式 ${fmt}`;
      }
      const valid = fmt === 'text' || fmt === 'md' || fmt === 'mermaid' || fmt === 'dot';
      emit(cmd, 'dag show', {
        ok: valid,
        data: { model, format: fmt },
        issues: model.issues,
        human,
        exitCode: valid ? 0 : 2,
      });
    });

  dag
    .command('check')
    .description('规则 D001–D008：环 / 冲突 / 共享文件 / 被阻塞 / WIP / 粒度 / 符号唯一')
    .action(async (_options, cmd) => {
      const { root, config } = await loadProject();
      const entries = await loadCardEntries(root);
      const cards = entries.map((e) => e.card);
      const registry = await loadRegistryEntries(root);
      const model = buildDag(toDagCards(cards), config, { contractRegistry: registry });
      const errors = model.issues.filter((i) => i.level === 'error');
      const ok = errors.length === 0;
      const human = [`dag check · ${cards.length} 张卡`, model.issues.length ? formatIssuesText(model.issues) : `  ${paint.green('✓')} 无阻断项`].join('\n');
      emit(cmd, 'dag check', {
        ok,
        data: { waves: model.waves, criticalPath: model.criticalPath, parallelGroups: model.parallelGroups, conflicts: model.conflicts, issues: model.issues },
        issues: model.issues,
        human,
        exitCode: ok ? 0 : 1,
      });
    });
}
