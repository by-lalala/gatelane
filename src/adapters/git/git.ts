import { execa } from 'execa';
import { GatelaneError } from '../../shared/errors';

export interface GitResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface GitRawOptions {
  /** Extra environment variables (merged with process.env). */
  env?: Record<string, string>;
  timeout?: number;
}

export async function gitRaw(args: string[], cwd = process.cwd(), opts: GitRawOptions = {}): Promise<GitResult> {
  const res = await execa('git', args, {
    cwd,
    reject: false,
    timeout: opts.timeout ?? 60000,
    ...(opts.env ? { env: { ...process.env, ...opts.env } } : {}),
  });
  return {
    stdout: (res.stdout ?? '').toString(),
    stderr: (res.stderr ?? '').toString(),
    exitCode: res.exitCode ?? 1,
  };
}

export async function git(args: string[], cwd = process.cwd()): Promise<string> {
  const res = await gitRaw(args, cwd);
  if (res.exitCode !== 0) {
    throw new GatelaneError('GIT', `git ${args.join(' ')} 失败: ${res.stderr.trim() || res.stdout.trim()}`, '确认当前目录是 git 仓库且分支/路径存在', {
      args,
      stderr: res.stderr,
    });
  }
  return res.stdout.trim();
}

export async function isGitRepo(cwd = process.cwd()): Promise<boolean> {
  const res = await gitRaw(['rev-parse', '--is-inside-work-tree'], cwd);
  return res.exitCode === 0 && res.stdout.trim() === 'true';
}

export async function headSha(cwd = process.cwd()): Promise<string> {
  return git(['rev-parse', 'HEAD'], cwd);
}

export async function currentBranch(cwd = process.cwd()): Promise<string> {
  return git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
}

export async function topLevel(cwd = process.cwd()): Promise<string> {
  return git(['rev-parse', '--show-toplevel'], cwd);
}

export async function gitDir(cwd = process.cwd()): Promise<string> {
  const raw = await git(['rev-parse', '--git-dir'], cwd);
  const path = await import('node:path');
  return path.isAbsolute(raw) ? raw : path.resolve(cwd, raw);
}

export async function revParse(ref: string, cwd = process.cwd()): Promise<string | null> {
  const res = await gitRaw(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd);
  return res.exitCode === 0 ? res.stdout.trim() : null;
}

export interface NameStatusEntry {
  status: string;
  path: string;
  oldPath?: string;
}

export function parseNameStatus(raw: string): NameStatusEntry[] {
  const out: NameStatusEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 2) continue;
    const status = parts[0].trim();
    if (status.startsWith('R') || status.startsWith('C')) {
      out.push({ status: status[0], oldPath: parts[1], path: parts[2] ?? parts[1] });
    } else {
      out.push({ status: status[0], path: parts[1] });
    }
  }
  return out;
}

export async function nameStatus(args: string[], cwd = process.cwd()): Promise<NameStatusEntry[]> {
  const raw = await git(['diff', '--name-status', ...args], cwd);
  return parseNameStatus(raw);
}

export async function diffText(args: string[], cwd = process.cwd()): Promise<string> {
  return git(['diff', '--no-color', ...args], cwd);
}

export async function statusShort(cwd = process.cwd()): Promise<string> {
  return git(['status', '--porcelain'], cwd);
}
