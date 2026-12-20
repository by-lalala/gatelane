import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execa } from 'execa';
import { makeTempDir, cleanupDir, copyFixture, runCli, runCliJson } from '../helpers/repo';

function cardBlock(id: string, title: string, deps: string[], scope: string[], reqId: string): string {
  return [
    '---',
    `id: ${id}`,
    `title: ${title}`,
    'type: feature',
    'status: backlog',
    'risk: low',
    'size: S',
    `depends_on: [${deps.join(', ')}]`,
    'write_scope:',
    ...scope.map((s) => `  - ${s}`),
    'acceptance:',
    '  - id: AC1',
    '    text: "返回 200 且响应包含 status 字段"',
    '    verify: "cmd:0"',
    'verify_commands:',
    '  - npm test',
    'estimated_files: 2',
    'out_of_scope:',
    '  - 不改前端',
    `requirement: ${reqId}`,
    '---',
    '',
    '## 目标与背景',
    '拆卡正文',
    '',
  ].join('\n');
}

describe('integration: requirement CLI workflow', () => {
  it('new → ai-optimize → confirm → split → import-cards → start, plus card import --requirement', async () => {
    const ws = await makeTempDir('gl-i-reqcli-');
    try {
      fs.mkdirSync(path.join(ws, '.gatelane'), { recursive: true });
      fs.writeFileSync(
        path.join(ws, '.gatelane', 'workspace.yaml'),
        ['version: 1', 'name: CLI 工作台', 'projects_root: ["projects"]', 'include_self: false', 'ai:', '  command: ""', '  timeout_seconds: 30', ''].join('\n'),
        'utf8',
      );
      const alpha = path.join(ws, 'projects', 'alpha');
      fs.mkdirSync(alpha, { recursive: true });
      copyFixture(alpha);
      fs.writeFileSync(
        path.join(ws, 'draft.md'),
        '# 订单导出增强\n\n支持按状态筛选后导出 CSV。\n- 新增筛选参数 status\n- 导出接口兼容旧调用\n',
        'utf8',
      );

      const nw = runCliJson(ws, ['requirement', 'new', '--title', '订单导出增强', '--project', 'alpha', '--file', 'draft.md', '--owner', 'tester']);
      expect(nw.res.status).toBe(0);
      expect(nw.json.data).toMatchObject({ id: 'req-0001', status: 'draft', statusLabel: '草稿', project: 'alpha' });
      expect(fs.existsSync(path.join(ws, '.gatelane', 'requirements', 'req-0001', 'requirement.md'))).toBe(true);

      const list1 = runCliJson(ws, ['requirement', 'list']);
      expect(list1.res.status).toBe(0);
      expect(list1.json.data.total).toBe(1);
      expect(list1.json.data.counts.draft).toBe(1);

      // early confirm rejected (exit 1) without AI optimize
      const early = runCli(ws, ['requirement', 'confirm', 'req-0001', '--by', 'tester']);
      expect(early.status).toBe(1);

      const opt = runCliJson(ws, ['requirement', 'ai-optimize', 'req-0001']);
      expect(opt.res.status).toBe(0);
      expect(opt.json.data).toMatchObject({ status: 'ai_review', aiState: 'done', aiOptimizer: 'builtin' });
      const optimizedContent: string = opt.json.data.content;
      expect(optimizedContent).toContain('AI 优化补充');
      expect(optimizedContent).toContain('## 验收标准');
      expect(optimizedContent).toContain('新增筛选参数 status');

      fs.writeFileSync(path.join(ws, 'human.md'), optimizedContent + '\n<!-- 人工修订 -->\n', 'utf8');
      const confirm = runCliJson(ws, ['requirement', 'confirm', 'req-0001', '--by', 'tester', '--file', 'human.md']);
      expect(confirm.res.status).toBe(0);
      expect(confirm.json.data).toMatchObject({ status: 'confirmed', statusLabel: '已确认' });
      expect(confirm.json.data.content).toContain('人工修订');

      const split = runCliJson(ws, ['requirement', 'split', 'req-0001']);
      expect(split.res.status).toBe(0);
      expect(split.json.data.status).toBe('splitting');
      const packetPath = path.join(ws, '.gatelane', 'requirements', 'req-0001', 'split-packet.md');
      expect(fs.existsSync(packetPath)).toBe(true);
      expect(fs.readFileSync(packetPath, 'utf8')).toContain('requirement: req-0001');

      // start before importing cards is rejected
      expect(runCli(ws, ['requirement', 'start', 'req-0001']).status).toBe(1);

      // invalid import rejected and nothing written
      fs.writeFileSync(path.join(ws, 'bad-split.md'), cardBlock('R1', 'Bad', [], ['src/r1/**'], 'req-0001').replace('返回 200 且响应包含 status 字段', '体验流畅'), 'utf8');
      const badImp = runCliJson(ws, ['requirement', 'import-cards', 'req-0001', 'bad-split.md']);
      expect(badImp.res.status).toBe(1);
      expect(badImp.json.issues.some((i: any) => i.rule === 'C003')).toBe(true);

      // valid import
      const splitMd = [
        cardBlock('R1', 'Export filter core', [], ['src/features/order-export/filter.mjs'], 'req-0001'),
        cardBlock('R2', 'Filter route and e2e', ['R1'], ['e2e/filter.test.mjs'], 'req-0001'),
      ].join('\n');
      fs.writeFileSync(path.join(ws, 'split.md'), splitMd, 'utf8');
      const sub = runCliJson(ws, ['requirement', 'submit-split', 'req-0001', 'split.md']);
      expect(sub.res.status).toBe(0);
      expect(sub.json.data.splitResult.candidates).toHaveLength(2);
      expect(sub.json.data.splitResult.okCount).toBe(2);
      expect(fs.existsSync(path.join(ws, '.gatelane', 'requirements', 'req-0001', 'split-result.md'))).toBe(true);
      const showBefore = runCliJson(ws, ['requirement', 'show', 'req-0001']);
      expect(showBefore.json.data.splitResult.exists).toBe(true);
      const badSelect = runCliJson(ws, ['requirement', 'import-cards', 'req-0001', '--select', 'NOPE']);
      expect(badSelect.res.status).toBe(1);
      const imp = runCliJson(ws, ['requirement', 'import-cards', 'req-0001', '--select', 'R1,R2']);
      expect(imp.res.status).toBe(0);
      expect(imp.json.data).toMatchObject({ ok: true, count: 2 });
      const cardsDir = path.join(alpha, '.gatelane', 'cards');
      expect(fs.existsSync(path.join(cardsDir, 'R1-export-filter-core.md'))).toBe(true);
      expect(fs.readFileSync(path.join(cardsDir, 'R1-export-filter-core.md'), 'utf8')).toContain('requirement: req-0001');

      // card import --requirement attaches requirement to cards imported via the generic CLI
      const cliCard = cardBlock('R3', 'Extra card via card import', [], ['src/features/order-export/extra.mjs'], 'req-0001').replace(`requirement: req-0001\n`, '');
      fs.writeFileSync(path.join(ws, 'extra-card.md'), cliCard, 'utf8');
      const ci = runCliJson(alpha, ['card', 'import', path.join(ws, 'extra-card.md'), '--requirement', 'req-0001']);
      expect(ci.res.status).toBe(0);
      const extraPath = fs.readdirSync(cardsDir).find((n) => n.startsWith('R3-'));
      expect(extraPath).toBeTruthy();
      expect(fs.readFileSync(path.join(cardsDir, extraPath!), 'utf8')).toContain('requirement: req-0001');

      // new workflow gate: cards imported but no branch yet → cannot start
      const showNoBranch = runCliJson(ws, ['requirement', 'show', 'req-0001']);
      expect(showNoBranch.json.data.linkedCards.map((c: any) => c.id)).toEqual(['R1', 'R2', 'R3']);
      expect(showNoBranch.json.data.allowed.start).toBe(false);
      expect(showNoBranch.json.data.allowedReasons.start).toContain('分支');

      // init git repo in project, create branch and associate it with the requirement
      await execa('git', ['init', '-b', 'main'], { cwd: alpha });
      await execa('git', ['config', 'user.name', 'tester'], { cwd: alpha });
      await execa('git', ['config', 'user.email', 'tester@example.com'], { cwd: alpha });
      await execa('git', ['add', '-A'], { cwd: alpha });
      await execa('git', ['commit', '-m', 'init'], { cwd: alpha });
      await execa('git', ['branch', 'feat/req-0001'], { cwd: alpha });
      const reqMdPath = path.join(ws, '.gatelane', 'requirements', 'req-0001', 'requirement.md');
      const reqMd = fs.readFileSync(reqMdPath, 'utf8');
      fs.writeFileSync(
        reqMdPath,
        reqMd.replace(/^---\n([\s\S]*?)\n---\n/, (_m, inner) => `---\n${inner}\nbranch: feat/req-0001\n---\n`),
        'utf8',
      );

      const show = runCliJson(ws, ['requirement', 'show', 'req-0001']);
      expect(show.json.data.linkedCards.map((c: any) => c.id)).toEqual(['R1', 'R2', 'R3']);
      expect(show.json.data.branch).toBe('feat/req-0001');
      expect(show.json.data.allowed.start).toBe(true);

      const start = runCliJson(ws, ['requirement', 'start', 'req-0001']);
      expect(start.res.status).toBe(0);
      expect(start.json.data.ok).toBe(true);
      expect(start.json.data.promoted.sort()).toEqual(['R1', 'R2', 'R3']);
      expect(start.json.data.detail).toMatchObject({ status: 'developing', statusLabel: '开发中' });
      expect(fs.readFileSync(path.join(cardsDir, 'R1-export-filter-core.md'), 'utf8')).toMatch(/status: ready/);

      // once developing, saving is rejected (validation exit 1)
      expect(runCli(ws, ['requirement', 'save', 'req-0001', '--title', '不应成功']).status).toBe(1);

      const list2 = runCliJson(ws, ['requirement', 'list']);
      expect(list2.json.data.counts.developing).toBe(1);
      expect(list2.json.data.requirements[0].progress).toMatchObject({ total: 3, done: 0 });
    } finally {
      cleanupDir(ws);
    }
  }, 120000);
});
