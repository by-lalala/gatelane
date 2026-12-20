import path from 'node:path';
import type { Command } from 'commander';
import { writeJsonAtomic, writeFileAtomic, readTextFile } from '../../adapters/fs/atomic';
import { headSha, currentBranch } from '../../adapters/git/git';
import { runVerify } from '../../core/verify/run';
import { reconcileAc } from '../../core/verify/ac';
import { parseManualYaml, serializeManual, upsertManualConfirmation } from '../../core/verify/evidence';
import { loadProject, loadCardEntries, requireCardEntry, appendProjectEvent, readCardEvidence } from '../helpers';
import { emit } from '../../shared/output';
import { GatelaneError } from '../../shared/errors';
import { paint } from '../../shared/logger';

export function registerVerify(program: Command): void {
  program
    .command('verify <id>')
    .description('运行 verify_commands、写入带 HEAD 的 verify.json 并输出 AC 对账表')
    .option('--timeout <sec>', '单条命令超时秒数')
    .action(async (id: string, options, cmd) => {
      const { root, paths, config } = await loadProject();
      const entries = await loadCardEntries(root);
      const entry = requireCardEntry(entries, id);
      const card = entry.card;
      if (!card.verifyCommands.length) {
        throw new GatelaneError('USAGE', `卡片 ${card.id} 没有 verify_commands`, '先在卡片中补充验证命令');
      }
      const cwd = process.cwd();
      let head = '';
      let branch = '';
      try {
        head = await headSha(cwd);
        branch = await currentBranch(cwd);
      } catch {
        throw new GatelaneError('GIT', 'verify 需要在 git 仓库中运行（证据需绑定 HEAD）', '在仓库根或 worktree 根执行');
      }
      const timeoutSeconds = options.timeout ? Number(options.timeout) : config.verify.timeout_seconds;
      const evidence = await runVerify({
        card,
        cwd,
        timeoutSeconds,
        tailLines: config.verify.output_tail_lines,
        headSha: head,
        branch,
      });
      const dir = paths.evidenceDir(card.id);
      await writeJsonAtomic(path.join(dir, 'verify.json'), evidence);
      await appendProjectEvent(root, 'verified', {
        passed: evidence.passed,
        head_sha: evidence.head_sha,
        commands: evidence.commands.map((c) => ({ cmd: c.cmd, exit_code: c.exit_code, duration_ms: c.duration_ms })),
      }, card.id);

      const existing = await readCardEvidence(root, card.id);
      const recs = reconcileAc(card, evidence, existing.manual);

      const lines: string[] = [];
      lines.push(`Verify · ${card.id} (HEAD ${head.slice(0, 7)})`);
      for (const c of evidence.commands) {
        const ok = c.exit_code === 0;
        const lastLine = c.output_tail.split('\n').filter(Boolean).pop() ?? '';
        lines.push(`[${c.index}] ${c.cmd}  ${ok ? paint.green('PASS') : paint.red('FAIL')}  (${(c.duration_ms / 1000).toFixed(1)}s)${lastLine ? `  ${lastLine.trim().slice(0, 80)}` : ''}`);
      }
      lines.push('');
      lines.push('AC coverage:');
      for (const r of recs) {
        const mark = r.status === 'PASS' ? paint.green('PASS') : r.status === 'PENDING' || r.status === 'MISSING' ? paint.yellow(r.status) : paint.red('FAIL');
        lines.push(`  ${r.ac} ${r.verify}  ${mark}  ${r.detail}`);
      }
      emit(cmd, 'verify', {
        ok: evidence.passed,
        data: { evidence, ac: recs },
        human: lines.join('\n'),
        exitCode: evidence.passed ? 0 : 1,
      });
    });

  const ac = program.command('ac').description('人工验收：确认 manual AC');

  ac
    .command('confirm <id> <acId>')
    .description('人工确认 manual AC，写入 evidence/<id>/manual.yaml')
    .requiredOption('--by <name>', '确认人')
    .option('--note <text>', '备注')
    .action(async (id: string, acId: string, options, cmd) => {
      const { root, paths } = await loadProject();
      const entries = await loadCardEntries(root);
      const entry = requireCardEntry(entries, id);
      const card = entry.card;
      const target = card.acceptance.find((a) => a.id === acId);
      if (!target) {
        emit(cmd, 'ac confirm', {
          ok: false,
          data: { id: card.id, ac: acId },
          issues: [{ rule: 'AC', level: 'error', message: `AC ${acId} 不存在于卡片 ${card.id}` }],
          human: `✗ AC ${acId} 不存在于卡片 ${card.id}`,
          exitCode: 1,
        });
        return;
      }
      if (target.verify.trim() !== 'manual') {
        emit(cmd, 'ac confirm', {
          ok: false,
          data: { id: card.id, ac: acId, verify: target.verify },
          issues: [{ rule: 'AC', level: 'error', message: `AC ${acId} 的 verify 为 ${target.verify}，不是 manual` }],
          human: `✗ 只有 verify: manual 的 AC 可人工确认（${acId} 是 ${target.verify}）`,
          exitCode: 1,
        });
        return;
      }
      const dir = paths.evidenceDir(card.id);
      const manualPath = path.join(dir, 'manual.yaml');
      const existingRaw = await readTextFile(manualPath);
      const existing = parseManualYaml(existingRaw, card.id);
      const updated = upsertManualConfirmation(existing, card.id, acId, String(options.by), options.note);
      await writeFileAtomic(manualPath, serializeManual(updated));
      await appendProjectEvent(root, 'ac_confirmed', { ac: acId, by: String(options.by), ...(options.note ? { note: String(options.note) } : {}) }, card.id);
      emit(cmd, 'ac confirm', {
        ok: true,
        data: { id: card.id, ac: acId, confirmedBy: String(options.by), file: path.relative(root, manualPath).replace(/\\/g, '/') },
        human: `${paint.green('✓')} 已确认 ${card.id} ${acId}（by ${String(options.by)}）`,
      });
    });
}
