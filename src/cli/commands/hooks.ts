import type { Command } from 'commander';
import { installHooks } from '../../adapters/git/hooks';
import { isGitRepo } from '../../adapters/git/git';
import { loadProject } from '../helpers';
import { emit } from '../../shared/output';
import { GatelaneError } from '../../shared/errors';
import { paint } from '../../shared/logger';

export function registerHooks(program: Command): void {
  program
    .command('hooks')
    .description('安装 git hooks')
    .command('install')
    .description('安装 pre-commit（gate staged）与 pre-push（gate pr），幂等')
    .action(async (_options, cmd) => {
      const { root, config } = await loadProject();
      if (!(await isGitRepo(root))) {
        throw new GatelaneError('GIT', '当前目录不是 git 仓库，无法安装 hooks', '在 git 仓库根目录执行');
      }
      const res = await installHooks(root, config);
      emit(cmd, 'hooks install', {
        ok: true,
        data: res,
        human: `${paint.green('✓')} hooks 已安装到 ${res.hooksDir}\n  installed: ${res.installed.join(', ') || '（无）'}\n  skipped: ${res.skipped.join(', ') || '（无）'}${config.hooks.pre_push ? '' : '\n  （hooks.pre_push=false，跳过 pre-push）'}`,
      });
    });
}
