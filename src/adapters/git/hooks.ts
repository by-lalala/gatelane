import fs from 'node:fs/promises';
import path from 'node:path';
import type { Config } from '../../core/config/schema';
import { GatelaneError } from '../../shared/errors';
import { git, isGitRepo } from './git';

export const HOOK_MARKER = '# gatelane-managed';

export function preCommitScript(): string {
  return [
    '#!/bin/sh',
    `${HOOK_MARKER} hook (do not remove this line)`,
    'DIR="$(cd "$(dirname "$0")" && pwd)"',
    'if [ -x "$DIR/pre-commit.local" ]; then "$DIR/pre-commit.local" "$@" || exit $?; fi',
    'if [ -n "$GATELANE_BIN" ]; then',
    '  $GATELANE_BIN gate staged',
    'else',
    '  gatelane gate staged',
    'fi',
    '',
  ].join('\n');
}

export function prePushScript(): string {
  return [
    '#!/bin/sh',
    `${HOOK_MARKER} hook (do not remove this line)`,
    'DIR="$(cd "$(dirname "$0")" && pwd)"',
    'if [ -x "$DIR/pre-push.local" ]; then "$DIR/pre-push.local" "$@" || exit $?; fi',
    'BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null)',
    'if [ -n "$GATELANE_BIN" ]; then',
    '  CARD=$($GATELANE_BIN card id-from-branch "$BRANCH" 2>/dev/null)',
    '  if [ -n "$CARD" ]; then $GATELANE_BIN gate pr --card "$CARD"; fi',
    'else',
    '  CARD=$(gatelane card id-from-branch "$BRANCH" 2>/dev/null)',
    '  if [ -n "$CARD" ]; then gatelane gate pr --card "$CARD"; fi',
    'fi',
    '',
  ].join('\n');
}

export async function resolveHooksDir(root: string): Promise<string> {
  const rel = (await git(['rev-parse', '--git-path', 'hooks'], root)).trim();
  return path.isAbsolute(rel) ? rel : path.resolve(root, rel);
}

export interface InstallHooksResult {
  hooksDir: string;
  installed: string[];
  skipped: string[];
}

async function installOne(hooksDir: string, name: string, script: string): Promise<'installed' | 'skipped'> {
  const target = path.join(hooksDir, name);
  let existing: string | null = null;
  try {
    existing = await fs.readFile(target, 'utf8');
  } catch {
    existing = null;
  }
  if (existing !== null && !existing.includes(HOOK_MARKER)) {
    // preserve third-party hook as <name>.local, called by our wrapper
    const local = path.join(hooksDir, `${name}.local`);
    await fs.writeFile(local, existing, 'utf8');
    await fs.chmod(local, 0o755).catch(() => {});
  }
  if (existing !== null && existing.includes(HOOK_MARKER) && existing === script) {
    return 'skipped';
  }
  await fs.writeFile(target, script, 'utf8');
  await fs.chmod(target, 0o755).catch(() => {});
  return 'installed';
}

export async function installHooks(root: string, config: Config): Promise<InstallHooksResult> {
  if (!(await isGitRepo(root))) {
    throw new GatelaneError('GIT', '当前目录不是 git 仓库，无法安装 hooks', '在 git 仓库根目录执行');
  }
  const hooksDir = await resolveHooksDir(root);
  await fs.mkdir(hooksDir, { recursive: true });
  const installed: string[] = [];
  const skipped: string[] = [];
  const targets: [string, string][] = [['pre-commit', preCommitScript()]];
  if (config.hooks.pre_push) targets.push(['pre-push', prePushScript()]);
  for (const [name, script] of targets) {
    const r = await installOne(hooksDir, name, script);
    (r === 'installed' ? installed : skipped).push(name);
  }
  return { hooksDir, installed, skipped };
}
