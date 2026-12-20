import path from 'node:path';
import fs from 'node:fs/promises';
import type { Config } from '../../core/config/schema';
import { GatelaneError } from '../../shared/errors';
import { git, gitRaw, revParse } from './git';

export function worktreePathFor(root: string, config: Config, cardId: string): string {
  const repo = path.basename(root);
  const tpl = config.git.worktree_root.replace(/\{repo\}/g, repo);
  const resolved = tpl.includes('{id}') ? tpl.replace(/\{id\}/g, cardId) : `${tpl}-${cardId}`;
  return path.resolve(root, resolved);
}

export async function isWorktreeDirty(dir: string): Promise<boolean> {
  const res = await gitRaw(['status', '--porcelain'], dir);
  if (res.exitCode !== 0) return true;
  return res.stdout.trim().length > 0;
}

export interface WorktreeResult {
  path: string;
  reused: boolean;
}

export async function addWorktree(root: string, config: Config, cardId: string, branch: string): Promise<WorktreeResult> {
  const wtPath = worktreePathFor(root, config, cardId);
  let exists = false;
  try {
    const st = await fs.stat(wtPath);
    exists = st.isDirectory();
  } catch {
    exists = false;
  }
  if (exists) {
    if (await isWorktreeDirty(wtPath)) {
      throw new GatelaneError('VALIDATION', `worktree 目录已存在且有未提交改动：${wtPath}`, '清理该目录或先提交/还原其中的改动后重试');
    }
    return { path: wtPath, reused: true };
  }
  const branchExists = (await revParse(branch, root)) !== null;
  try {
    if (branchExists) await git(['worktree', 'add', wtPath, branch], root);
    else await git(['worktree', 'add', wtPath, '-b', branch], root);
  } catch (e: any) {
    if (branchExists) {
      // branch may already be checked out in another worktree, or directory creation failed
      throw new GatelaneError('GIT', `创建 worktree 失败：${e?.message ?? String(e)}`, '检查分支是否已在其他 worktree 中使用，或手动删除脏目录');
    }
    throw e;
  }
  return { path: wtPath, reused: false };
}
