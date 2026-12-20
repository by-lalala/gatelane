import { spawn } from 'node:child_process';
import type { Command } from 'commander';
import { createBoardServer } from '../../board/server/server';
import { loadProject } from '../helpers';
import { emit } from '../../shared/output';
import { paint } from '../../shared/logger';

function openBrowser(url: string): void {
  try {
    const platform = process.platform;
    let cmd: string;
    let args: string[];
    if (platform === 'win32') {
      cmd = 'cmd';
      args = ['/c', 'start', '', url];
    } else if (platform === 'darwin') {
      cmd = 'open';
      args = [url];
    } else {
      cmd = 'xdg-open';
      args = [url];
    }
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch {
    // ignore browser launch errors
  }
}

export function registerBoard(program: Command): void {
  program
    .command('board')
    .description('启动本地看板（看板视图 + Agents 面板 + DAG 编辑器，仅监听回环地址）')
    .option('--port <n>', '端口（默认 board.port=4173，占用时自动 +1 重试最多 10 次）')
    .option('--host <host>', '监听地址（仅允许 127.0.0.1 / localhost / ::1）')
    .option('--no-open', '不自动打开浏览器')
    .action(async (options, cmd) => {
      const root = process.cwd();
      const { config } = await loadProject(root);
      const handle = await createBoardServer({
        root,
        port: options.port ? Number(options.port) : undefined,
        host: options.host ? String(options.host) : undefined,
        open: false,
      });
      if (handle.reused) {
        emit(cmd, 'board', {
          ok: true,
          data: { url: handle.url, port: handle.port, reused: true },
          human: `看板已在运行：${handle.url}（复用 board.lock 中的实例）`,
        });
        return;
      }
      const shouldOpen = options.open !== false && config.board.open;
      emit(cmd, 'board', {
        ok: true,
        data: { url: handle.url, port: handle.port, reused: false },
        human: `${paint.green('✓')} gatelane board 已启动：${handle.url}\n  （仅监听回环地址；按 Ctrl+C 退出）`,
      });
      if (shouldOpen) openBrowser(handle.url);
      const stop = async (): Promise<void> => {
        await handle.close().catch(() => {});
        process.exit(0);
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
}
