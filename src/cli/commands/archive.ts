import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import type { Command } from 'commander';
import { ensureDir, writeFileAtomic, removeFile, fileExists } from '../../adapters/fs/atomic';
import { nextArchiveId, renderArchiveSummary, archivedEvent } from '../../core/archive';
import { buildDag } from '../../core/dag/build';
import { toDagCards } from '../../core/dispatch/ready';
import { loadProject, loadCardEntries, loadEventsFor, appendProjectEvent } from '../helpers';
import { emit } from '../../shared/output';
import { paint } from '../../shared/logger';

export function registerArchive(program: Command): void {
  program
    .command('archive')
    .description('归档 done 卡与派单摘要：archive --done')
    .option('--done', '归档所有 status=done 且尚未归档的卡')
    .action(async (options, cmd) => {
      if (!options.done) {
        emit(cmd, 'archive', {
          ok: false,
          data: {},
          issues: [{ rule: 'USAGE', level: 'error', message: '需要 --done' }],
          human: '✗ 用法：gatelane archive --done',
          exitCode: 2,
        });
        return;
      }
      const { root, paths, config } = await loadProject();
      const entries = await loadCardEntries(root);
      const doneCards = entries.filter((e) => e.card.status === 'done');
      if (!doneCards.length) {
        emit(cmd, 'archive', { ok: true, data: { archiveId: null, cards: [], archived: [] }, human: '没有待归档的 done 卡' });
        return;
      }
      let existing: string[] = [];
      try {
        existing = (await fs.readdir(paths.archive)).filter((n) => /^arch-\d+$/.test(n));
      } catch {
        existing = [];
      }
      const archiveId = nextArchiveId(existing);
      const archDir = path.join(paths.archive, archiveId);
      await ensureDir(path.join(archDir, 'cards'));
      await ensureDir(path.join(archDir, 'dispatch'));
      await ensureDir(path.join(archDir, 'plans'));

      const archivedFiles: string[] = [];
      const events = await loadEventsFor(root);
      for (const e of doneCards) {
        const destCard = path.join(archDir, 'cards', path.basename(e.filePath));
        await writeFileAtomic(destCard, e.raw);
        await removeFile(e.filePath);
        archivedFiles.push(path.relative(root, destCard).replace(/\\/g, '/'));

        const dispatchSrc = path.join(paths.dispatchDir, `${e.card.id}.md`);
        if (fsSync.existsSync(dispatchSrc)) {
          await writeFileAtomic(path.join(archDir, 'dispatch', `${e.card.id}.md`), await fs.readFile(dispatchSrc, 'utf8'));
          await removeFile(dispatchSrc);
        }
        const planSrc = path.join(paths.plans, `${e.card.id}.md`);
        if (fsSync.existsSync(planSrc)) {
          await writeFileAtomic(path.join(archDir, 'plans', `${e.card.id}.md`), await fs.readFile(planSrc, 'utf8'));
          await removeFile(planSrc);
        }
      }
      const dag = buildDag(toDagCards(entries.map((e) => e.card)), config);
      const summary = renderArchiveSummary({
        archiveId,
        project: config.project.name,
        cards: doneCards.map((e) => e.card),
        criticalPath: dag.criticalPath,
        events,
      });
      await writeFileAtomic(path.join(archDir, 'SUMMARY.md'), summary);
      await appendProjectEvent(root, 'archived', { count: doneCards.length, archive_id: archiveId, cards: doneCards.map((e) => e.card.id) }, null);
      emit(cmd, 'archive', {
        ok: true,
        data: { archiveId, cards: doneCards.map((e) => e.card.id), dir: path.relative(root, archDir).replace(/\\/g, '/'), summary: path.relative(root, path.join(archDir, 'SUMMARY.md')).replace(/\\/g, '/') },
        human: `${paint.green('✓')} 已归档 ${doneCards.length} 张卡到 ${archiveId}：${doneCards.map((e) => e.card.id).join('、')}\n  摘要：${path.relative(root, path.join(archDir, 'SUMMARY.md')).replace(/\\/g, '/')}`,
      });
    });
}
