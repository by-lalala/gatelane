import type { Command } from 'commander';
import { syncPromptTemplates } from '../../adapters/prompts';
import { loadProject } from '../helpers';
import { emit } from '../../shared/output';
import { paint } from '../../shared/logger';

export function registerPrompts(program: Command): void {
  program
    .command('prompts')
    .description('Prompt 模板管理')
    .command('sync')
    .description('把内置 Prompt 模板复制到 .gatelane/prompts/（已存在跳过，--force 覆盖）')
    .option('--force', '覆盖已有文件')
    .action(async (options, cmd) => {
      const { paths } = await loadProject();
      const res = await syncPromptTemplates(paths.prompts, { force: !!options.force });
      emit(cmd, 'prompts sync', {
        ok: true,
        data: res,
        human: `${paint.green('✓')} prompts sync：复制 ${res.copied.length} 个，跳过 ${res.skipped.length} 个${options.force ? '（--force）' : ''}`,
      });
    });
}
