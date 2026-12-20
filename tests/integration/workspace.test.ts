import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execa } from 'execa';
import { makeTempDir, cleanupDir, copyFixture } from '../helpers/repo';
import { createBoardServer, type BoardServerHandle } from '../../src/board/server/server';

const HEADERS = { 'Content-Type': 'application/json', 'X-Gatelane-Board': '1' };

async function api(base: string, method: string, p: string, body?: unknown) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: method === 'GET' ? undefined : HEADERS,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

const BETA_CARD_DONE = ['---', 'id: B1', 'title: Beta done card', 'type: docs', 'status: done', 'risk: low', 'size: S', 'depends_on: []', 'acceptance:', '  - id: AC1', '    text: "文档更新"', '    verify: "manual"', 'verify_commands: []', 'out_of_scope:', '  - 不改代码', '---', '', '## 目标与背景', 'beta', ''].join('\n');
const BETA_CARD_WIP = ['---', 'id: B2', 'title: Beta wip card', 'type: feature', 'status: in_progress', 'risk: low', 'size: S', 'depends_on: []', 'write_scope:', '  - src/b/**', 'acceptance:', '  - id: AC1', '    text: "返回 200"', '    verify: "manual"', 'verify_commands:', '  - npm test', 'out_of_scope:', '  - x', '---', '', '## 目标与背景', 'beta', ''].join('\n');

function buildSplitMarkdown(reqId: string): string {
  const card = (id: string, title: string, type: string, deps: string[], scope: string[]) =>
    [
      '---',
      `id: ${id}`,
      `title: ${title}`,
      `type: ${type}`,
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
  return [
    card('R1', 'Export filter core', 'feature', [], ['src/features/order-export/filter.mjs', 'src/features/order-export/exportCsv.mjs']),
    card('R2', 'Filter route and e2e', 'integration', ['R1'], ['src/server/routes/order-export.mjs', 'e2e/filter.test.mjs']),
  ].join('\n');
}

async function setupWorkspace(): Promise<{ ws: string; staticDir: string }> {
  const ws = await makeTempDir('gl-ws-');
  fs.mkdirSync(path.join(ws, '.gatelane'), { recursive: true });
  fs.writeFileSync(
    path.join(ws, '.gatelane', 'workspace.yaml'),
    ['version: 1', 'name: 测试工作台', 'projects_root: ["projects"]', 'include_self: false', 'ai:', '  command: ""', '  timeout_seconds: 60', ''].join('\n'),
    'utf8',
  );
  // project alpha = fixture copy
  const alpha = path.join(ws, 'projects', 'alpha');
  fs.mkdirSync(alpha, { recursive: true });
  copyFixture(alpha);
  // project beta = minimal project with 2 cards
  const beta = path.join(ws, 'projects', 'beta');
  fs.mkdirSync(path.join(beta, '.gatelane', 'cards'), { recursive: true });
  fs.writeFileSync(path.join(beta, '.gatelane', 'config.yaml'), ['version: 1', 'project:', '  name: beta-service', '  language: zh-CN', ''].join('\n'), 'utf8');
  fs.writeFileSync(path.join(beta, '.gatelane', 'cards', 'B1-beta-done.md'), BETA_CARD_DONE, 'utf8');
  fs.writeFileSync(path.join(beta, '.gatelane', 'cards', 'B2-beta-wip.md'), BETA_CARD_WIP, 'utf8');
  // static stub
  const staticDir = path.join(ws, 'static-stub');
  fs.mkdirSync(staticDir, { recursive: true });
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>', 'utf8');
  return { ws, staticDir };
}

async function initGitRepo(dir: string): Promise<void> {
  await execa('git', ['init', '-b', 'main'], { cwd: dir });
  await execa('git', ['config', 'user.name', 'tester'], { cwd: dir });
  await execa('git', ['config', 'user.email', 'tester@example.com'], { cwd: dir });
  await execa('git', ['add', '-A'], { cwd: dir });
  await execa('git', ['commit', '-m', 'init'], { cwd: dir });
}

async function waitFor<T>(fn: () => Promise<T>, pred: (v: T) => boolean, timeoutMs = 5000): Promise<T> {
  const start = Date.now();
  let last: T;
  for (;;) {
    last = await fn();
    if (pred(last)) return last;
    if (Date.now() - start > timeoutMs) throw new Error(`waitFor timeout; last=${JSON.stringify(last).slice(0, 300)}`);
    await new Promise((r) => setTimeout(r, 60));
  }
}

describe('integration: workspace overview & requirement lifecycle', () => {
  it('overview aggregates projects; requirement goes draft → AI 优化 → 已确认 → 任务拆分 → 导入卡片 → 编辑卡 → 开始执行 → 开发完毕', async () => {
    const { ws, staticDir } = await setupWorkspace();
    let server: BoardServerHandle | null = null;
    try {
      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true, debounceMs: 25, ttlCheckMs: 100 });
      const base = `http://127.0.0.1:${server.port}`;

      // ---- tab 1: workspace overview
      const ov = await api(base, 'GET', '/api/workspace');
      expect(ov.status).toBe(200);
      expect(ov.json.name).toBe('测试工作台');
      expect(ov.json.projects.map((p: any) => p.id).sort()).toEqual(['alpha', 'beta']);
      const alpha = ov.json.projects.find((p: any) => p.id === 'alpha');
      const beta = ov.json.projects.find((p: any) => p.id === 'beta');
      expect(alpha).toMatchObject({ name: 'order-service', folder: 'projects/alpha', cardsFolder: 'projects/alpha/.gatelane/cards', cardsTotal: 6, finished: 0, todo: 6, blocked: 0, percent: 0, dagErrors: 0 });
      expect(beta).toMatchObject({ name: 'beta-service', cardsTotal: 2, finished: 1, inProgress: 1, todo: 0, percent: 50 });
      expect(ov.json.totals).toMatchObject({ projects: 2, cards: 8, finished: 1, inProgress: 1, todo: 6, blocked: 0, requirements: 0, requirementsActive: 0 });
      expect(ov.json.requirementsByStatus.draft).toBe(0);
      expect(ov.json.ai.configured).toBe(false);

      // project-scoped snapshot & legacy fallback
      const psnap = await api(base, 'GET', '/api/projects/alpha/snapshot');
      expect(psnap.status).toBe(200);
      expect(psnap.json.project).toBe('order-service');
      expect(psnap.json.cards).toHaveLength(6);
      expect((await api(base, 'GET', '/api/projects/nope/snapshot')).status).toBe(404);
      const legacySnap = await api(base, 'GET', '/api/snapshot');
      expect(legacySnap.status).toBe(200);
      expect(legacySnap.json.project).toBe('order-service');

      // ---- tab 2: requirements list & create
      expect((await api(base, 'GET', '/api/requirements')).json).toMatchObject({ total: 0, requirements: [] });
      const badCreate = await api(base, 'POST', '/api/requirements', { title: 'x', project: 'nope' });
      expect(badCreate.status).toBe(422);
      expect(badCreate.json.error).toContain('目标项目不存在');
      expect((await api(base, 'POST', '/api/requirements', { title: '  ', project: 'alpha' })).status).toBe(422);

      const created = await api(base, 'POST', '/api/requirements', {
        title: '订单导出增强',
        project: 'alpha',
        content: '# 订单导出增强\n\n支持按状态筛选后导出 CSV。\n- 新增筛选参数 status\n- 导出接口兼容旧调用\n',
        owner: 'tester',
      });
      expect(created.status).toBe(200);
      const d0 = created.json.detail;
      expect(d0).toMatchObject({ id: 'req-0001', title: '订单导出增强', project: 'alpha', projectName: 'order-service', projectFolder: 'projects/alpha', status: 'draft', statusLabel: '草稿', owner: 'tester', folderPath: '.gatelane/requirements/req-0001' });
      expect(d0.allowed).toMatchObject({ save: true, 'ai-optimize': true, confirm: false, split: false, 'import-cards': false, start: false });
      expect(d0.steps.find((s: any) => s.active)?.key).toBe('draft');
      expect(fs.existsSync(path.join(ws, '.gatelane', 'requirements', 'req-0001', 'requirement.md'))).toBe(true);
      expect(fs.readFileSync(path.join(ws, '.gatelane', 'requirements', 'req-0001', 'original.md'), 'utf8')).toContain('新增筛选参数 status');

      const list1 = await api(base, 'GET', '/api/requirements');
      expect(list1.json.total).toBe(1);
      expect(list1.json.counts.draft).toBe(1);
      expect(list1.json.requirements[0]).toMatchObject({ id: 'req-0001', statusLabel: '草稿', projectFolder: 'projects/alpha' });

      // save draft
      const saved = await api(base, 'PUT', '/api/requirements/req-0001', {
        title: '订单导出增强（状态筛选）',
        content: '# 订单导出增强（状态筛选）\n\n支持按状态筛选后导出 CSV。\n- 新增筛选参数 status\n- 导出接口兼容旧调用\n',
      });
      expect(saved.status).toBe(200);
      expect(saved.json.detail.title).toBe('订单导出增强（状态筛选）');

      // cannot confirm before AI 优化
      const earlyConfirm = await api(base, 'POST', '/api/requirements/req-0001/confirm', { by: 'tester' });
      expect(earlyConfirm.status).toBe(422);
      expect(earlyConfirm.json.error).toContain('AI 优化');

      // ---- AI optimize (builtin), poll until done
      const opt = await api(base, 'POST', '/api/requirements/req-0001/ai-optimize', {});
      expect(opt.status).toBe(200);
      expect(opt.json.detail.status).toBe('ai_review');
      const done = await waitFor(
        () => api(base, 'GET', '/api/requirements/req-0001'),
        (r) => r.json?.aiState === 'done',
      );
      const dAi = done.json;
      expect(dAi).toMatchObject({ status: 'ai_review', statusLabel: 'AI 优化', aiState: 'done', aiOptimizer: 'builtin' });
      expect(dAi.aiOptimizedAt).toBeTruthy();
      expect(dAi.content).toContain('AI 优化补充');
      expect(dAi.content).toContain('## 验收标准');
      expect(dAi.content).toContain('## 待确认问题');
      expect(dAi.content).toContain('新增筛选参数 status');
      expect(dAi.allowed).toMatchObject({ save: true, confirm: true, split: false });
      expect(dAi.nextHint).toContain('人工审阅');
      expect(fs.existsSync(path.join(ws, '.gatelane', 'runtime', 'ai', 'req-0001.json'))).toBe(true);
      // editing while in ai_review done is allowed
      expect((await api(base, 'PUT', '/api/requirements/req-0001', { content: dAi.content })).status).toBe(200);

      // ---- confirm with human edits
      const humanEdited = dAi.content + '\n<!-- 人工确认修改 -->\n';
      const confirmed = await api(base, 'POST', '/api/requirements/req-0001/confirm', { by: 'tester', content: humanEdited });
      expect(confirmed.status).toBe(200);
      const dC = confirmed.json.detail;
      expect(dC).toMatchObject({ status: 'confirmed', statusLabel: '已确认', baseStatus: 'confirmed' });
      expect(dC.confirmedAt).toBeTruthy();
      expect(dC.content).toContain('人工确认修改');
      expect(dC.allowed).toMatchObject({ save: false, split: true, 'import-cards': false, start: false });
      expect(fs.readFileSync(path.join(ws, '.gatelane', 'requirements', 'req-0001', 'requirement.md'), 'utf8')).toContain('人工确认修改');

      // ---- submit split → split packet
      const split = await api(base, 'POST', '/api/requirements/req-0001/split', {});
      expect(split.status).toBe(200);
      const dS = split.json.detail;
      expect(dS).toMatchObject({ status: 'splitting', statusLabel: '任务拆分' });
      expect(dS.splitPacket).toContain('req-0001');
      expect(dS.splitPacket).toContain('拆卡约束');
      expect(dS.splitPacket).toContain('projects/alpha/.gatelane/cards');
      expect(dS.linkedCards).toEqual([]);
      expect(dS.allowed).toMatchObject({ 'import-cards': true, start: false });
      expect(dS.allowedReasons.start).toContain('还没有导入任务卡');
      expect(fs.existsSync(path.join(ws, '.gatelane', 'requirements', 'req-0001', 'split-packet.md'))).toBe(true);

      // ---- import invalid cards → 422, nothing written
      const badImport = await api(base, 'POST', '/api/requirements/req-0001/import-cards', {
        markdown: buildSplitMarkdown('req-0001').replace('返回 200 且响应包含 status 字段', '体验流畅'),
      });
      expect(badImport.status).toBe(422);
      expect(badImport.json.ok).toBe(false);
      expect(badImport.json.issues.some((i: any) => i.rule === 'C003')).toBe(true);
      expect(fs.existsSync(path.join(ws, 'projects', 'alpha', '.gatelane', 'cards', 'R1-export-filter-core.md'))).toBe(false);

      // ---- import valid cards
      const imp = await api(base, 'POST', '/api/requirements/req-0001/import-cards', { markdown: buildSplitMarkdown('req-0001') });
      expect(imp.status).toBe(200);
      expect(imp.json).toMatchObject({ ok: true, count: 2 });
      const dI = imp.json.detail;
      expect(dI.linkedCards.map((c: any) => c.id)).toEqual(['R1', 'R2']);
      expect(dI.linkedCards[0]).toMatchObject({ type: 'feature', status: 'backlog', locked: false, requirement: 'req-0001', folderPath: 'projects/alpha/.gatelane/cards' });
      expect(dI.linkedCards[0].raw).toContain('requirement: req-0001');
      expect(dI.linkedCards[1].dependsOn).toEqual(['R1']);
      expect(dI.linkedCards.every((c: any) => c.ok)).toBe(true);
      expect(dI.progress).toMatchObject({ total: 2, done: 0 });
      // new workflow gate: every requirement needs a branch before it can start
      expect(dI.allowed.start).toBe(false);
      expect(dI.allowedReasons.start).toContain('分支');
      const cardsDir = path.join(ws, 'projects', 'alpha', '.gatelane', 'cards');
      expect(fs.existsSync(path.join(cardsDir, 'R1-export-filter-core.md'))).toBe(true);
      // project snapshot now includes the new cards with requirement field
      const snapAfter = await api(base, 'GET', '/api/projects/alpha/snapshot');
      expect(snapAfter.json.cards).toHaveLength(8);
      expect(snapAfter.json.cards.find((c: any) => c.id === 'R1').requirement).toBe('req-0001');

      // ---- human card review / edit via PUT /api/projects/:id/cards/:cardId
      const r1Raw = fs.readFileSync(path.join(cardsDir, 'R1-export-filter-core.md'), 'utf8');
      const editedRaw = r1Raw.replace('title: Export filter core', 'title: Export filter core (human reviewed)');
      const editOk = await api(base, 'PUT', '/api/projects/alpha/cards/R1', { markdown: editedRaw });
      expect(editOk.status).toBe(200);
      expect(editOk.json.card.title).toBe('Export filter core (human reviewed)');
      expect(fs.readFileSync(path.join(cardsDir, 'R1-export-filter-core.md'), 'utf8')).toContain('(human reviewed)');
      const editBad = await api(base, 'PUT', '/api/projects/alpha/cards/R1', { markdown: r1Raw.replace('返回 200 且响应包含 status 字段', '体验流畅') });
      expect(editBad.status).toBe(422);
      expect(editBad.json.issues.some((i: any) => i.rule === 'C003')).toBe(true);
      expect(fs.readFileSync(path.join(cardsDir, 'R1-export-filter-core.md'), 'utf8')).toContain('(human reviewed)');
      // locked card (in_progress) cannot be edited
      const r2Path = path.join(cardsDir, 'R2-filter-route-and-e2e.md');
      const r2Raw = fs.readFileSync(r2Path, 'utf8');
      fs.writeFileSync(r2Path, r2Raw.replace('status: backlog', 'status: in_progress'), 'utf8');
      const locked = await api(base, 'PUT', '/api/projects/alpha/cards/R2', { markdown: r2Raw });
      expect(locked.status).toBe(403);
      expect(locked.json.error).toContain('已锁定');
      fs.writeFileSync(r2Path, r2Raw, 'utf8');
      // id change rejected
      const idChange = await api(base, 'PUT', '/api/projects/alpha/cards/R1', { markdown: editedRaw.replace('id: R1', 'id: R9') });
      expect(idChange.status).toBe(422);
      expect(idChange.json.error).toContain('不允许修改');

      // ---- project-scoped DAG validate / save
      const snapForHash = (await api(base, 'GET', '/api/projects/alpha/snapshot')).json;
      const hashR2 = snapForHash.cards.find((c: any) => c.id === 'R2').cardHash;
      const cycle = await api(base, 'POST', '/api/projects/alpha/dag/validate', { deps: { R2: ['R2'] } });
      expect(cycle.status).toBe(200);
      expect(cycle.json.ok).toBe(false);
      const saveEdge = await api(base, 'PUT', '/api/projects/alpha/dag', { baseHashes: { R2: hashR2 }, deps: { R2: ['R1', 'T5'] } });
      expect(saveEdge.status).toBe(200);
      expect(saveEdge.json.ok).toBe(true);
      expect(saveEdge.json.added).toEqual([['T5', 'R2']]);
      expect(fs.readFileSync(r2Path, 'utf8')).toMatch(/depends_on:[\s\S]*?- T5/);
      // layout isolated per project
      expect((await api(base, 'PUT', '/api/projects/alpha/dag/layout', { positions: { R1: { x: 10, y: 20 } } })).status).toBe(200);
      expect(fs.existsSync(path.join(ws, 'projects', 'alpha', '.gatelane', 'generated', 'board', 'layout.yaml'))).toBe(true);

      // ---- start requires a git branch; init repository and create requirement branch first
      await initGitRepo(path.join(ws, 'projects', 'alpha'));
      const blockedStart = await api(base, 'POST', '/api/requirements/req-0001/start', {});
      expect(blockedStart.status).toBe(422);
      expect(blockedStart.json.issues.some((i: any) => i.rule === 'BRANCH')).toBe(true);
      const branchBeforeStart = await api(base, 'POST', '/api/requirements/req-0001/branch/create', { name: 'feat/req-0001-alpha' });
      expect(branchBeforeStart.status).toBe(200);
      expect(branchBeforeStart.json.detail.allowed.start).toBe(true);

      // ---- start execution
      const start = await api(base, 'POST', '/api/requirements/req-0001/start', {});
      expect(start.status).toBe(200);
      expect(start.json.ok).toBe(true);
      expect(start.json.promoted.sort()).toEqual(['R1', 'R2']);
      expect(start.json.next.some((n: any) => n.id === 'R1')).toBe(true);
      const dDev = start.json.detail;
      expect(dDev).toMatchObject({ status: 'developing', statusLabel: '开发中' });
      expect(dDev.linkedCards.every((c: any) => c.status === 'ready')).toBe(true);
      expect(dDev.startedAt).toBeTruthy();
      expect(fs.readFileSync(path.join(cardsDir, 'R1-export-filter-core.md'), 'utf8')).toContain('status: ready');
      expect(fs.readFileSync(path.join(cardsDir, 'R2-filter-route-and-e2e.md'), 'utf8')).toContain('status: ready');
      // developing cannot start again
      const startAgain = await api(base, 'POST', '/api/requirements/req-0001/start', {});
      expect(startAgain.status).toBe(422);

      // ---- cards marked done but without human verification → requirement stays 开发中, complete blocked
      for (const f of ['R1-export-filter-core.md', 'R2-filter-route-and-e2e.md']) {
        const p = path.join(cardsDir, f);
        fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('status: ready', 'status: done'), 'utf8');
      }
      const dDone = (await api(base, 'GET', '/api/requirements/req-0001')).json;
      expect(dDone).toMatchObject({ status: 'developing', baseStatus: 'developing' });
      expect(dDone.progress).toMatchObject({ total: 2, done: 2, percent: 100, allDone: true });
      expect(dDone.allowed.complete).toBe(false);
      expect(dDone.completeBlockers.join(' ')).toContain('人工验证');
      // explicit complete attempt without human verification → 422 with blockers
      const tooEarly = await api(base, 'POST', '/api/requirements/req-0001/complete', {});
      expect(tooEarly.status).toBe(422);
      expect(tooEarly.json.issues.map((i: any) => i.message).join(' ')).toContain('人工验证');

      // each card must be human-verified (板端 API 写入 manual.yaml verification 记录)
      for (const cardId of ['R1', 'R2']) {
        const hv = await api(base, 'POST', `/api/projects/alpha/cards/${cardId}/human-verify`, { by: 'reviewer', note: '人工验证通过' });
        expect(hv.status).toBe(200);
        expect(hv.json.verification).toMatchObject({ verified_by: 'reviewer', note: '人工验证通过' });
      }
      const manual1 = fs.readFileSync(path.join(ws, 'projects', 'alpha', '.gatelane', 'evidence', 'R1', 'manual.yaml'), 'utf8');
      expect(manual1).toContain('verified_by: reviewer');

      // all cards done + human verified → still requires explicit human confirmation
      const dReady = (await api(base, 'GET', '/api/requirements/req-0001')).json;
      expect(dReady.status).toBe('developing');
      expect(dReady.allowed.complete).toBe(true);
      expect(dReady.linkedCards.every((c: any) => c.humanVerified === true)).toBe(true);
      expect(dReady.nextHint).toContain('确认开发完毕');
      const complete = await api(base, 'POST', '/api/requirements/req-0001/complete', {});
      expect(complete.status).toBe(200);
      const finalDetail = complete.json.detail;
      expect(finalDetail).toMatchObject({ status: 'completed', statusLabel: '开发完毕', baseStatus: 'completed' });
      expect(finalDetail.completedAt).toBeTruthy();
      expect(finalDetail.progress).toMatchObject({ total: 2, done: 2, percent: 100, allDone: true });
      expect(finalDetail.steps.every((s: any) => s.active ? s.key === 'completed' : s.done)).toBe(true);

      const ov2 = (await api(base, 'GET', '/api/workspace')).json;
      expect(ov2.requirementsByStatus.completed).toBe(1);
      expect(ov2.totals).toMatchObject({ requirements: 1, requirementsActive: 0, finished: 3 });
      expect(ov2.projects.find((p: any) => p.id === 'alpha')).toMatchObject({ cardsTotal: 8, finished: 2, requirementsTotal: 1, requirementsActive: 0 });

      // second requirement gets req-0002 and is isolated to another project
      const second = await api(base, 'POST', '/api/requirements', { title: 'Beta 需求', project: 'beta', content: '# Beta 需求\n\n- 调整 B1 文档' });
      expect(second.status).toBe(200);
      expect(second.json.detail.id).toBe('req-0002');
      expect(second.json.detail.projectFolder).toBe('projects/beta');
      expect((await api(base, 'GET', '/api/requirements')).json.total).toBe(2);
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 60000);

  it('uses an external AI optimizer command when workspace.ai.command is configured', async () => {
    const { ws, staticDir } = await setupWorkspace();
    let server: BoardServerHandle | null = null;
    try {
      // fake optimizer: node fake-ai.mjs "<input>" "<output>"
      const fake = [
        "import fs from 'node:fs';",
        'const [, , inputPath, outputPath] = process.argv;',
        "const input = fs.readFileSync(inputPath, 'utf8');",
        "fs.writeFileSync(outputPath, '# EXTERNAL AI 优化结果\\n\\n> 来自外部命令\\n\\n## 背景与问题\\n' + input.slice(0, 80).replace(/\\n/g, ' ') + '\\n', 'utf8');",
      ].join('\n');
      fs.writeFileSync(path.join(ws, 'fake-ai.mjs'), fake, 'utf8');
      fs.writeFileSync(
        path.join(ws, '.gatelane', 'workspace.yaml'),
        ['version: 1', 'name: 测试工作台', 'projects_root: ["projects"]', 'include_self: false', 'ai:', '  command: "node fake-ai.mjs {input} {output}"', '  timeout_seconds: 30', ''].join('\n'),
        'utf8',
      );
      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true });
      const base = `http://127.0.0.1:${server.port}`;
      const ov = await api(base, 'GET', '/api/workspace');
      expect(ov.json.ai.configured).toBe(true);
      const created = await api(base, 'POST', '/api/requirements', { title: '外部 AI 需求', project: 'beta', content: '# 外部 AI 需求\n\n- 调整 B1 文档' });
      expect(created.status).toBe(200);
      await api(base, 'POST', '/api/requirements/req-0001/ai-optimize', {});
      const done = await waitFor(
        () => api(base, 'GET', '/api/requirements/req-0001'),
        (r) => r.json?.aiState === 'done' || r.json?.aiState === 'failed',
      );
      expect(done.json).toMatchObject({ aiState: 'done', aiOptimizer: 'command', status: 'ai_review' });
      expect(done.json.content).toContain('EXTERNAL AI 优化结果');
      expect(done.json.content).toContain('来自外部命令');
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 60000);

  it('reports failure when the external optimizer command fails', async () => {
    const { ws, staticDir } = await setupWorkspace();
    let server: BoardServerHandle | null = null;
    try {
      fs.writeFileSync(path.join(ws, 'fail-ai.mjs'), 'process.exit(2);\n', 'utf8');
      fs.writeFileSync(
        path.join(ws, '.gatelane', 'workspace.yaml'),
        ['version: 1', 'name: 测试工作台', 'projects_root: ["projects"]', 'include_self: false', 'ai:', '  command: "node fail-ai.mjs {input} {output}"', '  timeout_seconds: 30', ''].join('\n'),
        'utf8',
      );
      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true });
      const base = `http://127.0.0.1:${server.port}`;
      const created = await api(base, 'POST', '/api/requirements', { title: '失败需求', project: 'beta', content: '# 失败需求\n\n- x' });
      expect(created.status).toBe(200);
      await api(base, 'POST', '/api/requirements/req-0001/ai-optimize', {});
      const failed = await waitFor(
        () => api(base, 'GET', '/api/requirements/req-0001'),
        (r) => r.json?.aiState === 'failed',
      );
      expect(failed.json.aiError).toBeTruthy();
      expect(failed.json.allowed.confirm).toBe(false);
      expect(failed.json.allowed['ai-optimize']).toBe(true);
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 60000);

  it('split-result selection: PUT split-result lists candidates, candidate edits persist, import selected ids only', async () => {
    const { ws, staticDir } = await setupWorkspace();
    let server: BoardServerHandle | null = null;
    try {
      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true });
      const base = `http://127.0.0.1:${server.port}`;
      const created = await api(base, 'POST', '/api/requirements', { title: '拆卡结果选择', project: 'alpha', content: '# 拆卡结果选择\n\n- 支持按状态筛选导出' });
      expect(created.status).toBe(200);
      const id: string = created.json.detail.id;

      // draft 阶段不能提交拆卡结果
      const tooEarly = await api(base, 'PUT', `/api/requirements/${id}/split-result`, { markdown: 'x' });
      expect(tooEarly.status).toBe(422);

      await api(base, 'POST', `/api/requirements/${id}/ai-optimize`, {});
      await waitFor(() => api(base, 'GET', `/api/requirements/${id}`), (r) => r.json?.aiState === 'done');
      await api(base, 'POST', `/api/requirements/${id}/confirm`, { by: 'tester' });
      expect((await api(base, 'POST', `/api/requirements/${id}/split`, {})).status).toBe(200);

      let d = (await api(base, 'GET', `/api/requirements/${id}`)).json;
      expect(d.splitResult).toMatchObject({ exists: false, candidates: [], okCount: 0 });
      expect(d.splitResultPath).toBe(`.gatelane/requirements/${id}/split-result.md`);
      expect(d.nextHint).toContain('等待 Agent 拆卡结果');
      expect(d.allowed['submit-split']).toBe(true);

      // 没有卡片块的结果被拒绝
      expect((await api(base, 'PUT', `/api/requirements/${id}/split-result`, { markdown: '没有卡片' })).status).toBe(422);

      const mkBlock = (cardId: string, title: string, acText: string, scope: string[]) =>
        [
          '---',
          `id: ${cardId}`,
          `title: ${title}`,
          'type: feature',
          'status: backlog',
          'risk: low',
          'size: S',
          'depends_on: []',
          'write_scope:',
          ...scope.map((s) => `  - ${s}`),
          'acceptance:',
          '  - id: AC1',
          `    text: "${acText}"`,
          '    verify: "cmd:0"',
          'verify_commands:',
          '  - npm test',
          'estimated_files: 1',
          'out_of_scope:',
          '  - 不改前端',
          `requirement: ${id}`,
          '---',
          '',
          '## 目标与背景',
          '正文',
          '',
        ].join('\n');
      const blockC1 = mkBlock('C1', 'Clean candidate card', '返回 200 且响应包含 status 字段', ['src/clean/**']);
      const blockC2 = mkBlock('C2', 'Needs fixing candidate', '体验流畅', ['src/bad/**']);

      const put = await api(base, 'PUT', `/api/requirements/${id}/split-result`, { markdown: [blockC1, blockC2].join('\n') });
      expect(put.status).toBe(200);
      expect(put.json.ok).toBe(true);
      d = put.json.detail;
      expect(d.splitResult.exists).toBe(true);
      expect(d.splitResult.candidates).toHaveLength(2);
      expect(d.splitResult.candidates[0]).toMatchObject({ id: 'C1', ok: true, acceptanceCount: 1, isUpdate: false });
      expect(d.splitResult.candidates[1].ok).toBe(false);
      expect(d.splitResult.candidates[1].issues.some((i: any) => i.rule === 'C003')).toBe(true);
      expect(d.splitResult.okCount).toBe(1);
      expect(d.nextHint).toContain('候选任务卡');
      expect(fs.existsSync(path.join(ws, '.gatelane', 'requirements', id, 'split-result.md'))).toBe(true);

      // 选中含问题卡 → 422，不落盘
      const badImport = await api(base, 'POST', `/api/requirements/${id}/import-cards`, { selected: ['C1', 'C2'] });
      expect(badImport.status).toBe(422);
      expect(fs.existsSync(path.join(ws, 'projects', 'alpha', '.gatelane', 'cards', 'C1-clean-candidate-card.md'))).toBe(false);

      // 只导入选中的 C1
      const okImport = await api(base, 'POST', `/api/requirements/${id}/import-cards`, { selected: ['C1'] });
      expect(okImport.status).toBe(200);
      expect(okImport.json).toMatchObject({ ok: true, count: 1 });
      expect(okImport.json.detail.linkedCards.map((c: any) => c.id)).toEqual(['C1']);
      expect(okImport.json.detail.splitResult.candidates.find((c: any) => c.id === 'C1').isUpdate).toBe(true);
      const c1Path = path.join(ws, 'projects', 'alpha', '.gatelane', 'cards', 'C1-clean-candidate-card.md');
      expect(fs.readFileSync(c1Path, 'utf8')).toContain('requirement: ' + id);

      // 选不存在 ID → 422
      const unknown = await api(base, 'POST', `/api/requirements/${id}/import-cards`, { selected: ['ZZZ'] });
      expect(unknown.status).toBe(422);

      // 模拟“编辑候选卡”：修正 C2 后保存 split-result，C2 变为通过；再按选中 ID 导入 C2
      const fixedC2 = blockC2.replace('体验流畅', '返回 200 且响应包含 status 字段');
      const put2 = await api(base, 'PUT', `/api/requirements/${id}/split-result`, { markdown: [blockC1, fixedC2].join('\n') });
      expect(put2.status).toBe(200);
      expect(put2.json.detail.splitResult.okCount).toBe(2);
      expect(put2.json.detail.splitResult.candidates[1]).toMatchObject({ id: 'C2', ok: true });
      const imp2 = await api(base, 'POST', `/api/requirements/${id}/import-cards`, { selected: ['C2'] });
      expect(imp2.status).toBe(200);
      expect(imp2.json.count).toBe(1);
      expect(imp2.json.detail.linkedCards.map((c: any) => c.id)).toEqual(['C1', 'C2']);

      // 旧的手动 markdown 直传仍兼容
      const blockC3 = mkBlock('C3', 'Manual markdown card', '返回 200 且响应包含 status 字段', ['src/manual/**']);
      const imp3 = await api(base, 'POST', `/api/requirements/${id}/import-cards`, { markdown: blockC3 });
      expect(imp3.status).toBe(200);
      expect(imp3.json.count).toBe(1);
      expect(imp3.json.detail.linkedCards.map((c: any) => c.id)).toEqual(['C1', 'C2', 'C3']);
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 60000);

  it('named DAG entities: list/create/validate cycle/edit deps/manage cards/layout/delete', async () => {
    const { ws, staticDir } = await setupWorkspace();
    let server: BoardServerHandle | null = null;
    try {
      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true, debounceMs: 25, ttlCheckMs: 100 });
      const base = `http://127.0.0.1:${server.port}`;

      // empty list
      let list = await api(base, 'GET', '/api/projects/beta/dags');
      expect(list.status).toBe(200);
      expect(list.json).toMatchObject({ projectId: 'beta', total: 0, cardsTotal: 2 });
      expect(list.json.cards.map((c: any) => c.id).sort()).toEqual(['B1', 'B2']);

      // validation errors on create
      expect((await api(base, 'POST', '/api/projects/beta/dags', { name: '', cards: ['B1'] })).status).toBe(422);
      expect((await api(base, 'POST', '/api/projects/beta/dags', { name: '空成员', cards: [] })).status).toBe(422);
      const unknownCard = await api(base, 'POST', '/api/projects/beta/dags', { name: 'x', cards: ['B1', 'ZZZ'] });
      expect(unknownCard.status).toBe(422);
      expect(unknownCard.json.error).toContain('任务卡不存在');

      // create named DAG for beta
      const created = await api(base, 'POST', '/api/projects/beta/dags', { name: 'Beta 主线', description: '编排 B1/B2', cards: ['B1', 'B2'] });
      expect(created.status).toBe(200);
      expect(created.json.ok).toBe(true);
      const detail = created.json.detail;
      expect(detail.dag).toMatchObject({ id: 'dag-0001', name: 'Beta 主线', description: '编排 B1/B2', cards: ['B1', 'B2'] });
      expect(detail.dag.deps).toEqual({});
      expect(detail.summary).toMatchObject({ cardsCount: 2, depsCount: 0 });
      expect(detail.validation.ok).toBe(true);
      expect(detail.cards.map((c: any) => c.id).sort()).toEqual(['B1', 'B2']);
      expect(fs.existsSync(path.join(ws, 'projects', 'beta', '.gatelane', 'dags', 'dag-0001.yaml'))).toBe(true);

      // create second DAG -> dag-0002
      const created2 = await api(base, 'POST', '/api/projects/beta/dags', { name: '仅 B1', cards: ['B1'] });
      expect(created2.status).toBe(200);
      expect(created2.json.detail.dag.id).toBe('dag-0002');
      list = await api(base, 'GET', '/api/projects/beta/dags');
      expect(list.json.total).toBe(2);
      expect(list.json.dags.map((d: any) => d.id).sort()).toEqual(['dag-0001', 'dag-0002']);

      // update deps: B1 depends on B2 -> valid
      const upd1 = await api(base, 'PUT', '/api/projects/beta/dags/dag-0001', { deps: { B1: ['B2'] } });
      expect(upd1.status).toBe(200);
      expect(upd1.json.detail.dag.deps).toEqual({ B1: ['B2'] });
      expect(upd1.json.detail.summary).toMatchObject({ depsCount: 1, waveCount: 2 });
      expect(upd1.json.detail.validation.ok).toBe(true);

      // adding reverse edge creates a cycle -> 422 with D001, stored DAG unchanged
      const cyc = await api(base, 'PUT', '/api/projects/beta/dags/dag-0001', { deps: { B2: ['B1'] } });
      expect(cyc.status).toBe(422);
      expect(cyc.json.issues.some((i: any) => i.rule === 'D001')).toBe(true);
      let cur = await api(base, 'GET', '/api/projects/beta/dags/dag-0001');
      expect(cur.json.dag.deps).toEqual({ B1: ['B2'] });

      // swapping direction in one request clears B1 edge and adds B2 edge -> valid
      const swap = await api(base, 'PUT', '/api/projects/beta/dags/dag-0001', { deps: { B1: [], B2: ['B1'] } });
      expect(swap.status).toBe(200);
      expect(swap.json.detail.dag.deps).toEqual({ B2: ['B1'] });

      // deps referencing non-member / unknown key rejected
      const badDep = await api(base, 'PUT', '/api/projects/beta/dags/dag-0001', { deps: { B2: ['NOPE'] } });
      expect(badDep.status).toBe(422);
      expect(badDep.json.issues.some((i: any) => i.rule === 'C006')).toBe(true);
      expect((await api(base, 'PUT', '/api/projects/beta/dags/dag-0001', { deps: { NOPE: ['B1'] } })).status).toBe(422);

      // draft validation endpoint
      const vBad = await api(base, 'POST', '/api/projects/beta/dags/dag-0001/validate', { deps: { B1: ['B2'] } });
      expect(vBad.status).toBe(200);
      expect(vBad.json.ok).toBe(false);
      expect(vBad.json.issues.some((i: any) => i.rule === 'D001')).toBe(true);
      const vOk = await api(base, 'POST', '/api/projects/beta/dags/dag-0001/validate', { deps: { B2: ['B1'] } });
      expect(vOk.status).toBe(200);
      expect(vOk.json.ok).toBe(true);
      expect(vOk.json.waves.map((w: any) => w.cards)).toEqual([['B1'], ['B2']]);

      // layout save/load per DAG
      expect((await api(base, 'PUT', '/api/projects/beta/dags/dag-0001/layout', { positions: { B1: { x: 10, y: 20 } } })).status).toBe(200);
      const layout = await api(base, 'GET', '/api/projects/beta/dags/dag-0001/layout');
      expect(layout.status).toBe(200);
      expect(layout.json.positions.B1).toMatchObject({ x: 10, y: 20 });

      // manage cards: remove B2 -> its edges pruned; add B2 back -> derived deps from card depends_on (none)
      const shrink = await api(base, 'PUT', '/api/projects/beta/dags/dag-0001', { cards: ['B1'] });
      expect(shrink.status).toBe(200);
      expect(shrink.json.detail.dag.cards).toEqual(['B1']);
      expect(shrink.json.detail.dag.deps).toEqual({});
      const grow = await api(base, 'PUT', '/api/projects/beta/dags/dag-0001', { cards: ['B1', 'B2'] });
      expect(grow.status).toBe(200);
      expect(grow.json.detail.dag.cards).toEqual(['B1', 'B2']);
      expect(grow.json.detail.dag.deps).toEqual({});

      // rename only
      const renamed = await api(base, 'PUT', '/api/projects/beta/dags/dag-0001', { name: 'Beta 主线 v2' });
      expect(renamed.status).toBe(200);
      expect(renamed.json.detail.dag.name).toBe('Beta 主线 v2');

      // delete dag-0002 and verify 404 afterwards
      expect((await api(base, 'DELETE', '/api/projects/beta/dags/dag-0002')).status).toBe(200);
      expect((await api(base, 'GET', '/api/projects/beta/dags/dag-0002')).status).toBe(404);
      expect((await api(base, 'DELETE', '/api/projects/beta/dags/dag-0002')).status).toBe(404);
      list = await api(base, 'GET', '/api/projects/beta/dags');
      expect(list.json.total).toBe(1);
      expect(list.json.dags[0].id).toBe('dag-0001');

      // unknown project -> 404
      expect((await api(base, 'GET', '/api/projects/nope/dags')).status).toBe(404);
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 60000);

  it('requirement DAG: auto default chain start→cards→end, edge failure policies, validation, drag-card management, layout', async () => {
    const { ws, staticDir } = await setupWorkspace();
    let server: BoardServerHandle | null = null;
    try {
      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true, debounceMs: 25, ttlCheckMs: 100 });
      const base = `http://127.0.0.1:${server.port}`;

      const created = await api(base, 'POST', '/api/requirements', { title: '需求 DAG 测试', project: 'beta', content: '# 需求 DAG 测试\n\n- 支持串行执行与失败策略' });
      expect(created.status).toBe(200);
      const id: string = created.json.detail.id;
      await api(base, 'POST', `/api/requirements/${id}/ai-optimize`, {});
      await waitFor(() => api(base, 'GET', `/api/requirements/${id}`), (r) => r.json?.aiState === 'done');
      await api(base, 'POST', `/api/requirements/${id}/confirm`, { by: 'tester' });
      await api(base, 'POST', `/api/requirements/${id}/split`, {});

      const mkBlock = (cardId: string, title: string, deps: string[], scope: string[]) =>
        [
          '---',
          `id: ${cardId}`,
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
          'estimated_files: 1',
          'out_of_scope:',
          '  - 不改前端',
          `requirement: ${id}`,
          '---',
          '',
          '## 目标与背景',
          '正文',
          '',
        ].join('\n');
      const D1 = mkBlock('D1', 'Step one', [], ['src/d1/**']);
      const D2 = mkBlock('D2', 'Step two', ['D1'], ['src/d2/**']);
      const D3 = mkBlock('D3', 'Step three', ['D2'], ['src/d3/**']);
      const putSplit = await api(base, 'PUT', `/api/requirements/${id}/split-result`, { markdown: [D1, D2, D3].join('\n') });
      expect(putSplit.status).toBe(200);
      expect(putSplit.json.detail.splitResult.okCount).toBe(3);
      const imported = await api(base, 'POST', `/api/requirements/${id}/import-cards`, { selected: ['D1', 'D2', 'D3'] });
      expect(imported.status).toBe(200);
      expect(imported.json.count).toBe(3);

      // first GET auto-creates the default chain START → D1 → D2 → D3 → END
      const first = await api(base, 'GET', `/api/requirements/${id}/dag`);
      expect(first.status).toBe(200);
      expect(first.json.initialized).toBe(true);
      expect(first.json.requirementId).toBe(id);
      expect(first.json.requirementTitle).toBe('需求 DAG 测试');
      expect(first.json.project).toBe('beta');
      expect(first.json.startId).toBe('__start__');
      expect(first.json.endId).toBe('__end__');
      expect(first.json.dagPath).toBe(`.gatelane/requirements/${id}/dag.yaml`);
      expect(first.json.dag.cards).toEqual(['D1', 'D2', 'D3']);
      expect(first.json.dag.edges.map((e: any) => `${e.from}>${e.to}:${e.onFailure}`)).toEqual([
        '__start__>D1:stop',
        'D1>D2:stop',
        'D2>D3:stop',
        'D3>__end__:stop',
      ]);
      expect(first.json.cards.map((c: any) => c.id)).toEqual(['D1', 'D2', 'D3']);
      expect(first.json.cards.every((c: any) => c.onCanvas)).toBe(true);
      expect(first.json.validation.ok).toBe(true);
      const dagYamlPath = path.join(ws, '.gatelane', 'requirements', id, 'dag.yaml');
      expect(fs.existsSync(dagYamlPath)).toBe(true);
      expect(fs.readFileSync(dagYamlPath, 'utf8')).toContain('on_failure: stop');

      // second GET does not re-initialize
      const second = await api(base, 'GET', `/api/requirements/${id}/dag`);
      expect(second.status).toBe(200);
      expect(second.json.initialized).toBe(false);
      expect(second.json.dag.edges.map((e: any) => e.id)).toEqual(['__start__->D1', 'D1->D2', 'D2->D3', 'D3->__end__']);

      // save branching graph with retry / continue failure policies
      const branchEdges = [
        { from: '__start__', to: 'D1', onFailure: 'stop' },
        { from: 'D1', to: 'D2', onFailure: 'retry' },
        { from: 'D1', to: 'D3', onFailure: 'continue' },
        { from: 'D2', to: '__end__', onFailure: 'stop' },
        { from: 'D3', to: '__end__', onFailure: 'stop' },
      ];
      const saved = await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: ['D1', 'D2', 'D3'], edges: branchEdges });
      expect(saved.status).toBe(200);
      expect(saved.json.ok).toBe(true);
      const savedEdges = saved.json.detail.dag.edges.map((e: any) => `${e.from}>${e.to}:${e.onFailure}`);
      expect(savedEdges).toEqual([
        '__start__>D1:stop',
        'D1>D2:retry',
        'D1>D3:continue',
        'D2>__end__:stop',
        'D3>__end__:stop',
      ]);
      expect(saved.json.detail.validation.ok).toBe(true);
      const savedWaves = saved.json.detail.validation.waves.map((w: any) => w.cards);
      expect(savedWaves).toEqual([['D1'], ['D2', 'D3']]);
      const savedYaml = fs.readFileSync(dagYamlPath, 'utf8');
      expect(savedYaml).toContain('on_failure: retry');
      expect(savedYaml).toContain('on_failure: continue');

      // cycle -> 422 with D001; stored DAG unchanged
      const cycle = await api(base, 'PUT', `/api/requirements/${id}/dag`, {
        cards: ['D1', 'D2'],
        edges: [
          { from: '__start__', to: 'D1', onFailure: 'stop' },
          { from: 'D1', to: 'D2', onFailure: 'stop' },
          { from: 'D2', to: 'D1', onFailure: 'retry' },
          { from: 'D2', to: '__end__', onFailure: 'stop' },
        ],
      });
      expect(cycle.status).toBe(422);
      expect(cycle.json.issues.some((i: any) => i.rule === 'D001')).toBe(true);
      const afterCycle = await api(base, 'GET', `/api/requirements/${id}/dag`);
      expect(afterCycle.json.dag.cards).toEqual(['D1', 'D2', 'D3']);
      expect(afterCycle.json.dag.edges.find((e: any) => e.id === 'D1->D2').onFailure).toBe('retry');

      // invalid structural inputs -> 422 / 400
      expect((await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: ['D1', 'B1'], edges: [] })).status).toBe(422);
      const intoStart = await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: ['D1'], edges: [{ from: 'D1', to: '__start__' }] });
      expect(intoStart.status).toBe(422);
      expect(intoStart.json.issues.some((i: any) => i.rule === 'C006')).toBe(true);
      expect((await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: ['D1'], edges: [{ from: '__end__', to: 'D1' }] })).status).toBe(422);
      expect((await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: ['D1', 'D2'], edges: [{ from: 'D1', to: 'D2', onFailure: 'explode' }] })).status).toBe(422);
      expect((await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: 'nope', edges: [] })).status).toBe(422);

      // draft validation endpoint (does not persist)
      const vBad = await api(base, 'POST', `/api/requirements/${id}/dag/validate`, {
        cards: ['D1', 'D2'],
        edges: [
          { from: 'D1', to: 'D2', onFailure: 'stop' },
          { from: 'D2', to: 'D1', onFailure: 'stop' },
        ],
      });
      expect(vBad.status).toBe(200);
      expect(vBad.json.ok).toBe(false);
      expect(vBad.json.issues.some((i: any) => i.rule === 'D001')).toBe(true);
      const vOk = await api(base, 'POST', `/api/requirements/${id}/dag/validate`, {
        cards: ['D1', 'D2', 'D3'],
        edges: branchEdges,
      });
      expect(vOk.status).toBe(200);
      expect(vOk.json.ok).toBe(true);
      expect(vOk.json.waves.map((w: any) => w.cards)).toEqual([['D1'], ['D2', 'D3']]);

      // dropping a card from the canvas (still linked to requirement, listed as onCanvas=false)
      const drop = await api(base, 'PUT', `/api/requirements/${id}/dag`, {
        cards: ['D1', 'D2'],
        edges: [
          { from: '__start__', to: 'D1', onFailure: 'stop' },
          { from: 'D1', to: 'D2', onFailure: 'retry' },
          { from: 'D2', to: '__end__', onFailure: 'stop' },
        ],
      });
      expect(drop.status).toBe(200);
      expect(drop.json.detail.dag.cards).toEqual(['D1', 'D2']);
      expect(drop.json.detail.cards.find((c: any) => c.id === 'D3').onCanvas).toBe(false);
      expect(drop.json.detail.cards.find((c: any) => c.id === 'D1').onCanvas).toBe(true);

      // layout round-trip
      expect((await api(base, 'PUT', `/api/requirements/${id}/dag/layout`, { positions: { D1: { x: 120, y: 80 } } })).status).toBe(200);
      const layout = await api(base, 'GET', `/api/requirements/${id}/dag/layout`);
      expect(layout.status).toBe(200);
      expect(layout.json.positions.D1).toMatchObject({ x: 120, y: 80 });
      expect((await api(base, 'PUT', `/api/requirements/${id}/dag/layout`, { positions: 'bad' })).status).toBe(422);

      // unknown requirement -> 404
      expect((await api(base, 'GET', '/api/requirements/req-9999/dag')).status).toBe(404);
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 60000);

  it('requirement DAG settings: start mode manual/scheduled, schedule expression, whole-DAG token quota, schedule state & timer auto-start', async () => {
    const { ws, staticDir } = await setupWorkspace();
    let server: BoardServerHandle | null = null;
    try {
      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true, debounceMs: 25, ttlCheckMs: 100, scheduleTickMs: 30 });
      const base = `http://127.0.0.1:${server.port}`;

      const created = await api(base, 'POST', '/api/requirements', { title: '定时与限额需求', project: 'beta', content: '# 定时与限额需求\n\n- 支持定时启动和整条 DAG token 限额' });
      expect(created.status).toBe(200);
      const id: string = created.json.detail.id;
      await api(base, 'POST', `/api/requirements/${id}/ai-optimize`, {});
      await waitFor(() => api(base, 'GET', `/api/requirements/${id}`), (r) => r.json?.aiState === 'done', 20000);
      await api(base, 'POST', `/api/requirements/${id}/confirm`, { by: 'tester' });
      await api(base, 'POST', `/api/requirements/${id}/split`, {});

      const mkBlock = (cardId: string, title: string, deps: string[], scope: string[]) =>
        [
          '---',
          `id: ${cardId}`,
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
          'estimated_files: 1',
          'out_of_scope:',
          '  - 不改前端',
          `requirement: ${id}`,
          '---',
          '',
          '## 目标与背景',
          '正文',
          '',
        ].join('\n');
      const D1 = mkBlock('D1', '定时 Step one', [], ['src/d1/**']);
      const D2 = mkBlock('D2', '定时 Step two', ['D1'], ['src/d2/**']);
      expect((await api(base, 'PUT', `/api/requirements/${id}/split-result`, { markdown: [D1, D2].join('\n') })).status).toBe(200);
      const imported = await api(base, 'POST', `/api/requirements/${id}/import-cards`, { selected: ['D1', 'D2'] });
      expect(imported.status).toBe(200);
      expect(imported.json.count).toBe(2);

      const first = await api(base, 'GET', `/api/requirements/${id}/dag`);
      expect(first.status).toBe(200);
      expect(first.json.dag.startMode).toBe('manual');
      expect(first.json.dag.schedule).toBe('');
      expect(first.json.dag.tokenQuota).toBe(0);
      expect(first.json.tokenUsage).toEqual({ used: 0, quota: 0, remaining: null });
      expect(first.json.scheduleState).toBeNull();
      const edges = first.json.dag.edges.map(({ from, to, onFailure }: any) => ({ from, to, onFailure }));

      // save scheduled start + whole-DAG token quota
      const saveSched = await api(base, 'PUT', `/api/requirements/${id}/dag`, {
        cards: ['D1', 'D2'],
        edges,
        startMode: 'scheduled',
        schedule: 'every 30m',
        tokenQuota: 500000,
      });
      expect(saveSched.status).toBe(200);
      expect(saveSched.json.detail.dag.startMode).toBe('scheduled');
      expect(saveSched.json.detail.dag.schedule).toBe('every 30m');
      expect(saveSched.json.detail.dag.tokenQuota).toBe(500000);
      expect(saveSched.json.detail.tokenUsage).toEqual({ used: 0, quota: 500000, remaining: 500000 });
      const st1 = saveSched.json.detail.scheduleState;
      expect(st1.requirementId).toBe(id);
      expect(st1.anchorAt).toBeTruthy();
      expect(st1.nextRunAt).toBeTruthy();
      expect(st1.lastStatus).toBeNull();
      expect(new Date(st1.nextRunAt).getTime()).toBeGreaterThan(Date.now());
      const dagYamlPath = path.join(ws, '.gatelane', 'requirements', id, 'dag.yaml');
      const dagYaml = fs.readFileSync(dagYamlPath, 'utf8');
      expect(dagYaml).toContain('start_mode: scheduled');
      expect(dagYaml).toContain('schedule: every 30m');
      expect(dagYaml).toContain('token_quota: 500000');

      // invalid settings → 422 with SCHEDULE / QUOTA issues
      const badExpr = await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: ['D1', 'D2'], edges, startMode: 'scheduled', schedule: 'tomorrow', tokenQuota: 0 });
      expect(badExpr.status).toBe(422);
      expect(badExpr.json.issues.some((i: any) => i.rule === 'SCHEDULE')).toBe(true);
      const badMode = await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: ['D1', 'D2'], edges, startMode: 'cron', schedule: 'every 1m', tokenQuota: 0 });
      expect(badMode.status).toBe(422);
      expect(badMode.json.issues.some((i: any) => i.rule === 'SCHEDULE')).toBe(true);
      const badQuota = await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: ['D1', 'D2'], edges, startMode: 'manual', schedule: '', tokenQuota: -10 });
      expect(badQuota.status).toBe(422);
      expect(badQuota.json.issues.some((i: any) => i.rule === 'QUOTA')).toBe(true);
      const pastOnce = await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: ['D1', 'D2'], edges, startMode: 'scheduled', schedule: 'once 2020-01-01 00:00', tokenQuota: 0 });
      expect(pastOnce.status).toBe(422);
      expect(pastOnce.json.issues.some((i: any) => i.rule === 'SCHEDULE')).toBe(true);

      // omitting settings keeps the stored ones
      const keep = await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: ['D1', 'D2'], edges });
      expect(keep.status).toBe(200);
      expect(keep.json.detail.dag.startMode).toBe('scheduled');
      expect(keep.json.detail.dag.schedule).toBe('every 30m');
      expect(keep.json.detail.dag.tokenQuota).toBe(500000);
      expect(keep.json.detail.scheduleState.nextRunAt).toBe(st1.nextRunAt);

      // quota-only edit updates quota but keeps the schedule timer
      const quotaOnly = await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: ['D1', 'D2'], edges, tokenQuota: 300000 });
      expect(quotaOnly.status).toBe(200);
      expect(quotaOnly.json.detail.dag.tokenQuota).toBe(300000);
      expect(quotaOnly.json.detail.dag.startMode).toBe('scheduled');
      expect(quotaOnly.json.detail.scheduleState.nextRunAt).toBe(st1.nextRunAt);

      // token usage aggregates runtime tokens of the requirement's linked cards
      const runtimeDir = path.join(ws, 'projects', 'beta', '.gatelane', 'runtime', 'agents');
      fs.mkdirSync(runtimeDir, { recursive: true });
      for (const [card, tokens] of [['D1', 12000], ['D2', 8000]] as const) {
        fs.writeFileSync(
          path.join(runtimeDir, `${card}.json`),
          JSON.stringify({ card, agent: 'worker', state: 'working', role_id: 'backend-dev', tokens_used: tokens, started_at: '2026-12-20T10:00:00+08:00', heartbeat_at: '2026-12-20T10:00:00+08:00' }),
          'utf8',
        );
      }
      const used = await api(base, 'GET', `/api/requirements/${id}/dag`);
      expect(used.status).toBe(200);
      expect(used.json.tokenUsage).toEqual({ used: 20000, quota: 300000, remaining: 280000 });

      // switch back to manual → no pending run
      const manual = await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: ['D1', 'D2'], edges, startMode: 'manual', schedule: '', tokenQuota: 300000 });
      expect(manual.status).toBe(200);
      expect(manual.json.detail.dag.startMode).toBe('manual');
      expect(manual.json.detail.scheduleState.nextRunAt).toBeNull();
      expect(manual.json.detail.scheduleState.lastStatus).toBeNull();

      // reschedule every 1m, force the state due, and let the board timer start the requirement
      const resched = await api(base, 'PUT', `/api/requirements/${id}/dag`, { cards: ['D1', 'D2'], edges, startMode: 'scheduled', schedule: 'every 1m', tokenQuota: 0 });
      expect(resched.status).toBe(200);
      expect(resched.json.detail.tokenUsage).toEqual({ used: 20000, quota: 0, remaining: null });
      expect(resched.json.detail.scheduleState.nextRunAt).toBeTruthy();
      // every requirement needs a git branch before (scheduled) start
      await initGitRepo(path.join(ws, 'projects', 'beta'));
      const betaBranch = await api(base, 'POST', `/api/requirements/${id}/branch/create`, { name: 'feat/scheduled-req' });
      expect(betaBranch.status).toBe(200);
      const statePath = path.join(ws, '.gatelane', 'runtime', 'dag-schedules', `${id}.json`);
      const stDue = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      stDue.nextRunAt = '2020-01-01T00:00:00+08:00';
      fs.writeFileSync(statePath, JSON.stringify(stDue, null, 2), 'utf8');

      const developing = await waitFor(() => api(base, 'GET', `/api/requirements/${id}`), (r) => r.json?.status === 'developing', 20000);
      expect(developing.status).toBe(200);
      expect(developing.json.linkedCards.every((c: any) => c.status === 'ready')).toBe(true);
      const afterStart = await waitFor(() => api(base, 'GET', `/api/requirements/${id}/dag`), (r) => r.json?.scheduleState?.lastStatus === 'started', 20000);
      expect(afterStart.json.scheduleState.nextRunAt).toBeNull();
      expect(afterStart.json.scheduleState.lastRunAt).toBeTruthy();
      expect(afterStart.json.scheduleState.lastError).toBeNull();

      // requirement not in splitting stage → skipped, recurring schedule advances
      const created2 = await api(base, 'POST', '/api/requirements', { title: '未拆卡定时需求', project: 'beta', content: '# 未拆卡定时需求\n\n- 尚未进入任务拆分阶段' });
      expect(created2.status).toBe(200);
      const id2: string = created2.json.detail.id;
      const d2 = await api(base, 'GET', `/api/requirements/${id2}/dag`);
      expect(d2.status).toBe(200);
      expect(d2.json.dag.cards).toEqual([]);
      const d2Edges = d2.json.dag.edges.map(({ from, to, onFailure }: any) => ({ from, to, onFailure }));
      const sched2 = await api(base, 'PUT', `/api/requirements/${id2}/dag`, { cards: [], edges: d2Edges, startMode: 'scheduled', schedule: 'every 1m', tokenQuota: 0 });
      expect(sched2.status).toBe(200);
      const statePath2 = path.join(ws, '.gatelane', 'runtime', 'dag-schedules', `${id2}.json`);
      const st2Due = JSON.parse(fs.readFileSync(statePath2, 'utf8'));
      st2Due.nextRunAt = '2020-01-01T00:00:00+08:00';
      fs.writeFileSync(statePath2, JSON.stringify(st2Due, null, 2), 'utf8');
      const skipped = await waitFor(() => api(base, 'GET', `/api/requirements/${id2}/dag`), (r) => r.json?.scheduleState?.lastStatus === 'skipped', 20000);
      expect(skipped.json.scheduleState.lastError).toContain('任务拆分');
      expect(skipped.json.scheduleState.nextRunAt).toBeTruthy();
      expect(new Date(skipped.json.scheduleState.nextRunAt).getTime()).toBeGreaterThan(Date.now());
      const stillDraft = await api(base, 'GET', `/api/requirements/${id2}`);
      expect(stillDraft.json.status).toBe('draft');
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 60000);

  it('markdown exports: workspace all, project, single requirement and single card downloads', async () => {
    const { ws, staticDir } = await setupWorkspace();
    let server: BoardServerHandle | null = null;
    try {
      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true, debounceMs: 25, ttlCheckMs: 100 });
      const base = `http://127.0.0.1:${server.port}`;
      const dl = async (p: string) => {
        const res = await fetch(`${base}${p}`);
        return {
          status: res.status,
          ct: res.headers.get('content-type') ?? '',
          cd: res.headers.get('content-disposition') ?? '',
          text: await res.text(),
        };
      };

      // create a requirement + auto-init its DAG + a named project DAG so exports include everything
      const created = await api(base, 'POST', '/api/requirements', {
        title: '导出测试需求',
        project: 'beta',
        content: '# 导出测试需求\n\nEXPORT-BODY-MARKER-123',
      });
      expect(created.status).toBe(200);
      const rid: string = created.json.detail.id;
      const rdag = await api(base, 'GET', `/api/requirements/${rid}/dag`);
      expect(rdag.status).toBe(200);
      const cdag = await api(base, 'POST', '/api/projects/beta/dags', { name: 'Beta 导出DAG', cards: ['B1'] });
      expect(cdag.status).toBe(200);

      const alphaSnap = await api(base, 'GET', '/api/projects/alpha/snapshot');
      expect(alphaSnap.status).toBe(200);
      const firstCard = alphaSnap.json.cards[0];
      expect(firstCard?.id).toBeTruthy();

      // 1) workspace-wide export
      const all = await dl('/api/export/all');
      expect(all.status).toBe(200);
      expect(all.ct).toContain('text/markdown');
      expect(all.cd).toContain('attachment');
      expect(all.cd).toContain('gatelane-all-export-');
      expect(all.cd).toContain('.md');
      expect(all.text).toContain('# GateLane 全量导出 · 测试工作台');
      expect(all.text).toContain('## 概览');
      expect(all.text).toContain('（文件夹 projects/alpha）');
      expect(all.text).toContain('（文件夹 projects/beta）');
      expect(all.text).toContain('## 项目：');
      expect(all.text).toContain(`#### ${firstCard.id} · ${firstCard.title}`);
      expect(all.text).toContain(`id: ${firstCard.id}`);
      expect(all.text).toContain(`#### ${rid} · 导出测试需求`);
      expect(all.text).toContain('EXPORT-BODY-MARKER-123');
      expect(all.text).toContain('##### 需求 DAG 编排');
      expect(all.text).toContain('`__start__ → __end__`（就此停止）');
      expect(all.text).toContain('on_failure: stop');
      expect(all.text).toContain('### 命名 DAG（1 个）');
      expect(all.text).toContain('#### dag-0001 · Beta 导出DAG');
      expect(all.text).toContain('id: dag-0001');

      // 2) single project export: alpha has cards only; beta has requirement + DAG
      const pa = await dl('/api/projects/alpha/export');
      expect(pa.status).toBe(200);
      expect(pa.ct).toContain('text/markdown');
      expect(pa.cd).toContain('alpha-export-');
      expect(pa.text).toContain('# GateLane 项目导出 ·');
      expect(pa.text).toContain(`#### ${firstCard.id} · ${firstCard.title}`);
      expect(pa.text).not.toContain('EXPORT-BODY-MARKER-123');
      expect(pa.text).not.toContain('Beta 导出DAG');

      const pb = await dl('/api/projects/beta/export');
      expect(pb.status).toBe(200);
      expect(pb.cd).toContain('beta-export-');
      expect(pb.text).toContain('EXPORT-BODY-MARKER-123');
      expect(pb.text).toContain('#### dag-0001 · Beta 导出DAG');
      expect(pb.text).toContain('#### B1 · Beta done card');

      // 3) single requirement download returns the raw requirement.md document
      const rq = await dl(`/api/requirements/${rid}/export`);
      expect(rq.status).toBe(200);
      expect(rq.ct).toContain('text/markdown');
      expect(rq.cd).toContain(`filename="${rid}.md"`);
      const diskReq = fs.readFileSync(path.join(ws, '.gatelane', 'requirements', rid, 'requirement.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '') + '\n';
      expect(rq.text).toBe(diskReq);
      expect(rq.text).toContain(`id: ${rid}`);
      expect(rq.text).toContain('EXPORT-BODY-MARKER-123');

      // 4) single card download returns the raw card file
      const card = await dl(`/api/projects/alpha/cards/${firstCard.id}/export`);
      expect(card.status).toBe(200);
      expect(card.ct).toContain('text/markdown');
      const alphaCardsDir = path.join(ws, 'projects', 'alpha', '.gatelane', 'cards');
      const cardFileName = fs.readdirSync(alphaCardsDir).find((n) => n.startsWith(`${firstCard.id}-`))!;
      const diskCard = fs.readFileSync(path.join(alphaCardsDir, cardFileName), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '') + '\n';
      expect(card.cd).toContain(`filename="${cardFileName}"`);
      expect(card.text).toBe(diskCard);
      expect(card.text).toContain(`id: ${firstCard.id}`);
      expect(card.text.startsWith('---')).toBe(true);

      // 5) missing targets -> 404
      expect((await dl('/api/requirements/req-9999/export')).status).toBe(404);
      expect((await dl('/api/projects/nope/export')).status).toBe(404);
      expect((await dl('/api/projects/alpha/cards/NOPE/export')).status).toBe(404);
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 60000);

  it('card status flow & human verification via board API: done blocked until human-verified', async () => {
    const { ws, staticDir } = await setupWorkspace();
    let server: BoardServerHandle | null = null;
    try {
      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true, debounceMs: 25, ttlCheckMs: 100 });
      const base = `http://127.0.0.1:${server.port}`;
      const betaCards = path.join(ws, 'projects', 'beta', '.gatelane', 'cards');
      const b1Path = path.join(betaCards, 'B1-beta-done.md');
      // put B1 into merged (awaiting acceptance) to exercise merged → done gate
      fs.writeFileSync(b1Path, fs.readFileSync(b1Path, 'utf8').replace('status: done', 'status: merged'), 'utf8');

      let d = await api(base, 'GET', '/api/projects/beta/cards/B1');
      expect(d.status).toBe(200);
      expect(d.json.transitions).toMatchObject({ current: 'merged', humanVerified: false });
      const doneOpt = d.json.transitions.options.find((o: any) => o.target === 'done');
      expect(doneOpt).toMatchObject({ target: 'done', label: '验收完毕', allowed: false });
      expect(doneOpt.missing.join(' ')).toContain('人工验证');

      // merged → done without human verification is rejected (422), file unchanged
      const blocked = await api(base, 'POST', '/api/projects/beta/cards/B1/move', { target: 'done', by: 'alice' });
      expect(blocked.status).toBe(422);
      expect(blocked.json.missing.join(' ')).toContain('人工验证');
      expect(blocked.json.issues.some((i: any) => i.rule === 'STATE')).toBe(true);
      expect(fs.readFileSync(b1Path, 'utf8')).toContain('status: merged');

      // human-verify requires a verifier and a card that reached self-check stage
      expect((await api(base, 'POST', '/api/projects/beta/cards/B1/human-verify', { by: '   ' })).status).toBe(422);
      const early = await api(base, 'POST', '/api/projects/beta/cards/B2/human-verify', { by: 'alice' });
      expect(early.status).toBe(422);
      expect(early.json.error).toContain('verified');

      // human verifies B1 → manual.yaml keeps AC confirmations + verification record
      const hv = await api(base, 'POST', '/api/projects/beta/cards/B1/human-verify', { by: 'alice', note: '已人工核对文档' });
      expect(hv.status).toBe(200);
      expect(hv.json.verification).toMatchObject({ verified_by: 'alice', note: '已人工核对文档' });
      const manualYaml = fs.readFileSync(path.join(ws, 'projects', 'beta', '.gatelane', 'evidence', 'B1', 'manual.yaml'), 'utf8');
      expect(manualYaml).toContain('verified_by: alice');
      expect(manualYaml).toContain('confirmations');

      d = await api(base, 'GET', '/api/projects/beta/cards/B1');
      expect(d.json.transitions.humanVerified).toBe(true);
      expect(d.json.transitions.options.find((o: any) => o.target === 'done').allowed).toBe(true);

      // now merged → done succeeds and records event
      const moved = await api(base, 'POST', '/api/projects/beta/cards/B1/move', { target: 'done', by: 'alice' });
      expect(moved.status).toBe(200);
      expect(moved.json).toMatchObject({ ok: true, from: 'merged', to: 'done' });
      expect(fs.readFileSync(b1Path, 'utf8')).toContain('status: done');
      d = await api(base, 'GET', '/api/projects/beta/cards/B1');
      expect(d.json.status).toBe('done');
      expect(d.json.transitions.options).toEqual([]);
      const eventsRaw = fs.readFileSync(path.join(ws, 'projects', 'beta', '.gatelane', 'metrics', 'events.jsonl'), 'utf8');
      expect(eventsRaw).toContain('"event":"card_human_verified"');
      expect(eventsRaw).toContain('"event":"card_status"');

      // invalid target → 400, unknown card → 404
      expect((await api(base, 'POST', '/api/projects/beta/cards/B1/move', { target: 'nope' })).status).toBe(400);
      expect((await api(base, 'POST', '/api/projects/beta/cards/NOPE/move', { target: 'done' })).status).toBe(404);
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 60000);

  it('agent roles & card role assignment APIs: defaults, save roles, manual/auto assignment, validation', async () => {
    const { ws, staticDir } = await setupWorkspace();
    let server: BoardServerHandle | null = null;
    try {
      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true, debounceMs: 25, ttlCheckMs: 100 });
      const base = `http://127.0.0.1:${server.port}`;

      // defaults: 4 built-in roles
      const r0 = await api(base, 'GET', '/api/agents/roles');
      expect(r0.status).toBe(200);
      expect(r0.json.isDefault).toBe(true);
      expect(r0.json.roles.map((r: any) => r.id).sort()).toEqual(['backend-dev', 'doc-analyst', 'frontend-dev', 'qa-engineer']);
      expect(r0.json.roles.every((r: any) => r.model && r.kindLabel && r.skills.length > 0 && r.tokenQuota > 0 && r.usage)).toBe(true);
      expect(r0.json.defaults).toHaveLength(4);
      expect(r0.json.filePath).toBe('.gatelane/agents/roles.yaml');

      // beta assignments: B1 docs → doc-analyst (auto), B2 feature src/b/** → backend-dev (auto)
      const a0 = await api(base, 'GET', '/api/projects/beta/agent-assignments');
      expect(a0.status).toBe(200);
      expect(a0.json.cards.map((c: any) => c.id)).toEqual(['B1', 'B2']);
      const b1a = a0.json.cards.find((c: any) => c.id === 'B1');
      expect(b1a).toMatchObject({ source: 'auto', resolvedRoleId: 'doc-analyst', resolvedKind: 'doc-parse', manualRoleId: null });
      expect(b1a.model).toBe('claude-sonnet-4.5');
      expect(b1a.tokenQuota).toBe(200000);
      const b2a = a0.json.cards.find((c: any) => c.id === 'B2');
      expect(b2a).toMatchObject({ source: 'auto', resolvedRoleId: 'backend-dev', resolvedKind: 'backend' });

      // manual assignment B1 → frontend-dev; written to frontmatter + visible in snapshot & card detail
      const set = await api(base, 'PUT', '/api/projects/beta/cards/B1/agent-role', { roleId: 'frontend-dev' });
      expect(set.status).toBe(200);
      expect(set.json.assignment).toMatchObject({ source: 'manual', manualRoleId: 'frontend-dev', resolvedRoleId: 'frontend-dev', model: 'gpt-5-codex' });
      const b1Path = path.join(ws, 'projects', 'beta', '.gatelane', 'cards', 'B1-beta-done.md');
      expect(fs.readFileSync(b1Path, 'utf8')).toContain('agent_role: frontend-dev');
      const snap = await api(base, 'GET', '/api/projects/beta/snapshot');
      expect(snap.json.cards.find((c: any) => c.id === 'B1').agentRole).toBe('frontend-dev');
      const det = await api(base, 'GET', '/api/projects/beta/cards/B1');
      expect(det.json.agentRole).toMatchObject({ roleId: 'frontend-dev', roleName: '前端开发', source: 'manual', model: 'gpt-5-codex' });

      // invalid role / unknown card
      expect((await api(base, 'PUT', '/api/projects/beta/cards/B1/agent-role', { roleId: 'nope' })).status).toBe(422);
      expect((await api(base, 'PUT', '/api/projects/beta/cards/NOPE/agent-role', { roleId: 'frontend-dev' })).status).toBe(404);

      // reset to auto removes agent_role frontmatter
      const auto = await api(base, 'PUT', '/api/projects/beta/cards/B1/agent-role', { roleId: null });
      expect(auto.status).toBe(200);
      expect(auto.json.assignment).toMatchObject({ source: 'auto', resolvedRoleId: 'doc-analyst', manualRoleId: null });
      expect(fs.readFileSync(b1Path, 'utf8')).not.toContain('agent_role');

      // save roles: edit frontend-dev model/quota + add custom role
      const roles = r0.json.roles.map((r: any) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        description: r.description,
        skills: r.skills,
        model: r.id === 'frontend-dev' ? 'custom-front-model' : r.model,
        tokenQuota: r.id === 'frontend-dev' ? 1000 : r.tokenQuota,
        enabled: r.enabled,
      }));
      roles.push({ id: 'ui-helper', name: 'UI 助手', kind: 'frontend', description: '辅助前端', skills: ['figma', 'css'], model: 'custom-ui-model', tokenQuota: 0, enabled: true });
      const saved = await api(base, 'PUT', '/api/agents/roles', { roles });
      expect(saved.status).toBe(200);
      expect(saved.json.isDefault).toBe(false);
      expect(saved.json.roles.find((r: any) => r.id === 'frontend-dev')).toMatchObject({ model: 'custom-front-model', tokenQuota: 1000 });
      expect(saved.json.roles.find((r: any) => r.id === 'ui-helper')).toMatchObject({ name: 'UI 助手', kindLabel: '前端开发', tokenQuota: 0, skills: ['figma', 'css'] });
      const rolesYamlPath = path.join(ws, '.gatelane', 'agents', 'roles.yaml');
      expect(fs.existsSync(rolesYamlPath)).toBe(true);
      expect(fs.readFileSync(rolesYamlPath, 'utf8')).toContain('token_quota: 1000');

      // invalid role configs rejected
      expect((await api(base, 'PUT', '/api/agents/roles', { roles: [{ id: 'Bad_ID', name: 'x', kind: 'backend', model: 'm' }] })).status).toBe(422);
      expect((await api(base, 'PUT', '/api/agents/roles', { roles: [{ id: 'a', name: 'A', kind: 'backend', model: 'm' }, { id: 'a', name: 'B', kind: 'test', model: 'm' }] })).status).toBe(422);
      expect((await api(base, 'PUT', '/api/agents/roles', { roles: [{ id: 'a', name: 'A', kind: 'nope', model: 'm' }] })).status).toBe(422);
      expect((await api(base, 'PUT', '/api/agents/roles', { roles: [{ id: 'a', name: 'A', kind: 'backend', model: '' }] })).status).toBe(422);
      expect((await api(base, 'PUT', '/api/agents/roles', { roles: [{ id: 'a', name: 'A', kind: 'backend', model: 'm', tokenQuota: -1 }] })).status).toBe(422);

      // disabled role cannot be assigned manually
      const roles2 = saved.json.roles.map((r: any) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        description: r.description,
        skills: r.skills,
        model: r.model,
        tokenQuota: r.tokenQuota,
        enabled: r.id === 'frontend-dev' ? false : r.enabled,
      }));
      expect((await api(base, 'PUT', '/api/agents/roles', { roles: roles2 })).status).toBe(200);
      const disabledSet = await api(base, 'PUT', '/api/projects/beta/cards/B1/agent-role', { roleId: 'frontend-dev' });
      expect(disabledSet.status).toBe(422);
      expect(disabledSet.json.error).toContain('已禁用');
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 60000);
});
