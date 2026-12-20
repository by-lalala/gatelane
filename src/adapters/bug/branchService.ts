import path from 'node:path';
import { appendEvent, makeEvent } from '../fs/events';
import { loadProjectConfig } from '../fs/project';
import { workspacePaths } from '../workspace';
import { defaultConfig } from '../../core/config/schema';
import { finding } from '../../core/rules/registry';
import { canPerformBug } from '../../core/bug/status';
import { GatelaneError } from '../../shared/errors';
import { isoNow } from '../../shared/time';
import {
  branchExists,
  createGitBranch,
  getAheadBehind,
  getCurrentBranch,
  isAncestor,
  listBranches,
  mergeGitBranch,
  refExists,
  resolveRepoRoot,
  validateBranchName,
} from '../git/branches';
import { isWorktreeDirty } from '../git/worktree';
import * as store from './store';
import {
  bugMergeBlockers,
  loadBugContext,
  svcBugBranchRecordMerge,
  svcGetBug,
  type BugActionResult,
} from './service';

export interface BugBranchItemView {
  name: string;
  current: boolean;
  isBase: boolean;
  isBugBranch: boolean;
  lastCommit: { sha: string; subject: string; date: string } | null;
}

export interface BugBranchesView {
  bugId: string;
  projectId: string;
  isGitRepo: boolean;
  repoName: string | null;
  currentBranch: string | null;
  baseBranch: string;
  branches: BugBranchItemView[];
  bugBranch: string | null;
  bugBranchExists: boolean;
  defaultTarget: string | null;
  ahead: number | null;
  behind: number | null;
  mergedIntoBase: boolean | null;
  worktreeDirty: boolean | null;
  mergeReady: boolean;
  mergeBlockers: string[];
  verifiedCards: number;
  totalCards: number;
  mergedAt: string | null;
  mergeCommit: string | null;
}

async function appendWorkspaceEvent(root: string, event: string, data: Record<string, unknown>, bugId: string, now = new Date()): Promise<void> {
  await appendEvent(workspacePaths(root).workspaceEvents, makeEvent(event, data, bugId, now));
}

function notGitRepoError(): GatelaneError {
  return new GatelaneError('VALIDATION', '项目所在目录不是 Git 仓库，无法管理分支', '在项目目录执行 git init 并完成至少一次提交后重试');
}

function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32)
      .replace(/-+$/g, '') || 'fix'
  );
}

async function loadBranchCtx(root: string, id: string) {
  const { bug, project } = await loadBugContext(root, id);
  if (!project) throw new GatelaneError('VALIDATION', `目标项目不存在：${bug.project}`);
  const config = (await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: project.name }) }))).config;
  const repoRoot = await resolveRepoRoot(project.dir);
  return { bug, project, config, repoRoot };
}

export async function svcGetBugBranches(root: string, id: string): Promise<BugBranchesView> {
  const { bug, project, config, repoRoot } = await loadBranchCtx(root, id);
  const baseBranch = config.git.base_branch || 'main';
  const bugBranch = bug.branch ?? null;

  const gate = await bugMergeBlockers(root, id).catch(() => ({ ok: false, issues: [] }));
  const mergeBlockers = gate.issues.map((i) => i.message);
  if (bug.status !== 'verifying') {
    mergeBlockers.unshift(`只有「待验证」状态的缺陷可以合并修复分支（当前 ${bug.status}）`);
  }
  if (bug.branchMergedAt) mergeBlockers.push(`分支已合并于 ${bug.branchMergedAt}${bug.mergeCommit ? `（${bug.mergeCommit.slice(0, 7)}）` : ''}`);
  const mergeReady = mergeBlockers.length === 0;
  const detail = await svcGetBug(root, id).catch(() => null);
  const linked = detail?.linkedCards ?? [];
  const totalCards = linked.length;
  const verifiedCards = linked.filter((c) => c.status === 'done' && c.humanVerified).length;

  if (!repoRoot) {
    return {
      bugId: bug.id,
      projectId: project.id,
      isGitRepo: false,
      repoName: null,
      currentBranch: null,
      baseBranch,
      branches: [],
      bugBranch,
      bugBranchExists: false,
      defaultTarget: null,
      ahead: null,
      behind: null,
      mergedIntoBase: null,
      worktreeDirty: null,
      mergeReady: false,
      mergeBlockers: ['项目所在目录不是 Git 仓库，无法管理分支'],
      verifiedCards,
      totalCards,
      mergedAt: bug.branchMergedAt ?? null,
      mergeCommit: bug.mergeCommit ?? null,
    };
  }
  const [currentBranch, rawBranches, dirty] = await Promise.all([
    getCurrentBranch(repoRoot),
    listBranches(repoRoot),
    isWorktreeDirty(repoRoot).catch(() => null),
  ]);
  const names = new Set(rawBranches.map((b) => b.name));
  const bugBranchExists = !!bugBranch && names.has(bugBranch);
  const defaultTarget = names.has(baseBranch)
    ? baseBranch
    : currentBranch && names.has(currentBranch)
      ? currentBranch
      : rawBranches[0]?.name ?? null;
  const branches: BugBranchItemView[] = rawBranches.map((b) => ({
    name: b.name,
    current: b.name === currentBranch,
    isBase: b.name === baseBranch,
    isBugBranch: b.name === bugBranch,
    lastCommit: b.lastCommit,
  }));
  let ahead: number | null = null;
  let behind: number | null = null;
  let mergedIntoBase: boolean | null = null;
  if (bugBranchExists && bugBranch && names.has(baseBranch)) {
    if (bugBranch === baseBranch) {
      ahead = 0;
      behind = 0;
      mergedIntoBase = true;
    } else {
      const ab = await getAheadBehind(repoRoot, baseBranch, bugBranch);
      if (ab) {
        ahead = ab.ahead;
        behind = ab.behind;
      }
      const anc = await isAncestor(repoRoot, bugBranch, baseBranch);
      if (anc !== null) mergedIntoBase = anc;
    }
  }
  return {
    bugId: bug.id,
    projectId: project.id,
    isGitRepo: true,
    repoName: path.basename(repoRoot),
    currentBranch,
    baseBranch,
    branches,
    bugBranch,
    bugBranchExists,
    defaultTarget,
    ahead,
    behind,
    mergedIntoBase,
    worktreeDirty: typeof dirty === 'boolean' ? dirty : null,
    mergeReady,
    mergeBlockers,
    verifiedCards,
    totalCards,
    mergedAt: bug.branchMergedAt ?? null,
    mergeCommit: bug.mergeCommit ?? null,
  };
}

export async function svcSetBugBranch(root: string, id: string, branchInput: unknown): Promise<{ detail: NonNullable<Awaited<ReturnType<typeof svcGetBug>>> }> {
  const { bug, repoRoot } = await loadBranchCtx(root, id);
  let next: string | null = null;
  if (branchInput !== null && branchInput !== undefined) {
    const s = String(branchInput).trim();
    if (s) next = s;
  }
  const previous = bug.branch ?? null;
  if (next !== null) {
    if (!repoRoot) throw notGitRepoError();
    const check = await validateBranchName(repoRoot, next);
    if (!check.ok) throw new GatelaneError('VALIDATION', `分支名称非法：${next}`, check.error);
    if (!(await branchExists(repoRoot, next))) {
      throw new GatelaneError('VALIDATION', `分支不存在：${next}`, '刷新分支列表后选择已有分支，或先新建分支');
    }
  }
  if (previous !== next) {
    bug.branch = next;
    bug.updatedAt = isoNow();
    await store.writeBug(root, bug);
    await appendWorkspaceEvent(root, 'bug_branch_set', { project: bug.project, branch: next, previous }, bug.id);
  }
  return { detail: (await svcGetBug(root, id))! };
}

export async function svcCreateBugBranch(
  root: string,
  id: string,
  input: { name?: unknown; from?: unknown },
): Promise<{ detail: NonNullable<Awaited<ReturnType<typeof svcGetBug>>>; branch: string; from: string }> {
  const { bug, config, repoRoot } = await loadBranchCtx(root, id);
  if (!repoRoot) throw notGitRepoError();
  const rawName = String(input?.name ?? '').trim();
  const name = rawName || `fix/${bug.id}-${slugify(bug.title)}`;
  const check = await validateBranchName(repoRoot, name);
  if (!check.ok) throw new GatelaneError('VALIDATION', `分支名称非法：${name || '(空)'}`, check.error);
  if (await branchExists(repoRoot, name)) {
    throw new GatelaneError('VALIDATION', `分支已存在：${name}`, '可直接在下拉框选择该分支，或换一个名称');
  }
  let from = typeof input?.from === 'string' ? input.from.trim() : '';
  if (!from) {
    const base = config.git.base_branch || 'main';
    if (await branchExists(repoRoot, base)) from = base;
    else from = (await getCurrentBranch(repoRoot)) || 'HEAD';
  }
  if (!(await refExists(repoRoot, from))) {
    throw new GatelaneError('VALIDATION', `基准分支不存在或仓库尚无提交：${from}`, '先在项目仓库完成首次提交，或选择已有分支作为基准');
  }
  await createGitBranch(repoRoot, name, from);
  bug.branch = name;
  bug.updatedAt = isoNow();
  await store.writeBug(root, bug);
  await appendWorkspaceEvent(root, 'bug_branch_created', { project: bug.project, branch: name, from }, bug.id);
  return { detail: (await svcGetBug(root, id))!, branch: name, from };
}

export async function svcMergeBugBranch(
  root: string,
  id: string,
  input: { source?: unknown; target?: unknown; mode?: unknown; message?: unknown },
): Promise<{ detail: NonNullable<Awaited<ReturnType<typeof svcGetBug>>>; merge: { source: string; target: string; mode: 'no-ff' | 'ff-only'; commit: string | null; summary: string | null } }> {
  const { bug, config, repoRoot } = await loadBranchCtx(root, id);
  if (!repoRoot) throw notGitRepoError();
  const perm = canPerformBug(bug, 'mergeBranch');
  if (!perm.ok) throw new GatelaneError('VALIDATION', perm.reason ?? '当前状态不可合并修复分支');
  const source = (typeof input?.source === 'string' && input.source.trim()) || bug.branch || '';
  if (!source) throw new GatelaneError('VALIDATION', '当前缺陷还没有关联修复分支，请先选择或新建分支');
  const gate = await bugMergeBlockers(root, id);
  if (!gate.ok) {
    const first = gate.issues[0];
    throw new GatelaneError(
      'VALIDATION',
      `缺陷修复内容尚未全部通过验证，暂不可合并分支：${first?.message ?? '存在未满足项'}`,
      '所有关联修复卡必须验收完毕（done）并经人工验证通过后，才允许合并分支',
      gate.issues,
    );
  }
  const names = (await listBranches(repoRoot)).map((b) => b.name);
  const base = config.git.base_branch || 'main';
  let target = typeof input?.target === 'string' ? input.target.trim() : '';
  if (!target) target = names.includes(base) ? base : (await getCurrentBranch(repoRoot)) || '';
  if (!target) throw new GatelaneError('VALIDATION', '没有可用的目标分支', '请先指定目标分支，或在项目仓库创建分支');
  if (source === target) throw new GatelaneError('VALIDATION', `源分支与目标分支相同（${source}），无需合并`, '请选择其他目标分支');
  const mode: 'no-ff' | 'ff-only' = input?.mode === 'ff-only' ? 'ff-only' : 'no-ff';
  const message =
    typeof input?.message === 'string' && input.message.trim()
      ? input.message.trim()
      : `Merge branch '${source}' into ${target} (${bug.id})`;
  const result = await mergeGitBranch(repoRoot, source, target, { mode, message });
  if (!result.ok) {
    throw new GatelaneError(
      'VALIDATION',
      result.error ?? '合并分支失败',
      result.conflicts?.length ? '解决冲突或手工合并后重试' : '确认目标分支工作区干净、分支存在且有提交后重试',
      result.conflicts?.length ? [finding('BRANCH', 'error', `冲突文件：${result.conflicts.join('、')}`)] : undefined,
    );
  }
  await svcBugBranchRecordMerge(root, id, { source, target, mode, commit: result.commit ?? null });
  return {
    detail: (await svcGetBug(root, id))!,
    merge: { source, target, mode, commit: result.commit ?? null, summary: result.summary ?? null },
  };
}

export type { BugActionResult };
