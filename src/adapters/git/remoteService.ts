import path from 'node:path';
import { loadProjectConfig } from '../fs/project';
import { findProject, loadWorkspace } from '../workspace';
import { defaultConfig, type Config } from '../../core/config/schema';
import { GatelaneError } from '../../shared/errors';
import { gitRaw, type GitResult } from './git';
import { getCurrentBranch, resolveRepoRoot } from './branches';
import { readProjectGitCredential } from './credentials';
import {
  buildAuthCandidates,
  buildAuthedRemoteUrl,
  extractUrlCredentials,
  isHttpRemote,
  looksLikeAuthError,
  sanitizeGitOutput,
  stripUrlCredentials,
  type RemoteAuthCandidate,
} from './remoteAuth';

export interface GitRemoteOverrides {
  gitUrl?: unknown;
  gitUsername?: unknown;
  gitCredential?: unknown;
}

export interface GitRemoteContext {
  projectId: string;
  projectDir: string;
  cfg: Config;
  plainUrl: string;
  username: string;
  secret: string;
  secrets: string[];
}

export interface GitRemoteTestResult {
  ok: boolean;
  url: string;
  message: string;
  hint?: string;
  branches?: number;
  usedAuth: boolean;
}

export interface GitRemoteOpResult {
  ok: boolean;
  url: string;
  branch: string;
  message: string;
  output: string;
}

async function loadGitContext(root: string, projectIdInput: string, overrides: GitRemoteOverrides = {}): Promise<GitRemoteContext> {
  const ws = await loadWorkspace(root);
  const projectId = String(projectIdInput ?? '').trim();
  const project = findProject(ws, projectId);
  if (!project) throw new GatelaneError('NOT_FOUND', `项目不存在：${projectId || '(未指定)'}`);
  const cfg = (await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: project.name }) }))).config;

  // 1) remote URL: explicit override -> config.git_url -> detected origin
  let rawUrl = overrides.gitUrl !== undefined ? String(overrides.gitUrl ?? '').trim() : (cfg.project.git_url ?? '').trim();
  if (!rawUrl) {
    const detected = await gitRaw(['remote', 'get-url', 'origin'], project.dir).catch(() => null);
    if (detected && detected.exitCode === 0 && detected.stdout.trim()) rawUrl = detected.stdout.trim();
  }
  if (!rawUrl) {
    throw new GatelaneError('VALIDATION', '尚未配置 Git 仓库地址', '在项目信息中填写 Git 地址（HTTPS 或 SSH）后再试');
  }
  const embedded = extractUrlCredentials(rawUrl);
  const plainUrl = stripUrlCredentials(rawUrl);

  // 2) username from override -> config; secret from override -> saved credential -> embedded URL password
  const username =
    overrides.gitUsername !== undefined ? String(overrides.gitUsername ?? '').trim() : String(cfg.project.git_username ?? '').trim();
  const overrideSecret = overrides.gitCredential !== undefined ? String(overrides.gitCredential ?? '') : '';
  const saved = await readProjectGitCredential(root, project.id).catch(() => null);
  const secret = overrideSecret || saved?.secret || embedded?.password || '';
  const effectiveUser = username || embedded?.username || '';
  const secrets = [secret, embedded?.password ?? ''].filter(Boolean);
  return {
    projectId: project.id,
    projectDir: project.dir,
    cfg,
    plainUrl,
    username: effectiveUser,
    secret,
    secrets,
  };
}

function remoteEnv(): Record<string, string> {
  return {
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
  };
}

function gitFailureText(res: GitResult): string {
  return [res.stderr, res.stdout].map((s) => String(s ?? '').trim()).filter(Boolean).join('\n').slice(0, 1200);
}

/** Run a git remote command with saved credentials; retries candidate token usernames on auth failures. */
async function runRemoteGit(
  ctx: GitRemoteContext,
  cwd: string,
  argsFor: (remoteUrl: string) => string[],
  timeout = 120000,
): Promise<{ ok: boolean; res: GitResult; usedAuth: boolean }> {
  const isHttp = isHttpRemote(ctx.plainUrl);
  const candidates: (RemoteAuthCandidate | null)[] = isHttp ? buildAuthCandidates(ctx.username, ctx.secret) : [null];
  const attempts: (RemoteAuthCandidate | null)[] = candidates.length ? candidates : [null];
  let last: GitResult = { stdout: '', stderr: '', exitCode: 1 };
  let lastCandidate: RemoteAuthCandidate | null = null;
  for (const cand of attempts) {
    const remoteUrl = buildAuthedRemoteUrl(ctx.plainUrl, cand);
    const args = ['-c', 'credential.helper=', ...argsFor(remoteUrl)];
    const res = await gitRaw(args, cwd, { env: remoteEnv(), timeout });
    last = res;
    lastCandidate = cand;
    if (res.exitCode === 0) return { ok: true, res, usedAuth: !!cand && (!!cand.password || !!cand.username) };
    const text = gitFailureText(res);
    // Only retry alternate usernames for auth-looking failures; otherwise fail fast.
    if (!looksLikeAuthError(text)) break;
  }
  return { ok: false, res: last, usedAuth: !!lastCandidate };
}

function authHint(ctx: GitRemoteContext, rawError: string, action: '连接' | '拉取' | '推送'): string {
  const lower = rawError.toLowerCase();
  if (!isHttpRemote(ctx.plainUrl)) {
    return `${action}失败：请确认 SSH 地址正确且本机已配置可访问该仓库的 SSH Key（ssh-add / ~/.ssh/id_*）`;
  }
  if (/could not read username|terminal prompts disabled|authentication failed|invalid username|password|401|403|permission denied|access denied|not authorized/.test(lower)) {
    return `认证失败：请检查 Git 账号与密码/访问令牌（PAT）是否正确且有仓库读写权限；SSH 地址无需填写账号密码`;
  }
  if (/not found|does not appear to be a git repository|repository not found/.test(lower)) {
    return '请检查 Git 仓库地址是否正确、仓库是否存在，以及当前账号是否有访问权限';
  }
  return `${action}失败：请检查 Git 地址、网络代理与账号权限`;
}

function tailOutput(res: GitResult): string {
  const text = [res.stdout, res.stderr]
    .map((s) => String(s ?? '').trim())
    .filter(Boolean)
    .join('\n');
  const lines = text.split(/\r?\n/);
  return lines.slice(-12).join('\n').slice(0, 1200);
}

/** Test remote connectivity + credentials with `git ls-remote` (works without a local repository). */
export async function svcTestProjectGitRemote(
  root: string,
  projectIdInput: string,
  overrides: GitRemoteOverrides = {},
): Promise<GitRemoteTestResult> {
  const ctx = await loadGitContext(root, projectIdInput, overrides);
  const run = await runRemoteGit(ctx, ctx.projectDir, (url) => ['ls-remote', '--heads', url], 45000);
  if (run.ok) {
    const branches = run.res.stdout.split(/\r?\n/).filter((l) => l.trim()).length;
    return {
      ok: true,
      url: ctx.plainUrl,
      message: `连接成功：远端仓库可访问（检测到 ${branches} 个分支）`,
      branches,
      usedAuth: run.usedAuth,
    };
  }
  const raw = sanitizeGitOutput(gitFailureText(run.res), ctx.secrets);
  return {
    ok: false,
    url: ctx.plainUrl,
    message: raw ? `连接失败：${raw}` : '连接失败：git ls-remote 返回非零退出码',
    hint: authHint(ctx, raw, '连接'),
    usedAuth: run.usedAuth,
  };
}

async function ensureOriginUrl(repoRoot: string, plainUrl: string): Promise<void> {
  if (!plainUrl) return;
  const current = await gitRaw(['remote', 'get-url', 'origin'], repoRoot).catch(() => null);
  if (current && current.exitCode === 0 && current.stdout.trim()) {
    if (stripUrlCredentials(current.stdout.trim()) !== stripUrlCredentials(plainUrl)) {
      await gitRaw(['remote', 'set-url', 'origin', plainUrl], repoRoot).catch(() => null);
    }
  } else {
    await gitRaw(['remote', 'add', 'origin', plainUrl], repoRoot).catch(() => null);
  }
}

/** Pull the current (or specified) branch from the configured remote using saved credentials. */
export async function svcPullProjectGit(
  root: string,
  projectIdInput: string,
  input: GitRemoteOverrides & { branch?: unknown } = {},
): Promise<GitRemoteOpResult> {
  const ctx = await loadGitContext(root, projectIdInput, input);
  const repoRoot = await resolveRepoRoot(ctx.projectDir);
  if (!repoRoot) {
    throw new GatelaneError('VALIDATION', '项目目录不是 Git 仓库，无法拉取代码', '请先在项目目录执行 git init 并关联远程，或使用 git clone 初始化项目目录后重试');
  }
  await ensureOriginUrl(repoRoot, ctx.plainUrl);
  const branch =
    (typeof input.branch === 'string' && input.branch.trim()) ||
    (await getCurrentBranch(repoRoot)) ||
    ctx.cfg.git.base_branch ||
    'main';
  const run = await runRemoteGit(ctx, repoRoot, (url) => ['pull', '--no-edit', url, branch]);
  if (!run.ok) {
    const raw = sanitizeGitOutput(gitFailureText(run.res), ctx.secrets);
    throw new GatelaneError('GIT', `拉取失败：${raw || 'git pull 返回非零退出码'}`, authHint(ctx, raw, '拉取'));
  }
  const out = sanitizeGitOutput(tailOutput(run.res), ctx.secrets);
  return {
    ok: true,
    url: ctx.plainUrl,
    branch,
    message: `已从 ${ctx.plainUrl} 拉取分支 ${branch}`,
    output: out || 'Already up to date.',
  };
}

/** Push the current branch to the configured remote using saved credentials. */
export async function svcPushProjectGit(
  root: string,
  projectIdInput: string,
  input: GitRemoteOverrides & { branch?: unknown } = {},
): Promise<GitRemoteOpResult> {
  const ctx = await loadGitContext(root, projectIdInput, input);
  const repoRoot = await resolveRepoRoot(ctx.projectDir);
  if (!repoRoot) {
    throw new GatelaneError('VALIDATION', '项目目录不是 Git 仓库，无法推送代码', '请先在项目目录执行 git init 并关联远程，或使用 git clone 初始化项目目录后重试');
  }
  await ensureOriginUrl(repoRoot, ctx.plainUrl);
  const current = await getCurrentBranch(repoRoot);
  const branch = (typeof input.branch === 'string' && input.branch.trim()) || current || '';
  if (!branch) {
    throw new GatelaneError('VALIDATION', '当前处于分离 HEAD 状态，无法确定要推送的分支', '切换到要推送的分支后重试');
  }
  const run = await runRemoteGit(ctx, repoRoot, (url) => ['push', url, `HEAD:${branch}`]);
  if (!run.ok) {
    const raw = sanitizeGitOutput(gitFailureText(run.res), ctx.secrets);
    throw new GatelaneError('GIT', `推送失败：${raw || 'git push 返回非零退出码'}`, authHint(ctx, raw, '推送'));
  }
  const out = sanitizeGitOutput(tailOutput(run.res), ctx.secrets);
  return {
    ok: true,
    url: ctx.plainUrl,
    branch,
    message: `已推送分支 ${branch} 到 ${ctx.plainUrl}`,
    output: out || 'Everything up-to-date.',
  };
}
