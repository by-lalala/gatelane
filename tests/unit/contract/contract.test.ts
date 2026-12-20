import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseConfigText } from '../../../src/core/config/load';
import { defaultConfig } from '../../../src/core/config/schema';
import { registry, finding, type Rule } from '../../../src/core/rules/registry';
import { findVagueWord, DEFAULT_VAGUE_WORDS } from '../../../src/core/rules/text';
import { repoRoot } from '../../helpers/repo';

describe('contract: config schema', () => {
  const sample = fs.readFileSync(path.join(repoRoot, 'templates', 'config.yaml'), 'utf8');

  it('accepts appendix A sample and fills defaults', () => {
    const res = parseConfigText(sample);
    expect(res.ok).toBe(true);
    expect(res.issues).toEqual([]);
    expect(res.config.project.name).toBe('order-service');
    expect(res.config.wip.in_progress).toBe(3);
    expect(res.config.plan.mode).toBe('first-and-risk');
    expect(res.config.dag.weights).toEqual({ S: 1, M: 2, L: 3 });
    expect(res.config.align.max_size_gap).toBe(1);
    expect(res.config.align.max_file_ratio).toBe(3);
    expect(res.config.gate.rules.scope).toBe('block');
    expect(res.config.agents.max_total).toBe(3);
    expect(res.config.board.port).toBe(4173);
    expect(res.config.board.heartbeat_ttl_seconds).toBe(120);
  });

  it('fills defaults from an empty config', () => {
    const res = parseConfigText('version: 1\n');
    expect(res.ok).toBe(true);
    expect(res.config.project.name).toBe('project');
    expect(res.config.gate.protected_paths).toContain('.gatelane/**');
    expect(res.config.spec.vague_words).toEqual(DEFAULT_VAGUE_WORDS);
    expect(defaultConfig({ projectName: 'demo' }).project.name).toBe('demo');
  });

  it('returns field-path issues for invalid config without throwing', () => {
    const res = parseConfigText('version: 1\nwip:\n  in_progress: not-a-number\nunknown_top: 1\n');
    expect(res.ok).toBe(false);
    const targets = res.issues.map((i) => i.target).join(',');
    expect(targets).toContain('wip.in_progress');
    expect(res.issues.some((i) => i.rule === 'CONFIG' && i.level === 'error')).toBe(true);
    expect(res.issues.every((i) => !!i.hint)).toBe(true);
  });

  it('reports YAML syntax errors as CONFIG issue', () => {
    const res = parseConfigText('version: 1\n  bad: [unclosed\n');
    expect(res.ok).toBe(false);
    expect(res.issues[0].rule).toBe('CONFIG');
  });
});

describe('contract: rule registry & text helpers', () => {
  it('registers and lists rules by scope', () => {
    const r: Rule = { id: 'X001', scope: 'card', level: 'warn', title: 'demo', check: () => null };
    registry.register(r);
    expect(registry.get('X001')).toBe(r);
    expect(registry.list('card').some((x) => x.id === 'X001')).toBe(true);
    expect(registry.list('card').map((x) => x.id)).toEqual([...registry.list('card').map((x) => x.id)].sort((a, b) => a.localeCompare(b)));
    const f = finding('X001', 'warn', 'msg', { target: 'T1' });
    expect(f).toEqual({ rule: 'X001', level: 'warn', message: 'msg', target: 'T1' });
  });

  it('vague word matching', () => {
    expect(findVagueWord('体验流畅', DEFAULT_VAGUE_WORDS)).toBe('流畅');
    expect(findVagueWord('返回 403', DEFAULT_VAGUE_WORDS)).toBeNull();
    expect(findVagueWord('体验良好', ['良好'])).toBe('良好');
  });
});
