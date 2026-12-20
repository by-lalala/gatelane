import path from 'node:path';
import type { Command } from 'commander';
import { writeFileAtomic, fileExists, readTextFile } from '../../adapters/fs/atomic';
import { renderGatelaneWorkflow } from '../../adapters/ci/githubAction';
import { emit } from '../../shared/output';
import { paint } from '../../shared/logger';

export function registerCi(program: Command): void {
  program
    .command('ci')
    .description('CI 适配')
    .command('init')
    .description('生成 .github/workflows/gatelane-gate.yml')
    .option('--force', '覆盖已存在且内容不同的工作流')
    .action(async (options, cmd) => {
      const root = process.cwd();
      const wfPath = path.join(root, '.github', 'workflows', 'gatelane-gate.yml');
      const rendered = renderGatelaneWorkflow();
      const rel = path.relative(root, wfPath).replace(/\\/g, '/');
      if (await fileExists(wfPath)) {
        const existing = await readTextFile(wfPath);
        if (existing === rendered) {
          emit(cmd, 'ci init', { ok: true, data: { file: rel, unchanged: true }, human: `工作流已是最新：${rel}` });
          return;
        }
        if (!options.force) {
          emit(cmd, 'ci init', {
            ok: false,
            data: { file: rel, unchanged: false },
            issues: [{ rule: 'CI', level: 'error', message: `${rel} 已存在且内容不同` }],
            human: `✗ ${rel} 已存在且内容不同；确认覆盖请加 --force`,
            exitCode: 1,
          });
          return;
        }
      }
      await writeFileAtomic(wfPath, rendered);
      emit(cmd, 'ci init', { ok: true, data: { file: rel, created: true }, human: `${paint.green('✓')} 已生成 ${rel}` });
    });
}
