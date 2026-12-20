import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { upsertAgentsBlock, appendGitignore, runInit, AGENTS_BEGIN, AGENTS_END } from '../../../src/cli/commands/init';
import { makeTempDir, cleanupDir } from '../../helpers/repo';

describe('init: AGENTS.md & .gitignore helpers', () => {
  it('creates, appends and updates AGENTS block idempotently', () => {
    const created = upsertAgentsBlock(null);
    expect(created.action).toBe('created');
    expect(created.content).toContain(AGENTS_BEGIN);
    expect(created.content).toContain(AGENTS_END);
    const appended = upsertAgentsBlock('# My rules\n');
    expect(appended.action).toBe('appended');
    expect(appended.content.match(/gatelane:begin/g)).toHaveLength(1);
    const updated = upsertAgentsBlock(appended.content);
    expect(updated.action).toBe('updated');
    expect(updated.content.match(/gatelane:begin/g)).toHaveLength(1);
    expect(updated.content.startsWith('# My rules')).toBe(true);
  });

  it('appends gitignore lines only once', () => {
    const first = appendGitignore(null);
    expect(first.added).toContain('.gatelane/generated/');
    expect(first.added).toContain('.gatelane/runtime/');
    expect(first.added).toContain('.gatelane/evidence/*/verify.json');
    expect(first.added).toContain('.gatelane/metrics/snapshot.md');
    const second = appendGitignore(first.content);
    expect(second.added).toEqual([]);
    expect(second.content).toBe(first.content);
  });
});

describe('init: runInit', () => {
  it('creates full directory tree and is idempotent', async () => {
    const dir = await makeTempDir('gl-init-');
    try {
      const res1: any = await runInit(dir, {});
      expect(res1.configCreated).toBe(true);
      for (const d of ['specs', 'cards', 'plans', 'evidence', 'runtime/agents', 'runtime/flows', 'flows', 'prompts', 'generated', 'metrics', 'retro', 'archive']) {
        expect(fs.existsSync(path.join(dir, '.gatelane', d))).toBe(true);
      }
      expect(fs.readFileSync(path.join(dir, '.gatelane', 'config.yaml'), 'utf8')).toContain(`name: ${path.basename(dir)}`);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'prompts', 'spec-clarify.md'))).toBe(true);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'prompts', 'split-cards.md'))).toBe(true);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'flows', 'feature-standard.yaml'))).toBe(true);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'flows', 'bugfix-standard.yaml'))).toBe(true);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'))).toBe(true);
      expect(res1.agentsMd).toBe('created');
      expect(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8')).toContain('gatelane:begin');

      // user modifies a prompt; second init must not overwrite it
      const promptPath = path.join(dir, '.gatelane', 'prompts', 'plan.md');
      fs.appendFileSync(promptPath, '\n<!-- custom -->\n');
      const agentsBefore = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
      const res2: any = await runInit(dir, {});
      expect(res2.configCreated).toBe(false);
      expect(res2.prompts.copied).toEqual([]);
      expect(res2.gitignoreAdded).toEqual([]);
      expect(fs.readFileSync(promptPath, 'utf8')).toContain('<!-- custom -->');
      const agentsAfter = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
      expect(agentsAfter).toBe(agentsBefore);
      expect(agentsAfter.match(/gatelane:begin/g)).toHaveLength(1);
      const gi = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
      expect(gi.match(/\.gatelane\/generated\//g)).toHaveLength(1);
    } finally {
      cleanupDir(dir);
    }
  });

  it('writes GitHub Actions workflow with --with-action', async () => {
    const dir = await makeTempDir('gl-init-action-');
    try {
      const res: any = await runInit(dir, { withAction: true });
      const wf = path.join(dir, '.github', 'workflows', 'gatelane-gate.yml');
      expect(res.action).toBe('.github/workflows/gatelane-gate.yml');
      const content = fs.readFileSync(wf, 'utf8');
      expect(content).toContain('name: gatelane-gate');
      expect(content).toContain('npx gatelane gate pr');
    } finally {
      cleanupDir(dir);
    }
  });
});
