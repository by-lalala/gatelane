import type { Command } from 'commander';
import { summarizeStatus, renderStatusText } from '../../core/status/summarize';
import { loadProject, loadCardEntries, loadEventsFor } from '../helpers';
import { emit } from '../../shared/output';

export function registerStatus(program: Command): void {
  program
    .command('status')
    .description('终端看板：卡状态、WIP、阻塞、Gate 统计与下一步')
    .action(async (_options, cmd) => {
      const { root, config } = await loadProject();
      const entries = await loadCardEntries(root);
      const events = await loadEventsFor(root);
      const summary = summarizeStatus({
        project: config.project.name,
        cards: entries.map((e) => e.card),
        config,
        events,
        now: new Date(),
      });
      emit(cmd, 'status', { ok: true, data: summary, human: renderStatusText(summary) });
    });
}
