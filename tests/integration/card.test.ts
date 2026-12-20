import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeTempDir, cleanupDir, runCli, runCliJson, copyFixture, initGitRepo, makeFixtureRepo } from '../helpers/repo';

describe('integration: card commands', () => {
  it('card check on the fixture passes, is JSON-parsable and writes back plan.required only', () => {
    const dir = makeFixtureRepo();
    try {
      const r = runCliJson(dir, ['card', 'check']);
      expect(r.res.status).toBe(0);
      expect(r.json.ok).toBe(true);
      expect(r.json.command).toBe('card check');
      expect(Array.isArray(r.json.data.cards)).toBe(true);
      expect(r.json.data.cards).toHaveLength(6);
      const t4 = r.json.data.cards.find((c: any) => c.id === 'T4');
      expect(t4.planRequired).toBe(true);
      const t2 = r.json.data.cards.find((c: any) => c.id === 'T2');
      expect(t2.planRequired).toBe(false);
    } finally {
      cleanupDir(dir);
    }
  });

  it('card check fails (exit 1) on invalid cards and preserves body when rewriting plan.required', async () => {
    const dir = await makeTempDir('gl-i-card-');
    try {
      runCli(dir, ['init']);
      const cardPath = path.join(dir, '.gatelane', 'cards', 'T1-demo.md');
      fs.writeFileSync(
        cardPath,
        ['---', '# comment kept', 'id: T1', 'title: Demo', 'type: feature', 'status: backlog', 'risk: high', 'size: M', 'depends_on: [T9]', 'write_scope:', '  - src/a.ts', 'acceptance:', '  - id: AC1', '    text: "体验流畅"', '    verify: "cmd:5"', 'verify_commands:', '  - npm test', 'out_of_scope: []', 'reviewer: null', 'plan:', '  required: false', '---', '', '## 目标与背景', '正文原样保留', ''].join('\n'),
        'utf8',
      );
      const r = runCliJson(dir, ['card', 'check', 'T1']);
      expect(r.res.status).toBe(1);
      expect(r.json.ok).toBe(false);
      const ids = r.json.issues.map((i: any) => i.rule);
      expect(ids).toEqual(expect.arrayContaining(['C003', 'C004', 'C006', 'C010']));
      const raw = fs.readFileSync(cardPath, 'utf8');
      expect(raw).toContain('# comment kept');
      expect(raw).toContain('正文原样保留');
      expect(raw).toMatch(/required: true/); // high risk => plan.required rewritten
    } finally {
      cleanupDir(dir);
    }
  });

  it('card import --dry-run writes nothing; with errors refuses to write unless --force-write; valid import writes cards + event', async () => {
    const dir = await makeTempDir('gl-i-import-');
    try {
      runCli(dir, ['init']);
      const block = (id: string, title: string, extra = '') =>
        ['---', `id: ${id}`, `title: ${title}`, 'type: feature', 'status: backlog', 'risk: medium', 'size: S', 'depends_on: []', 'write_scope:', '  - src/' + id.toLowerCase() + '.ts', 'acceptance:', '  - id: AC1', '    text: "返回 200"', '    verify: "cmd:0"', 'verify_commands:', '  - npm test', 'out_of_scope:', '  - 不改前端', 'reviewer: null', '---', '', '## 目标与背景', '正文', ''].join('\n') + extra;
      const good = path.join(dir, 'draft.md');
      fs.writeFileSync(good, ['# 拆卡', block('T1', '契约卡').replace('type: feature', 'type: contract'), block('T2', '实现卡'), '## 依赖分层', '- Wave 1: T1', ''].join('\n'), 'utf8');

      const dry = runCliJson(dir, ['card', 'import', good, '--dry-run']);
      expect(dry.res.status).toBe(0);
      expect(dry.json.data.dryRun).toBe(true);
      expect(fs.readdirSync(path.join(dir, '.gatelane', 'cards'))).toEqual([]);

      const real = runCliJson(dir, ['card', 'import', good]);
      expect(real.res.status).toBe(0);
      expect(real.json.data.written).toHaveLength(2);
      const files = fs.readdirSync(path.join(dir, '.gatelane', 'cards')).sort();
      expect(files).toEqual(['T1-card.md', 'T2-card.md']);
      const events = fs.readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8');
      expect(events).toContain('card_imported');

      // broken card block: error blocks default write, --force-write writes as backlog
      const bad = path.join(dir, 'bad.md');
      fs.writeFileSync(bad, block('T3', '坏卡').replace('text: "返回 200"', 'text: "体验良好"').replace('status: backlog', 'status: ready'), 'utf8');
      const refused = runCliJson(dir, ['card', 'import', bad]);
      expect(refused.res.status).toBe(1);
      expect(refused.json.data.written).toEqual([]);
      const forced = runCliJson(dir, ['card', 'import', bad, '--force-write']);
      expect(forced.res.status).toBe(0);
      expect(forced.json.data.written).toHaveLength(1);
      const t3 = fs.readFileSync(path.join(dir, '.gatelane', 'cards', 'T3-card.md'), 'utf8');
      expect(t3).toContain('status: backlog');
    } finally {
      cleanupDir(dir);
    }
  });

  it('card new / list / show / id-from-branch', () => {
    const dir = makeFixtureRepo();
    try {
      const list = runCliJson(dir, ['card', 'list', '--status', 'ready']);
      expect(list.res.status).toBe(0);
      expect(list.json.data.cards.length).toBe(6);
      const wave2 = runCliJson(dir, ['card', 'list', '--wave', '2']);
      expect(wave2.json.data.cards.map((c: any) => c.id).sort()).toEqual(['T2', 'T3']);

      const show = runCli(dir, ['card', 'show', 'T2']);
      expect(show.status).toBe(0);
      expect(show.stdout).toContain('Backend CSV export core');

      // human output of id-from-branch is only the id (CI captures stdout)
      const idb = runCli(dir, ['card', 'id-from-branch', 'feat/t2-backend-csv-export-core']);
      expect(idb.status).toBe(0);
      expect(idb.stdout.trim()).toBe('T2');
      const idJson = runCliJson(dir, ['card', 'id-from-branch', 'feat/t4-permission-and-audit']);
      expect(idJson.json.data.id).toBe('T4');
      const noMatch = runCli(dir, ['card', 'id-from-branch', 'chore/cleanup']);
      expect(noMatch.status).toBe(2);

      const nw = runCliJson(dir, ['card', 'new', 'T7', '--title', 'Audit export events', '--type', 'feature']);
      expect(nw.res.status).toBe(0);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'cards', 'T7-audit-export-events.md'))).toBe(true);
    } finally {
      cleanupDir(dir);
    }
  });
});
