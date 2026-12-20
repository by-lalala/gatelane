import path from 'node:path';
import type { Command } from 'commander';
import { writeFileAtomic } from '../../adapters/fs/atomic';
import { aggregateMetrics, renderMetricsMarkdown } from '../../core/metrics/aggregate';
import { loadProject, loadEventsFor } from '../helpers';
import { emit } from '../../shared/output';

export function registerMetrics(program: Command): void {
  program
    .command('metrics')
    .description('从 events.jsonl 聚合指标表并写入 metrics/snapshot.md')
    .action(async (_options, cmd) => {
      const { root, paths } = await loadProject();
      const events = await loadEventsFor(root);
      const snapshot = aggregateMetrics(events);
      const md = renderMetricsMarkdown(snapshot);
      await writeFileAtomic(paths.snapshot, md);
      emit(cmd, 'metrics', { ok: true, data: snapshot, human: md });
    });
}
