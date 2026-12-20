import path from 'node:path';
import fs from 'node:fs/promises';
import type { Command } from 'commander';
import { appendEvent, makeEvent } from '../../adapters/fs/events';
import { makeReviewEvent, type ReviewDecision } from '../../core/review';
import { loadProject, loadCardEntries, requireCardEntry } from '../helpers';
import { emit } from '../../shared/output';
import { GatelaneError } from '../../shared/errors';
import { paint } from '../../shared/logger';

export function registerReview(program: Command): void {
  const review = program.command('review').description('评审：记录评审结论');

  review
    .command('record <id>')
    .description('记录评审通过与评审人，或打回')
    .requiredOption('--by <name>', '评审人')
    .option('--approve', '评审通过')
    .option('--reject', '评审打回')
    .option('--note <text>', '评审备注')
    .option('--reason <text>', '打回原因（--reject 时必填）')
    .option('--ai-summary <file>', 'AI 初审结论文件，附在事件中')
    .action(async (id: string, options, cmd) => {
      const approve = !!options.approve;
      const reject = !!options.reject;
      if (approve === reject) throw new GatelaneError('USAGE', '必须且只能指定 --approve 或 --reject 之一');
      const { root, paths } = await loadProject();
      const entries = await loadCardEntries(root);
      const card = requireCardEntry(entries, id);
      let note: string | undefined = options.note;
      if (reject) {
        const reason = options.reason ?? options.note;
        if (!reason) throw new GatelaneError('USAGE', '打回必须提供 --reason <text>（或 --note）', `gatelane review record ${card.card.id} --by <you> --reject --reason "<原因>"`);
        note = reason;
      }
      let aiSummary: string | undefined;
      if (options.aiSummary) {
        const p = path.resolve(root, String(options.aiSummary));
        aiSummary = await fs.readFile(p, 'utf8').catch(() => {
          throw new GatelaneError('NOT_FOUND', `找不到 AI 初审文件：${options.aiSummary}`);
        });
      }
      const decision: ReviewDecision = approve ? 'approve' : 'changes_requested';
      const evt = makeReviewEvent({ card: card.card.id, by: String(options.by), decision, note, aiSummary });
      await appendEvent(paths.events, evt);
      emit(cmd, 'review record', {
        ok: true,
        data: evt.data,
        human: `${paint.green('✓')} 已记录 ${card.card.id} 评审结论：${decision}（by ${String(options.by)}）${approve ? `；下一步 gatelane card move ${card.card.id} reviewed --by ${String(options.by)}` : ''}`,
      });
    });
}
