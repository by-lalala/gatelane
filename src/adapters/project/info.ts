import fs from 'node:fs/promises';
import path from 'node:path';
import { Document, parseDocument } from 'yaml';
import { readTextFile, writeFileAtomic } from '../fs/atomic';
import { loadProjectConfig, loadRawCards } from '../fs/project';
import { findProject, loadWorkspace, projectDisplayFolder } from '../workspace';
import * as reqStore from '../requirement/store';
import { gitRaw } from '../git/git';
import { clearProjectGitCredential, readProjectGitCredential, saveProjectGitCredential } from '../git/credentials';
import { hasEmbeddedCredentials, isHttpRemote, stripUrlCredentials } from '../git/remoteAuth';
import { defaultConfig, type Config } from '../../core/config/schema';
import { GatelaneError } from '../../shared/errors';
import { isoNow } from '../../shared/time';

export interface ProjectInfoAgentsDoc {
  exists: boolean;
  /** POSIX path relative to the project folder (default AGENTS.md). */
  path: string;
  updatedAt: string | null;
  size: number;
  excerpt: string;
  /** Full Markdown content for the "查看 AGENTS 文档" modal (null when missing). */
  content: string | null;
}

export interface ProjectInfoView {
  id: string;
  name: string;
  folder: string;
  language: string;
  description: string;
  descriptionSource: 'config' | 'readme' | 'none';
  descriptionFrom: string | null;
  gitUrl: string;
  gitUrlSource: 'config' | 'git-remote' | 'none';
  /** HTTPS auth username stored in project config. */
  gitUsername: string;
  /** True when a password / access token is stored in workspace runtime credentials (secret itself is never returned). */
  gitCredentialSet: boolean;
  gitCredentialUpdatedAt: string | null;
  pushAccount: string;
  pushAccountSource: 'config' | 'git-config' | 'none';
  baseBranch: string;
  currentBranch: string | null;
  isGitRepo: boolean;
  agentsDoc: ProjectInfoAgentsDoc;
  stats: { requirements: number; cards: number };
}

/** Extract a short plain-text intro from README / markdown (skips title, badges, code fences). */
export function extractMarkdownIntro(markdown: string, maxLen = 240): string {
  const text = String(markdown ?? '').replace(/\r\n/g, '\n');
  let body = text;
  const fm = body.match(/^---\n[\s\S]*?\n---(?:\n|$)/);
  if (fm) body = body.slice(fm[0].length);
  body = body.replace(/```[\s\S]*?```/g, '\n');
  const picked: string[] = [];
  let started = false;
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) {
      if (started && picked.length) break;
      continue;
    }
    if (/^#\s+/.test(line)) continue;
    if (/^<!--/.test(line) || /^-->/.test(line)) continue;
    if (/^(\[!\[|!\[|<img|<div|<p\b|<a\b)/i.test(line)) continue;
    if (/^\[[^\]]+\]\([^)]+\)$/.test(line)) continue;
    const cleaned = line
      .replace(/^>\s?/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+[.)]\s+/, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~]/g, '')
      .trim();
    if (!cleaned) continue;
    picked.push(cleaned);
    started = true;
    if (picked.join(' ').length >= maxLen) break;
  }
  let out = picked.join(' ').replace(/\s+/g, ' ').trim();
  if (out.length > maxLen) out = out.slice(0, maxLen - 1).trimEnd() + '…';
  return out;
}

/** Extract a longer plain-text excerpt (headings, bullets, paragraphs) for AGENTS doc preview. */
export function extractMarkdownExcerpt(markdown: string, maxLen = 360): string {
  const text = String(markdown ?? '').replace(/\r\n/g, '\n');
  let body = text;
  const fm = body.match(/^---\n[\s\S]*?\n---(?:\n|$)/);
  if (fm) body = body.slice(fm[0].length);
  body = body.replace(/```[\s\S]*?```/g, ' ');
  const picked: string[] = [];
  let total = 0;
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (/^<!--/.test(line) || /^-->/.test(line)) continue;
    if (/^(\[!\[|!\[|<img|<div|<p\b|<a\b)/i.test(line)) continue;
    if (/^\|/.test(line)) continue;
    const cleaned = line
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s?/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+[.)]\s+/, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~]/g, '')
      .trim();
    if (!cleaned) continue;
    picked.push(cleaned);
    total += cleaned.length;
    if (total >= maxLen) break;
  }
  let out = picked.join(' ').replace(/\s+/g, ' ').trim();
  if (out.length > maxLen) out = out.slice(0, maxLen - 1).trimEnd() + '…';
  return out;
}

async function readReadme(projectDir: string): Promise<{ path: string; intro: string } | null> {
  try {
    const entries = await fs.readdir(projectDir);
    const candidates = entries
      .filter((n) => /^readme(\.[a-z0-9_-]+)?\.md$/i.test(n))
      .sort((a, b) => {
        const aMain = a.toLowerCase() === 'readme.md' ? 0 : 1;
        const bMain = b.toLowerCase() === 'readme.md' ? 0 : 1;
        return aMain - bMain || a.localeCompare(b);
      });
    for (const name of candidates) {
      const content = await readTextFile(path.join(projectDir, name)).catch(() => null);
      if (content === null) continue;
      const intro = extractMarkdownIntro(content);
      return { path: name, intro };
    }
  } catch {
    // ignore missing/unreadable README
  }
  return null;
}

async function readAgentsDoc(projectDir: string, configuredPath: string): Promise<ProjectInfoAgentsDoc> {
  const rawRel = (configuredPath || 'AGENTS.md').trim().replace(/\\/g, '/');
  const normalized = path.posix.normalize(rawRel);
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../') || path.isAbsolute(rawRel)) {
    return { exists: false, path: rawRel, updatedAt: null, size: 0, excerpt: '', content: null };
  }
  const file = path.join(projectDir, normalized);
  const content = await readTextFile(file).catch(() => null);
  if (content === null) {
    return { exists: false, path: normalized, updatedAt: null, size: 0, excerpt: '', content: null };
  }
  let updatedAt: string | null = null;
  let size = Buffer.byteLength(content, 'utf8');
  try {
    const st = await fs.stat(file);
    updatedAt = isoNow(st.mtime);
    size = st.size;
  } catch {
    // keep byte length
  }
  const excerpt = extractMarkdownExcerpt(content, 360);
  return { exists: true, path: normalized, updatedAt, size, excerpt, content };
}

interface GitDetect {
  ownRepo: boolean;
  remoteUrl: string;
  currentBranch: string | null;
  userName: string;
  userEmail: string;
}

async function detectGit(projectDir: string): Promise<GitDetect> {
  const [inside, top, branch, remote, uname, uemail] = await Promise.all([
    gitRaw(['rev-parse', '--is-inside-work-tree'], projectDir).catch(() => null),
    gitRaw(['rev-parse', '--show-toplevel'], projectDir).catch(() => null),
    gitRaw(['rev-parse', '--abbrev-ref', 'HEAD'], projectDir).catch(() => null),
    gitRaw(['remote', 'get-url', 'origin'], projectDir).catch(() => null),
    gitRaw(['config', 'user.name'], projectDir).catch(() => null),
    gitRaw(['config', 'user.email'], projectDir).catch(() => null),
  ]);
  const insideOk = !!inside && inside.exitCode === 0 && inside.stdout.trim() === 'true';
  let ownRepo = false;
  if (insideOk && top && top.exitCode === 0) {
    const topPath = path.resolve(top.stdout.trim());
    ownRepo = topPath.toLowerCase() === path.resolve(projectDir).toLowerCase();
  }
  const currentBranch = insideOk && branch && branch.exitCode === 0 ? branch.stdout.trim() || null : null;
  const remoteUrl = ownRepo && remote && remote.exitCode === 0 ? remote.stdout.trim() : '';
  const userName = uname && uname.exitCode === 0 ? uname.stdout.trim() : '';
  const userEmail = uemail && uemail.exitCode === 0 ? uemail.stdout.trim() : '';
  return {
    ownRepo,
    remoteUrl,
    currentBranch: currentBranch === 'HEAD' ? null : currentBranch,
    userName,
    userEmail,
  };
}

function formatAccount(name: string, email: string): string {
  if (name && email) return `${name} <${email}>`;
  return name || email || '';
}

export interface ProjectInfoUpdateInput {
  name?: unknown;
  description?: unknown;
  gitUrl?: unknown;
  gitUsername?: unknown;
  /** Password or personal access token for HTTPS Git auth; stored in runtime credentials, never in config.yaml. */
  gitCredential?: unknown;
  clearGitCredential?: unknown;
  pushAccount?: unknown;
  agentsDocPath?: unknown;
  agentsContent?: unknown;
}

function validateGitUrlInput(rawInput: string): string {
  const value = rawInput.trim();
  if (!value) return '';
  if (value.length > 500) throw new GatelaneError('VALIDATION', 'Git 地址过长（最多 500 字符）', '检查 Git 地址后重试');
  if (/[\r\n\0]/.test(value)) throw new GatelaneError('VALIDATION', 'Git 地址包含非法换行或控制字符', '检查 Git 地址后重试');
  if (hasEmbeddedCredentials(value)) {
    throw new GatelaneError('VALIDATION', 'Git 地址中不能内嵌账号或密码', 'Git 地址只填写仓库地址，账号与密码/访问令牌请填写到下方独立输入框');
  }
  if (isHttpRemote(value)) {
    try {
      const u = new URL(value);
      if (!u.hostname) throw new Error('missing host');
    } catch {
      throw new GatelaneError('VALIDATION', `Git 地址格式无效：${value}`, 'HTTPS 地址示例格式为 https://host/team/repo.git');
    }
  }
  return value;
}

async function syncOriginRemote(projectDir: string, gitUrl: string): Promise<void> {
  if (!gitUrl) return;
  const top = await gitRaw(['rev-parse', '--show-toplevel'], projectDir).catch(() => null);
  if (!top || top.exitCode !== 0) return; // not a git repo yet: config still saved, test connection works without a local repo
  const repoRoot = path.resolve(top.stdout.trim());
  if (repoRoot.toLowerCase() !== path.resolve(projectDir).toLowerCase()) return; // do not touch a parent repository's remote
  const current = await gitRaw(['remote', 'get-url', 'origin'], repoRoot).catch(() => null);
  if (current && current.exitCode === 0 && current.stdout.trim()) {
    if (stripUrlCredentials(current.stdout.trim()) === stripUrlCredentials(gitUrl)) return;
    const res = await gitRaw(['remote', 'set-url', 'origin', gitUrl], repoRoot);
    if (res.exitCode !== 0) {
      throw new GatelaneError('GIT', `同步 remote origin 失败：${res.stderr.trim() || res.stdout.trim()}`, '检查 Git 地址后重试');
    }
  } else {
    const res = await gitRaw(['remote', 'add', 'origin', gitUrl], repoRoot);
    if (res.exitCode !== 0) {
      throw new GatelaneError('GIT', `添加 remote origin 失败：${res.stderr.trim() || res.stdout.trim()}`, '检查项目 Git 仓库状态后重试');
    }
  }
}

function normalizeMarkdownForCompare(text: string): string {
  const t = text.replace(/\r\n/g, '\n');
  return t.trim() ? t.trimEnd() + '\n' : '';
}

/** Update project basics: writes `.gatelane/config.yaml` (preserving unrelated keys/comments) and optional AGENTS doc. */
export async function svcUpdateProjectInfo(root: string, projectIdInput: string, body: ProjectInfoUpdateInput): Promise<ProjectInfoView> {
  const ws = await loadWorkspace(root);
  const projectId = String(projectIdInput ?? '').trim();
  const project = findProject(ws, projectId);
  if (!project) throw new GatelaneError('NOT_FOUND', `项目不存在：${projectId || '(未指定)'}`);
  const cfg = (await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: project.name }) }))).config;

  const name = body?.name !== undefined ? String(body.name ?? '').trim() : cfg.project.name || project.name;
  if (!name) throw new GatelaneError('VALIDATION', '项目名称不能为空', '填写项目名称后再保存');
  if (name.length > 100) throw new GatelaneError('VALIDATION', `项目名称过长（${name.length} > 100 字符）`, '缩短项目名称后重试');
  const description = body?.description !== undefined ? String(body.description ?? '').trim() : cfg.project.description ?? '';
  if (description.length > 2000) throw new GatelaneError('VALIDATION', '项目简介过长（最多 2000 字符）', '精简简介后重试');
  const gitUrl = body?.gitUrl !== undefined ? validateGitUrlInput(String(body.gitUrl ?? '')) : cfg.project.git_url ?? '';
  const gitUsername = body?.gitUsername !== undefined ? String(body.gitUsername ?? '').trim() : cfg.project.git_username ?? '';
  if (gitUsername.length > 200) throw new GatelaneError('VALIDATION', 'Git 账号过长（最多 200 字符）', '检查 Git 账号后重试');
  if (/[\r\n\0]/.test(gitUsername)) throw new GatelaneError('VALIDATION', 'Git 账号包含非法换行或控制字符', '检查 Git 账号后重试');
  const clearCredential = body?.clearGitCredential === true;
  const newCredential = body?.gitCredential !== undefined ? String(body.gitCredential ?? '') : '';
  if (!clearCredential && newCredential) {
    if (newCredential.length > 4000) throw new GatelaneError('VALIDATION', 'Git 密码/令牌过长（最多 4000 字符）', '检查凭证后重试');
    if (/[\r\n\0]/.test(newCredential)) throw new GatelaneError('VALIDATION', 'Git 密码/令牌包含非法换行或控制字符', '检查凭证后重试');
  }
  const pushAccount = body?.pushAccount !== undefined ? String(body.pushAccount ?? '').trim() : cfg.project.push_account ?? '';
  if (pushAccount.length > 200) throw new GatelaneError('VALIDATION', '推送账号过长（最多 200 字符）', '检查推送账号后重试');

  let rawAgentsPath = body?.agentsDocPath !== undefined ? String(body.agentsDocPath ?? '').trim().replace(/\\/g, '/') : cfg.project.agents_doc ?? '';
  if (!rawAgentsPath) rawAgentsPath = 'AGENTS.md';
  const normalizedAgentsPath = path.posix.normalize(rawAgentsPath);
  if (
    !normalizedAgentsPath ||
    normalizedAgentsPath === '.' ||
    normalizedAgentsPath === '..' ||
    normalizedAgentsPath.startsWith('../') ||
    path.isAbsolute(rawAgentsPath)
  ) {
    throw new GatelaneError('VALIDATION', `AGENTS 文档路径非法：${rawAgentsPath}`, '请填写项目目录内的相对路径（如 AGENTS.md 或 docs/AGENTS.md）');
  }

  // Update .gatelane/config.yaml through the YAML Document API so other keys/comments stay intact.
  const cfgFile = path.join(project.dir, '.gatelane', 'config.yaml');
  const rawCfg = await readTextFile(cfgFile).catch(() => null);
  let doc: Document;
  if (rawCfg && rawCfg.trim()) {
    doc = parseDocument(rawCfg);
    if (doc.errors && doc.errors.length) {
      throw new GatelaneError('VALIDATION', `配置文件解析失败：${doc.errors[0].message}`, '修复 .gatelane/config.yaml 后重试');
    }
    if (!doc.contents) doc.contents = doc.createNode({});
  } else {
    doc = new Document({ version: 1, project: {} });
  }
  try {
    const existingProject = doc.getIn(['project']);
    if (!existingProject || typeof existingProject !== 'object') doc.setIn(['project'], doc.createNode({}));
    if (doc.getIn(['project', 'language']) === undefined) {
      doc.setIn(['project', 'language'], cfg.project.language || 'zh-CN');
    }
    doc.setIn(['project', 'name'], name);
    doc.setIn(['project', 'description'], description);
    doc.setIn(['project', 'git_url'], gitUrl);
    doc.setIn(['project', 'git_username'], gitUsername);
    doc.setIn(['project', 'push_account'], pushAccount);
    doc.setIn(['project', 'agents_doc'], normalizedAgentsPath);
  } catch (e: any) {
    throw new GatelaneError('VALIDATION', `更新配置失败：${e?.message ?? String(e)}`, '检查 .gatelane/config.yaml 结构后重试');
  }
  await writeFileAtomic(cfgFile, String(doc));

  // Credential (password / access token) is kept in workspace runtime, never in config.yaml.
  if (clearCredential) {
    await clearProjectGitCredential(root, project.id);
  } else if (newCredential) {
    await saveProjectGitCredential(root, project.id, newCredential);
  }

  // Keep local `origin` in sync with the configured Git URL when the project folder is its own repo.
  await syncOriginRemote(project.dir, gitUrl);

  // Optionally update the AGENTS document content when it was edited in the modal.
  if (typeof body?.agentsContent === 'string') {
    const targetFile = path.join(project.dir, normalizedAgentsPath);
    const existingRaw = await readTextFile(targetFile).catch(() => null);
    const next = normalizeMarkdownForCompare(body.agentsContent);
    if (existingRaw === null) {
      if (next) await writeFileAtomic(targetFile, next);
    } else if (normalizeMarkdownForCompare(existingRaw) !== next) {
      await writeFileAtomic(targetFile, next);
    }
  }

  return svcGetProjectInfo(root, projectId);
}

/** Project basics shown at the top of the project's requirements page. */
export async function svcGetProjectInfo(root: string, projectIdInput: string): Promise<ProjectInfoView> {
  const ws = await loadWorkspace(root);
  const projectId = String(projectIdInput ?? '').trim();
  const project = findProject(ws, projectId);
  if (!project) throw new GatelaneError('NOT_FOUND', `项目不存在：${projectId || '(未指定)'}`);

  const config: Config = (await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: project.name }) }))).config;
  const [readme, agentsDoc, gitInfo, reqs, rawCards, credential] = await Promise.all([
    readReadme(project.dir),
    readAgentsDoc(project.dir, config.project.agents_doc),
    detectGit(project.dir),
    reqStore.listRequirements(root).catch(() => []),
    loadRawCards(project.dir).catch(() => []),
    readProjectGitCredential(root, project.id).catch(() => null),
  ]);

  const cfgDesc = (config.project.description ?? '').trim();
  const description = cfgDesc || readme?.intro || '';
  const descriptionSource: ProjectInfoView['descriptionSource'] = cfgDesc ? 'config' : description ? 'readme' : 'none';

  const cfgGit = (config.project.git_url ?? '').trim();
  const detectedRemote = stripUrlCredentials(gitInfo.remoteUrl || '');
  const gitUrl = stripUrlCredentials(cfgGit || detectedRemote || '');
  const gitUrlSource: ProjectInfoView['gitUrlSource'] = cfgGit ? 'config' : gitInfo.remoteUrl ? 'git-remote' : 'none';
  const gitUsername = (config.project.git_username ?? '').trim();

  const cfgAccount = (config.project.push_account ?? '').trim();
  const detectedAccount = formatAccount(gitInfo.userName, gitInfo.userEmail);
  const pushAccount = cfgAccount || detectedAccount;
  const pushAccountSource: ProjectInfoView['pushAccountSource'] = cfgAccount ? 'config' : detectedAccount ? 'git-config' : 'none';

  return {
    id: project.id,
    name: project.name,
    folder: projectDisplayFolder(project),
    language: config.project.language || 'zh-CN',
    description,
    descriptionSource,
    descriptionFrom: descriptionSource === 'readme' ? readme?.path ?? null : null,
    gitUrl,
    gitUrlSource,
    gitUsername,
    gitCredentialSet: !!credential?.secret,
    gitCredentialUpdatedAt: credential?.updatedAt ?? null,
    pushAccount,
    pushAccountSource,
    baseBranch: config.git.base_branch || 'main',
    currentBranch: gitInfo.currentBranch,
    isGitRepo: gitInfo.ownRepo,
    agentsDoc,
    stats: {
      requirements: reqs.filter((r) => r.project === project.id).length,
      cards: rawCards.length,
    },
  };
}
