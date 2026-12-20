import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeTempDir, cleanupDir, runCli, runCliJson, initGitRepo, writeFiles } from '../helpers/repo';

describe('integration: hooks / ci / prompts sync / init flags', () => {
  it('hooks install is idempotent; ci init protects existing; prompts sync skips then overwrites with --force', async () => {
    const dir = await makeTempDir('gl-i-auto-');
    try {
      writeFiles(dir, { 'README.md': '# demo\n' });
      initGitRepo(dir);
      expect(runCli(dir, ['init']).status).toBe(0);

      const h1 = runCliJson(dir, ['hooks', 'install']);
      expect(h1.res.status).toBe(0);
      expect(h1.json.data.installed.sort()).toEqual(['pre-commit', 'pre-push']);
      const hookPath = path.join(dir, '.git', 'hooks', 'pre-commit');
      const hookContent = fs.readFileSync(hookPath, 'utf8');
      expect(hookContent).toContain('gate staged');
      expect(fs.readFileSync(path.join(dir, '.git', 'hooks', 'pre-push'), 'utf8')).toContain('gate pr --card');

      const h2 = runCliJson(dir, ['hooks', 'install']);
      expect(h2.json.data.installed).toEqual([]);
      expect(h2.json.data.skipped.sort()).toEqual(['pre-commit', 'pre-push']);
      expect(fs.readFileSync(hookPath, 'utf8')).toBe(hookContent);

      // ci init
      const c1 = runCliJson(dir, ['ci', 'init']);
      expect(c1.res.status).toBe(0);
      const wf = path.join(dir, '.github', 'workflows', 'gatelane-gate.yml');
      expect(fs.readFileSync(wf, 'utf8')).toContain('npx gatelane gate pr');
      fs.appendFileSync(wf, '# custom\n');
      const c2 = runCliJson(dir, ['ci', 'init']);
      expect(c2.res.status).toBe(1);
      expect(fs.readFileSync(wf, 'utf8')).toContain('# custom');
      const c3 = runCliJson(dir, ['ci', 'init', '--force']);
      expect(c3.res.status).toBe(0);
      expect(fs.readFileSync(wf, 'utf8')).not.toContain('# custom');
      expect(fs.readFileSync(wf, 'utf8')).toContain('npx gatelane gate pr');

      // prompts sync
      const planPrompt = path.join(dir, '.gatelane', 'prompts', 'plan.md');
      fs.appendFileSync(planPrompt, '\n<!-- custom prompt -->\n');
      const p1 = runCliJson(dir, ['prompts', 'sync']);
      expect(p1.res.status).toBe(0);
      expect(p1.json.data.copied).toEqual([]);
      expect(p1.json.data.skipped).toContain('plan.md');
      expect(fs.readFileSync(planPrompt, 'utf8')).toContain('<!-- custom prompt -->');
      const p2 = runCliJson(dir, ['prompts', 'sync', '--force']);
      expect(p2.res.status).toBe(0);
      expect(p2.json.data.copied).toContain('plan.md');
      expect(fs.readFileSync(planPrompt, 'utf8')).not.toContain('<!-- custom prompt -->');
    } finally {
      cleanupDir(dir);
    }
  });

  it('init --with-action --with-hooks wires workflow and hooks with no duplicate lines on rerun', async () => {
    const dir = await makeTempDir('gl-i-auto2-');
    try {
      writeFiles(dir, { 'README.md': '# demo\n' });
      initGitRepo(dir);
      const r1 = runCliJson(dir, ['init', '--with-action', '--with-hooks']);
      expect(r1.res.status).toBe(0);
      expect(fs.existsSync(path.join(dir, '.github', 'workflows', 'gatelane-gate.yml'))).toBe(true);
      expect(fs.existsSync(path.join(dir, '.git', 'hooks', 'pre-commit'))).toBe(true);
      const r2 = runCliJson(dir, ['init', '--with-action', '--with-hooks']);
      expect(r2.res.status).toBe(0);
      expect(r2.json.data.hooks.skipped.sort()).toEqual(['pre-commit', 'pre-push']);
      const wf = fs.readFileSync(path.join(dir, '.github', 'workflows', 'gatelane-gate.yml'), 'utf8');
      expect(wf.match(/name: gatelane-gate/g)).toHaveLength(1);
    } finally {
      cleanupDir(dir);
    }
  });
});
