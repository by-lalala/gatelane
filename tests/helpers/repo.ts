import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const distCli = path.join(repoRoot, 'dist', 'cli.js');
export const fixtureDir = path.join(repoRoot, 'examples', 'order-service');

export function ensureBuilt(): void {
  if (!fs.existsSync(distCli)) {
    const r = spawnSync('pnpm', ['build'], { cwd: repoRoot, shell: true, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`pnpm build failed: ${r.stderr || r.stdout}`);
  }
}

export async function makeTempDir(prefix = 'gl-'): Promise<string> {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}

export interface RunResult {
  status: number;
  stdout: string;
  stderr: string;
}

export function run(cwd: string, cmd: string, args: string[], env: Record<string, string> = {}): RunResult {
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GATELANE_NO_COLOR: '1', NO_COLOR: '1', ...env },
    shell: false,
  });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

export function runCli(cwd: string, args: string[], env: Record<string, string> = {}): RunResult {
  ensureBuilt();
  return run(cwd, process.execPath, [distCli, ...args], env);
}

export function runCliJson(cwd: string, args: string[], env: Record<string, string> = {}): { res: RunResult; json: any } {
  const res = runCli(cwd, [...args, '--json'], env);
  let json: any = null;
  try {
    json = JSON.parse(res.stdout);
  } catch {
    json = null;
  }
  return { res, json };
}

export function git(cwd: string, ...args: string[]): RunResult {
  const r = run(cwd, 'git', args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
  return r;
}

export function initGitRepo(dir: string): void {
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'user.email', 'gatelane@example.com');
  git(dir, 'config', 'user.name', 'GateLane Test');
  git(dir, 'config', 'core.autocrlf', 'false');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-m', 'chore: init', '--allow-empty');
}

export function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content, 'utf8');
  }
}

export function copyFixture(dest: string): void {
  fs.cpSync(fixtureDir, dest, { recursive: true });
}

/** Copy the fixture into a fresh temp git repo (committed on main). */
export function makeFixtureRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gl-fixture-'));
  copyFixture(dir);
  initGitRepo(dir);
  return dir;
}

export function cleanupDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}
