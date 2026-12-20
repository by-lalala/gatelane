import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { installHooks, preCommitScript, prePushScript, HOOK_MARKER, resolveHooksDir } from '../../../src/adapters/git/hooks';
import { defaultConfig } from '../../../src/core/config/schema';
import { makeTempDir, cleanupDir, initGitRepo, writeFiles } from '../../helpers/repo';

describe('hooks: scripts & installation', () => {
  it('scripts contain marker and gate commands', () => {
    const pre = preCommitScript();
    expect(pre.startsWith('#!/bin/sh')).toBe(true);
    expect(pre).toContain(HOOK_MARKER);
    expect(pre).toContain('gate staged');
    expect(pre).toContain('pre-commit.local');
    const post = prePushScript();
    expect(post).toContain('gate pr --card');
    expect(post).toContain('id-from-branch');
    expect(post).toContain('pre-push.local');
  });

  it('installs pre-commit and pre-push idempotently and preserves third-party hooks', async () => {
    const dir = await makeTempDir('gl-hooks-');
    try {
      writeFiles(dir, { 'README.md': 'hi\n' });
      initGitRepo(dir);
      const hooksDir = await resolveHooksDir(dir);
      fs.mkdirSync(hooksDir, { recursive: true });
      const existing = path.join(hooksDir, 'pre-commit');
      fs.writeFileSync(existing, '#!/bin/sh\necho third-party\n', 'utf8');

      const config = defaultConfig();
      const r1 = await installHooks(dir, config);
      expect(r1.installed.sort()).toEqual(['pre-commit', 'pre-push']);
      expect(r1.skipped).toEqual([]);
      const pre = fs.readFileSync(path.join(hooksDir, 'pre-commit'), 'utf8');
      expect(pre).toContain(HOOK_MARKER);
      expect(pre).toContain('gate staged');
      expect(fs.readFileSync(path.join(hooksDir, 'pre-commit.local'), 'utf8')).toContain('third-party');
      expect(fs.readFileSync(path.join(hooksDir, 'pre-push'), 'utf8')).toContain('gate pr --card');

      const r2 = await installHooks(dir, config);
      expect(r2.installed).toEqual([]);
      expect(r2.skipped.sort()).toEqual(['pre-commit', 'pre-push']);
      expect(fs.readFileSync(path.join(hooksDir, 'pre-commit'), 'utf8').match(/gatelane-managed hook/g)).toHaveLength(1);
    } finally {
      cleanupDir(dir);
    }
  });

  it('skips pre-push when hooks.pre_push is false', async () => {
    const dir = await makeTempDir('gl-hooks2-');
    try {
      writeFiles(dir, { 'README.md': 'hi\n' });
      initGitRepo(dir);
      const config = { ...defaultConfig(), hooks: { pre_push: false } };
      const r = await installHooks(dir, config);
      expect(r.installed).toEqual(['pre-commit']);
      const hooksDir = await resolveHooksDir(dir);
      expect(fs.existsSync(path.join(hooksDir, 'pre-push'))).toBe(false);
    } finally {
      cleanupDir(dir);
    }
  });
});
