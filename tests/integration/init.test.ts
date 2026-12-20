import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeTempDir, cleanupDir, runCli, runCliJson, initGitRepo, writeFiles } from '../helpers/repo';

describe('integration: gatelane init', () => {
  it('initializes directory tree, config, prompts, flows, AGENTS.md and .gitignore idempotently', async () => {
    const dir = await makeTempDir('gl-i-init-');
    try {
      writeFiles(dir, { 'README.md': '# demo\n' });
      initGitRepo(dir);
      const r1 = runCliJson(dir, ['init']);
      expect(r1.res.status).toBe(0);
      expect(r1.json.ok).toBe(true);
      expect(r1.json.command).toBe('init');
      expect(r1.json.data.configCreated).toBe(true);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'config.yaml'))).toBe(true);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'prompts', 'split-cards.md'))).toBe(true);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'flows', 'feature-standard.yaml'))).toBe(true);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'))).toBe(true);
      const agents1 = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
      expect(agents1.match(/gatelane:begin/g)).toHaveLength(1);
      const gi1 = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
      expect(gi1).toContain('.gatelane/generated/');
      expect(gi1).toContain('.gatelane/evidence/*/verify.json');

      const r2 = runCliJson(dir, ['init']);
      expect(r2.res.status).toBe(0);
      expect(r2.json.data.configCreated).toBe(false);
      expect(r2.json.data.gitignoreAdded).toEqual([]);
      expect(r2.json.data.prompts.copied).toEqual([]);
      expect(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8')).toBe(agents1);
      expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toBe(gi1);
    } finally {
      cleanupDir(dir);
    }
  });

  it('--with-action and --with-hooks wire CI workflow and git hooks', async () => {
    const dir = await makeTempDir('gl-i-init2-');
    try {
      writeFiles(dir, { 'README.md': '# demo\n' });
      initGitRepo(dir);
      const r = runCli(dir, ['init', '--with-action', '--with-hooks']);
      expect(r.status).toBe(0);
      expect(fs.existsSync(path.join(dir, '.github', 'workflows', 'gatelane-gate.yml'))).toBe(true);
      const hook = path.join(dir, '.git', 'hooks', 'pre-commit');
      expect(fs.existsSync(hook)).toBe(true);
      expect(fs.readFileSync(hook, 'utf8')).toContain('gate staged');
    } finally {
      cleanupDir(dir);
    }
  });

  it('--help lists all commands and exits 0', async () => {
    const dir = await makeTempDir('gl-i-help-');
    try {
      const r = runCli(dir, ['--help']);
      expect(r.status).toBe(0);
      for (const cmd of ['init', 'spec', 'card', 'plan', 'dag', 'next', 'dispatch', 'verify', 'ac', 'gate', 'review', 'status', 'archive', 'metrics', 'retro', 'agent', 'board', 'flow', 'hooks', 'ci', 'prompts']) {
        expect(r.stdout).toContain(cmd);
      }
    } finally {
      cleanupDir(dir);
    }
  });
});
