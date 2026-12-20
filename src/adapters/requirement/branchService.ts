import path from 'node:path';
import { appendEvent, makeEvent } from '../fs/events';
import { loadProjectConfig } from '../fs/project';
import { findProject, loadWorkspace, workspacePaths } from '../workspace';
import { defaultConfig } from '../../core/config/schema';
import { finding } from '../../core/rules/registry';
import { checkRequirementComplete } from '../../core/requirement/status';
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
import { svcGetRequirement, type RequirementDetailView } from './service';

export interface RequirementBranchItemView {
  name: string;
  current: boolean;
  isBase: boolean;
  isRequirementBranch: boolean;
  lastCommit: { sha: string; subject: string; date: string } | null;
}

export interface RequirementBranchesView {
  requirementId: string;
  projectId: string;
  isGitRepo: boolean;
  repoName: string | null;
  currentBranch: string | null;
  baseBranch: string;
  branches: RequirementBranchItemView[];
  requirementBranch: string | null;
  requirementBranchExists: boolean;
  defaultTarget: string | null;
  ahead: number | null;
  behind: number | null;
  mergedIntoBase: boolean | null;
  worktreeDirty: boolean | null;
  /** Merge gate: only allowed after every linked card is done AND human-verified. */
  mergeReady: boolean;
  mergeBlockers: string[];
  verifiedCards: number;
  totalCards: number;
}

async function appendWorkspaceEvent(root: string, event: string, data: Record<string, unknown>, card: string | null, now = new Date()): Promise<void> {
  await appendEvent(workspacePaths(root).workspaceEvents, makeEvent(event, data, card, now));
}

async function loadBranchCtx(root: string, id: string) {
  const ws = await loadWorkspace(root);
  const req = await store.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  const project = findProject(ws, req.project);
  if (!project) throw new GatelaneError('VALIDATION', `目标项目不存在：${req.project}`);
  const config = (await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: project.name }) }))).config;
  const repoRoot = await resolveRepoRoot(project.dir);
  return { req, project, config, repoRoot };
}

function notGitRepoError(): GatelaneError {
  return new GatelaneError('VALIDATION', '项目所在目录不是 Git 仓库，无法管理分支', '在项目目录执行 git init 并完成至少一次提交后重试');
}

/** List branches of the requirement's project repo + relation of the assigned branch to the base branch. */
export async function svcGetRequirementBranches(root: string, id: string): Promise<RequirementBranchesView> {
  const { req, project, config, repoRoot } = await loadBranchCtx(root, id);
  const baseBranch = config.git.base_branch || 'main';
  const reqBranch = req.branch ?? null;

  // Merge gate: every linked card must be accepted (done) and human-verified.
  const detail = await svcGetRequirement(root, id);
  const linkedCards = detail?.linkedCards ?? [];
  const totalCards = linkedCards.length;
  const verifiedCards = linkedCards.filter((c) => c.status === 'done' && !!c.humanVerified).length;
  const completionCheck = checkRequirementComplete(
    linkedCards.map((c) => ({ id: c.id, status: c.status, humanVerified: !!c.humanVerified })),
  );
  const mergeBlockers =
    totalCards === 0 ? ['还没有关联任务卡，需所有任务卡验收完毕并经人工验证后才允许合并分支'] : completionCheck.blockers;
  const mergeReady = totalCards > 0 && completionCheck.ok;

  if (!repoRoot) {
    return {
      requirementId: req.id,
      projectId: project.id,
      isGitRepo: false,
      repoName: null,
      currentBranch: null,
      baseBranch,
      branches: [],
      requirementBranch: reqBranch,
      requirementBranchExists: false,
      defaultTarget: null,
      ahead: null,
      behind: null,
      mergedIntoBase: null,
      worktreeDirty: null,
      mergeReady,
      mergeBlockers,
      verifiedCards,
      totalCards,
    };
  }
  const [currentBranch, rawBranches, dirty] = await Promise.all([
    getCurrentBranch(repoRoot),
    listBranches(repoRoot),
    isWorktreeDirty(repoRoot).catch(() => null),
  ]);
  const names = new Set(rawBranches.map((b) => b.name));
  const requirementBranchExists = !!reqBranch && names.has(reqBranch);
  const defaultTarget = names.has(baseBranch)
    ? baseBranch
    : currentBranch && names.has(currentBranch)
      ? currentBranch
      : rawBranches[0]?.name ?? null;
  const branches: RequirementBranchItemView[] = rawBranches.map((b) => ({
    name: b.name,
    current: b.name === currentBranch,
    isBase: b.name === baseBranch,
    isRequirementBranch: b.name === reqBranch,
    lastCommit: b.lastCommit,
  }));
  let ahead: number | null = null;
  let behind: number | null = null;
  let mergedIntoBase: boolean | null = null;
  if (requirementBranchExists && reqBranch && names.has(baseBranch)) {
    if (reqBranch === baseBranch) {
      ahead = 0;
      behind = 0;
      mergedIntoBase = true;
    } else {
      const ab = await getAheadBehind(repoRoot, baseBranch, reqBranch);
      if (ab) {
        ahead = ab.ahead;
        behind = ab.behind;
      }
      const anc = await isAncestor(repoRoot, reqBranch, baseBranch);
      if (anc !== null) mergedIntoBase = anc;
    }
  }
  return {
    requirementId: req.id,
    projectId: project.id,
    isGitRepo: true,
    repoName: path.basename(repoRoot),
    currentBranch,
    baseBranch,
    branches,
    requirementBranch: reqBranch,
    requirementBranchExists,
    defaultTarget,
    ahead,
    behind,
    mergedIntoBase,
    worktreeDirty: typeof dirty === 'boolean' ? dirty : null,
    mergeReady,
    mergeBlockers,
    verifiedCards,
    totalCards,
  };
}

/** Select an existing branch for the requirement (null / '' clears the association without touching git). */
export async function svcSetRequirementBranch(
  root: string,
  id: string,
  branchInput: unknown,
): Promise<{ detail: RequirementDetailView }> {
  const { req, repoRoot } = await loadBranchCtx(root, id);
  let next: string | null = null;
  if (branchInput !== null && branchInput !== undefined) {
    const s = String(branchInput).trim();
    if (s) next = s;
  }
  const previous = req.branch ?? null;
  if (next !== null) {
    if (!repoRoot) throw notGitRepoError();
    const check = await validateBranchName(repoRoot, next);
    if (!check.ok) throw new GatelaneError('VALIDATION', `分支名称非法：${next}`, check.error);
    if (!(await branchExists(repoRoot, next))) {
      throw new GatelaneError('VALIDATION', `分支不存在：${next}`, '刷新分支列表后选择已有分支，或先新建分支');
    }
  }
  if (previous !== next) {
    req.branch = next;
    req.updatedAt = isoNow();
    await store.writeRequirement(root, req);
    await appendWorkspaceEvent(root, 'requirement_branch_set', { project: req.project, branch: next, previous }, req.id);
  }
  return { detail: (await svcGetRequirement(root, id))! };
}

/** Create a new git branch (without switching the current working tree) and assign it to the requirement. */
export async function svcCreateRequirementBranch(
  root: string,
  id: string,
  input: { name?: unknown; from?: unknown },
): Promise<{ detail: RequirementDetailView; branch: string; from: string }> {
  const { req, config, repoRoot } = await loadBranchCtx(root, id);
  if (!repoRoot) throw notGitRepoError();
  const name = String(input?.name ?? '').trim();
  const check = await validateBranchName(repoRoot, name);
  if (!check.ok) throw new GatelaneError('VALIDATION', `分支名称非法：${name || '(空)'}`, check.error);
  if (await branchExists(repoRoot, name)) {
    throw new GatelaneError('VALIDATION', `分支已存在：${name}`, '可直接在下拉框选择该分支，或换一个名称');
  }
  let from = typeof input?.from === 'string' ? input.from.trim() : '';
  if (!from) {
    const base = config.git.base_branch || 'main';
    if (await branchExists(repoRoot, base)) from = base;
    else {
      const cur = await getCurrentBranch(repoRoot);
      from = cur || 'HEAD';
    }
  }
  if (!(await refExists(repoRoot, from))) {
    throw new GatelaneError('VALIDATION', `基准分支不存在或仓库尚无提交：${from}`, '先在项目仓库完成首次提交，或选择已有分支作为基准');
  }
  await createGitBranch(repoRoot, name, from);
  req.branch = name;
  req.updatedAt = isoNow();
  await store.writeRequirement(root, req);
  await appendWorkspaceEvent(root, 'requirement_branch_created', { project: req.project, branch: name, from }, req.id);
  return { detail: (await svcGetRequirement(root, id))!, branch: name, from };
}

/** Merge the requirement's branch into a target branch (default: base branch). */
export async function svcMergeRequirementBranch(
  root: string,
  id: string,
  input: { source?: unknown; target?: unknown; mode?: unknown; message?: unknown },
): Promise<{
  detail: RequirementDetailView;
  merge: { source: string; target: string; mode: 'no-ff' | 'ff-only'; commit: string | null; summary: string | null };
}> {
  const { req, config, repoRoot } = await loadBranchCtx(root, id);
  if (!repoRoot) throw notGitRepoError();
  const source = (typeof input?.source === 'string' && input.source.trim()) || req.branch || '';
  if (!source) throw new GatelaneError('VALIDATION', '当前需求还没有关联分支，请先选择或新建分支');

  // Merge gate: all content of the requirement must be manually verified (every linked card done + human-verified).
  const detail = await svcGetRequirement(root, id);
  const linkedCards = detail?.linkedCards ?? [];
  if (!linkedCards.length) {
    throw new GatelaneError('VALIDATION', '需求尚未关联任务卡，暂不可合并分支', '先完成所有关联任务卡的开发、验收与人工验证后再合并分支');
  }
  const completionCheck = checkRequirementComplete(
    linkedCards.map((c) => ({ id: c.id, status: c.status, humanVerified: !!c.humanVerified })),
  );
  if (!completionCheck.ok) {
    const more = completionCheck.blockers.length > 1 ? `（共 ${completionCheck.blockers.length} 项未完成）` : '';
    throw new GatelaneError(
      'VALIDATION',
      `需求内容尚未全部通过人工验证，暂不可合并分支：${completionCheck.blockers[0]}${more}`,
      '所有关联任务卡必须验收完毕（done）并经人工验证通过后，才允许合并分支',
      completionCheck.blockers.map((b) => finding('REQUIREMENT', 'error', b)),
    );
  }
  const names = (await listBranches(repoRoot)).map((b) => b.name);
  const base = config.git.base_branch || 'main';
  let target = typeof input?.target === 'string' ? input.target.trim() : '';
  if (!target) target = names.includes(base) ? base : (await getCurrentBranch(repoRoot)) || '';
  if (!target) throw new GatelaneError('VALIDATION', '没有可用的目标分支', '请先指定目标分支，或在项目仓库创建分支');
  if (source === target) {
    throw new GatelaneError('VALIDATION', `源分支与目标分支相同（${source}），无需合并`, '请选择其他目标分支');
  }
  const mode: 'no-ff' | 'ff-only' = input?.mode === 'ff-only' ? 'ff-only' : 'no-ff';
  const message =
    typeof input?.message === 'string' && input.message.trim()
      ? input.message.trim()
      : `Merge branch '${source}' into ${target} (${req.id})`;
  const result = await mergeGitBranch(repoRoot, source, target, { mode, message });
  if (!result.ok) {
    throw new GatelaneError(
      'VALIDATION',
      result.error ?? '合并分支失败',
      result.conflicts?.length ? '解决冲突或手工合并后重试' : '确认目标分支工作区干净、分支存在且有提交后重试',
      result.conflicts?.length ? [finding('BRANCH', 'error', `冲突文件：${result.conflicts.join('、')}`)] : undefined,
    );
  }
  const now = new Date();
  req.updatedAt = isoNow(now);
  await store.writeRequirement(root, req);
  await appendWorkspaceEvent(
    root,
    'requirement_branch_merged',
    { project: req.project, source, target, mode, commit: result.commit ?? null },
    req.id,
    now,
  );
  return {
    detail: (await svcGetRequirement(root, id))!,
    merge: { source, target, mode, commit: result.commit ?? null, summary: result.summary ?? null },
  };
}
