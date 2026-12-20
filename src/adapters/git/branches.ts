import os from 'node:os';
import path from 'node:path';
import { git, gitRaw } from './git';
import { isWorktreeDirty } from './worktree';

export interface BranchCommitInfo {
  sha: string;
  subject: string;
  date: string;
}

export interface BranchListItem {
  name: string;
  sha: string;
  lastCommit: BranchCommitInfo | null;
}

/** Resolve the git repository root containing `dir` (null when not a git repo). */
export async function resolveRepoRoot(dir: string): Promise<string | null> {
  const res = await gitRaw(['rev-parse', '--show-toplevel'], dir).catch(() => null);
  if (!res || res.exitCode !== 0) return null;
  const out = res.stdout.trim();
  return out ? path.resolve(out) : null;
}

export async function getCurrentBranch(repoRoot: string): Promise<string | null> {
  const res = await gitRaw(['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot).catch(() => null);
  if (!res || res.exitCode !== 0) return null;
  const name = res.stdout.trim();
  return !name || name === 'HEAD' ? null : name;
}

/** List local branches with their latest commit metadata. */
export async function listBranches(repoRoot: string): Promise<BranchListItem[]> {
  const res = await gitRaw(
    ['for-each-ref', '--format=%(refname:short)%09%(objectname:short)%09%(committerdate:iso-strict)%09%(subject)', 'refs/heads'],
    repoRoot,
  ).catch(() => null);
  if (!res || res.exitCode !== 0) return [];
  const out: BranchListItem[] = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [nameRaw, shaRaw, dateRaw, ...rest] = line.split('\t');
    const name = (nameRaw ?? '').trim();
    if (!name) continue;
    const sha = (shaRaw ?? '').trim();
    const date = (dateRaw ?? '').trim();
    const subject = rest.join(' ').trim();
    out.push({
      name,
      sha,
      lastCommit: sha ? { sha, subject, date } : null,
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

export async function branchExists(repoRoot: string, name: string): Promise<boolean> {
  if (!name) return false;
  const res = await gitRaw(['show-ref', '--verify', '--quiet', `refs/heads/${name}`], repoRoot).catch(() => null);
  return !!res && res.exitCode === 0;
}

export async function refExists(repoRoot: string, ref: string): Promise<boolean> {
  if (!ref) return false;
  const res = await gitRaw(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], repoRoot).catch(() => null);
  return !!res && res.exitCode === 0;
}

export async function validateBranchName(repoRoot: string, nameInput: string): Promise<{ ok: boolean; error?: string }> {
  const name = String(nameInput ?? '').trim();
  if (!name) return { ok: false, error: '分支名称不能为空' };
  if (name.length > 120) return { ok: false, error: '分支名称过长（最多 120 字符）' };
  if (/\s/.test(name)) return { ok: false, error: '分支名称不能包含空格' };
  if (
    name.startsWith('-') ||
    name.startsWith('/') ||
    name.endsWith('/') ||
    name.endsWith('.') ||
    name.endsWith('.lock') ||
    name.includes('..') ||
    name.includes('@{') ||
    name.includes('\\') ||
    name === 'HEAD'
  ) {
    return { ok: false, error: '分支名称不符合 Git 命名规则（示例：feat/req-0002-export）' };
  }
  const res = await gitRaw(['check-ref-format', '--branch', name], repoRoot).catch(() => null);
  if (!res || res.exitCode !== 0) return { ok: false, error: '分支名称不符合 Git 命名规则（示例：feat/req-0002-export）' };
  return { ok: true };
}

export async function createGitBranch(repoRoot: string, name: string, from: string): Promise<void> {
  await git(['branch', name, from], repoRoot);
}

/** Ahead/behind counts between base (left) and branch (right). */
export async function getAheadBehind(repoRoot: string, base: string, branch: string): Promise<{ ahead: number; behind: number } | null> {
  const res = await gitRaw(['rev-list', '--left-right', '--count', `${base}...${branch}`], repoRoot).catch(() => null);
  if (!res || res.exitCode !== 0) return null;
  const parts = res.stdout.trim().split(/\s+/);
  if (parts.length < 2) return null;
  const behind = Number(parts[0]);
  const ahead = Number(parts[1]);
  if (!Number.isFinite(ahead) || !Number.isFinite(behind)) return null;
  return { ahead, behind };
}

export async function isAncestor(repoRoot: string, ancestor: string, descendant: string): Promise<boolean | null> {
  const res = await gitRaw(['merge-base', '--is-ancestor', ancestor, descendant], repoRoot).catch(() => null);
  if (!res) return null;
  if (res.exitCode === 0) return true;
  if (res.exitCode === 1) return false;
  return null;
}

export async function listWorktreeBranches(repoRoot: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const res = await gitRaw(['worktree', 'list', '--porcelain'], repoRoot).catch(() => null);
  if (!res || res.exitCode !== 0) return map;
  let currentPath = '';
  for (const line of res.stdout.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) currentPath = line.slice('worktree '.length).trim();
    else if (line.startsWith('branch refs/heads/')) {
      const b = line.slice('branch refs/heads/'.length).trim();
      if (b && currentPath) map.set(b, currentPath);
    }
  }
  return map;
}

export interface MergeBranchResult {
  ok: boolean;
  merged?: boolean;
  commit?: string;
  summary?: string;
  error?: string;
  conflicts?: string[];
}

/**
 * Merge `source` into `target` without polluting the user's working tree:
 * - target is currently checked out → merge in place (requires a clean working tree);
 * - otherwise → merge in a temporary git worktree checked out at target, then remove it.
 * Conflicts abort the merge and return the conflicted files.
 */
export async function mergeGitBranch(
  repoRoot: string,
  source: string,
  target: string,
  opts: { mode?: 'no-ff' | 'ff-only'; message?: string } = {},
): Promise<MergeBranchResult> {
  if (!source || !target) return { ok: false, error: '缺少源分支或目标分支' };
  if (source === target) return { ok: false, error: '源分支与目标分支相同，无需合并' };
  if (!(await branchExists(repoRoot, source))) return { ok: false, error: `源分支不存在：${source}` };
  if (!(await branchExists(repoRoot, target))) return { ok: false, error: `目标分支不存在：${target}` };

  const current = await getCurrentBranch(repoRoot);
  let workDir = repoRoot;
  let tempWt: string | null = null;
  if (current !== target) {
    const wts = await listWorktreeBranches(repoRoot);
    if (wts.has(target)) {
      return { ok: false, error: `目标分支 ${target} 已在另一个 worktree 检出（${wts.get(target)}），请先在该 worktree 操作后再合并` };
    }
    tempWt = path.join(os.tmpdir(), `gatelane-merge-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    const add = await gitRaw(['worktree', 'add', tempWt, target], repoRoot).catch(() => null);
    if (!add || add.exitCode !== 0) {
      await gitRaw(['worktree', 'remove', '--force', tempWt], repoRoot).catch(() => {});
      const detail = add ? (add.stderr || add.stdout).trim().slice(0, 300) : 'git 不可用';
      return { ok: false, error: `创建临时 worktree 失败：${detail}` };
    }
    workDir = tempWt;
  } else if (await isWorktreeDirty(repoRoot)) {
    return { ok: false, error: `当前工作区位于目标分支 ${target} 且有未提交改动，请先提交或暂存后再合并` };
  }

  try {
    const args = ['merge'];
    if (opts.mode === 'ff-only') args.push('--ff-only');
    else args.push('--no-ff');
    args.push('-m', opts.message?.trim() || `Merge branch '${source}' into ${target}`, source);
    const res = await gitRaw(args, workDir);
    if (res.exitCode !== 0) {
      let conflicts: string[] = [];
      const cf = await gitRaw(['diff', '--name-only', '--diff-filter=U'], workDir);
      if (cf.exitCode === 0) {
        conflicts = cf.stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
      await gitRaw(['merge', '--abort'], workDir);
      const detail = (res.stderr || res.stdout || '').trim().replace(/\s+/g, ' ').slice(0, 400);
      return {
        ok: false,
        error: conflicts.length ? `合并存在冲突：${conflicts.join('、')}` : `合并失败：${detail || 'git merge 未成功'}`,
        conflicts,
      };
    }
    const sha = await gitRaw(['rev-parse', 'HEAD'], workDir);
    const commit = sha.exitCode === 0 ? sha.stdout.trim() : undefined;
    const summary = (res.stdout || '')
      .trim()
      .split(/\r?\n/)
      .slice(0, 4)
      .join(' ')
      .trim();
    return { ok: true, merged: true, ...(commit ? { commit } : {}), ...(summary ? { summary } : {}) };
  } finally {
    if (tempWt) await gitRaw(['worktree', 'remove', '--force', tempWt], repoRoot).catch(() => {});
  }
}
