import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeTempDir, cleanupDir } from '../helpers/repo';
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

function cardMarkdown(id: string, title: string, requirement?: string): string {
  return [
    '---',
    `id: ${id}`,
    `title: ${title}`,
    'type: feature',
    'status: backlog',
    'risk: low',
    'size: S',
    'depends_on: []',
    'write_scope:',
    '  - src/export/**',
    'acceptance:',
    '  - id: AC1',
    '    text: "返回 200 且响应包含 status 字段"',
    '    verify: "cmd:0"',
    'verify_commands:',
    '  - npm test',
    'estimated_files: 1',
    'out_of_scope:',
    '  - 不改前端',
    ...(requirement ? [`requirement: ${requirement}`] : []),
    '---',
    '',
    '## 目标与背景',
    `${title} 的正文`,
    '',
  ].join('\n');
}

async function setupWorkspace() {
  const ws = await makeTempDir('gl-skills-');
  fs.mkdirSync(path.join(ws, '.gatelane'), { recursive: true });
  const workspaceYaml = (aiCommand = '') =>
    [
      'version: 1',
      'name: 技能测试工作台',
      'projects_root: ["projects"]',
      'include_self: false',
      'ai:',
      `  command: ${JSON.stringify(aiCommand)}`,
      '  timeout_seconds: 30',
      '',
    ].join('\n');
  fs.writeFileSync(path.join(ws, '.gatelane', 'workspace.yaml'), workspaceYaml(''), 'utf8');
  const proj = path.join(ws, 'projects', 'demo');
  fs.mkdirSync(path.join(proj, '.gatelane', 'cards'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.gatelane', 'config.yaml'), ['version: 1', 'project:', '  name: demo-service', '  language: zh-CN', ''].join('\n'), 'utf8');
  const staticDir = path.join(ws, 'static-stub');
  fs.mkdirSync(staticDir, { recursive: true });
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>', 'utf8');
  return { ws, proj, staticDir, workspaceYaml };
}

describe('integration: skills management API', () => {
  it('supports CRUD, validation, builtin AI optimize & distill, source listing and external AI command', async () => {
    const { ws, proj, staticDir, workspaceYaml } = await setupWorkspace();
    let server: BoardServerHandle | null = null;
    try {
      server = await createBoardServer({
        root: ws,
        port: 0,
        host: '127.0.0.1',
        staticDir,
        ignoreLock: true,
        debounceMs: 25,
        ttlCheckMs: 100,
        scheduleTickMs: 0,
      });
      const base = `http://127.0.0.1:${server.port}`;

      // empty list
      const emptyList = await api(base, 'GET', '/api/skills');
      expect(emptyList.status).toBe(200);
      expect(emptyList.json).toMatchObject({ ok: true, total: 0, skills: [] });

      // validation errors
      expect((await api(base, 'POST', '/api/skills', { name: '' })).status).toBe(422);
      const badId = await api(base, 'POST', '/api/skills', { id: 'Bad_ID', name: 'x', body: '# x' });
      expect(badId.status).toBe(422);
      expect(badId.json.error).toContain('Skill ID 非法');

      // create with explicit id
      const created = await api(base, 'POST', '/api/skills', {
        id: 'order-export-test',
        name: '订单导出自测流程',
        description: '订单导出功能自测',
        tags: ['export', 'testing'],
        body: '# 订单导出自测流程\n\n## 步骤\n1. 运行 export 测试\n',
      });
      expect(created.status).toBe(200);
      expect(created.json.skill).toMatchObject({
        id: 'order-export-test',
        name: '订单导出自测流程',
        description: '订单导出功能自测',
        tags: ['export', 'testing'],
        source: 'manual',
        sources: [],
        filePath: '.gatelane/skills/order-export-test/SKILL.md',
      });
      expect(created.json.skill.body).toContain('运行 export 测试');
      expect(created.json.skill.preview).toContain('订单导出自测流程');
      const file = path.join(ws, '.gatelane', 'skills', 'order-export-test', 'SKILL.md');
      expect(fs.existsSync(file)).toBe(true);
      const raw = fs.readFileSync(file, 'utf8');
      expect(raw).toContain('id: order-export-test');
      expect(raw).toContain('source: manual');
      expect(raw).toContain('created_at:');

      // duplicate explicit id
      const dup = await api(base, 'POST', '/api/skills', { id: 'order-export-test', name: '重复', body: '# dup' });
      expect(dup.status).toBe(422);
      expect(dup.json.error).toContain('已存在');

      // auto id + unique suffix + default body template
      const auto1 = await api(base, 'POST', '/api/skills', { name: 'Order Export Flow', body: '# auto 1' });
      expect(auto1.status).toBe(200);
      expect(auto1.json.skill.id).toBe('order-export-flow');
      const auto2 = await api(base, 'POST', '/api/skills', { name: 'Order Export Flow', body: '# auto 2' });
      expect(auto2.status).toBe(200);
      expect(auto2.json.skill.id).toBe('order-export-flow-2');
      const templ = await api(base, 'POST', '/api/skills', { id: 'auto-template', name: '模板 Skill' });
      expect(templ.status).toBe(200);
      expect(templ.json.skill.body).toContain('## 何时使用');
      expect(templ.json.skill.body).toContain('## 检查清单');

      // list
      const list = await api(base, 'GET', '/api/skills');
      expect(list.status).toBe(200);
      expect(list.json.total).toBe(4);
      expect(list.json.skills.map((s: any) => s.id).sort()).toEqual(['auto-template', 'order-export-flow', 'order-export-flow-2', 'order-export-test']);
      expect(list.json.skills.every((s: any) => typeof s.preview === 'string' && s.body === undefined)).toBe(true);

      // get
      const got = await api(base, 'GET', '/api/skills/order-export-test');
      expect(got.status).toBe(200);
      expect(got.json.skill.id).toBe('order-export-test');
      expect(got.json.skill.filePath).toBe('.gatelane/skills/order-export-test/SKILL.md');
      expect((await api(base, 'GET', '/api/skills/nope')).status).toBe(404);

      // manual update
      const upd = await api(base, 'PUT', '/api/skills/order-export-test', {
        name: '订单导出自测流程 v2',
        description: '更新后的描述',
        tags: 'export, e2e',
        body: '# v2\n\n## 检查清单\n- [ ] 完成\n',
      });
      expect(upd.status).toBe(200);
      expect(upd.json.skill).toMatchObject({
        name: '订单导出自测流程 v2',
        description: '更新后的描述',
        tags: ['export', 'e2e'],
        source: 'manual',
      });
      expect(upd.json.skill.createdAt).toBe(created.json.skill.createdAt);
      expect(upd.json.skill.body).toContain('# v2');
      expect((await api(base, 'PUT', '/api/skills/order-export-test', { name: 'x', body: '  ' })).status).toBe(422);
      expect((await api(base, 'PUT', '/api/skills/nope', { name: 'x' })).status).toBe(404);

      // builtin AI optimize returns a draft and never overwrites the stored skill
      const ai = await api(base, 'POST', '/api/skills/ai', { skillId: 'order-export-test', instruction: '补充失败回滚步骤' });
      expect(ai.status).toBe(200);
      expect(ai.json.optimizer).toBe('builtin');
      expect(ai.json.note).toContain('内置');
      expect(ai.json.draft.id).toBe('order-export-test');
      expect(ai.json.draft.body).toContain('# v2');
      expect(ai.json.draft.body).toContain('## 步骤');
      expect(ai.json.draft.body).toContain('补充失败回滚步骤');
      const afterAi = await api(base, 'GET', '/api/skills/order-export-test');
      expect(afterAi.json.skill.body).not.toContain('补充失败回滚步骤');
      expect(afterAi.json.skill.updatedAt).toBe(upd.json.skill.updatedAt);
      // optimizing an unsaved draft (no skillId)
      const aiDraft = await api(base, 'POST', '/api/skills/ai', { name: '草稿 Skill', body: '# 草稿 Skill\n\n自定义内容', instruction: '加检查清单' });
      expect(aiDraft.status).toBe(200);
      expect(aiDraft.json.draft.id).toBe('skill');
      expect(aiDraft.json.draft.body).toContain('## 检查清单');
      expect((await api(base, 'POST', '/api/skills/ai', {})).status).toBe(422);

      // requirement + task card sources for distillation
      const reqRes = await api(base, 'POST', '/api/requirements', {
        title: '订单导出需求',
        project: 'demo',
        content: '# 订单导出需求\n\n## 目标\n- 支持导出订单 CSV\n- 验收：返回 200 且包含 status 字段\n',
      });
      expect(reqRes.status).toBe(200);
      const reqId: string = reqRes.json.detail.id;
      const cardsDir = path.join(proj, '.gatelane', 'cards');
      fs.writeFileSync(path.join(cardsDir, 'R1-export-api.md'), cardMarkdown('R1', '导出后端接口', reqId), 'utf8');
      fs.writeFileSync(path.join(cardsDir, 'R2-export-ui.md'), cardMarkdown('R2', '导出前端按钮'), 'utf8');

      const sources = await api(base, 'GET', '/api/skills/sources?projectId=demo');
      expect(sources.status).toBe(200);
      expect(sources.json.projectId).toBe('demo');
      expect(sources.json.projectFolder).toBe('projects/demo');
      expect(sources.json.requirements).toHaveLength(1);
      expect(sources.json.requirements[0]).toMatchObject({ id: reqId, title: '订单导出需求', status: 'draft' });
      expect(sources.json.requirements[0].preview).toContain('支持导出订单 CSV');
      expect(sources.json.requirements[0].cards.map((c: any) => c.id)).toEqual(['R1']);
      expect(sources.json.cards.map((c: any) => c.id)).toEqual(['R1', 'R2']);
      expect(sources.json.cards.find((c: any) => c.id === 'R1').requirement).toBe(reqId);
      expect(sources.json.cards.find((c: any) => c.id === 'R2').requirement).toBeNull();
      expect((await api(base, 'GET', '/api/skills/sources')).status).toBe(400);
      expect((await api(base, 'GET', '/api/skills/sources?projectId=nope')).status).toBe(404);

      // builtin distill
      expect((await api(base, 'POST', '/api/skills/distill', { projectId: 'demo' })).status).toBe(422);
      expect((await api(base, 'POST', '/api/skills/distill', { projectId: 'demo', cardIds: ['NOPE'] })).status).toBe(422);
      expect((await api(base, 'POST', '/api/skills/distill', { projectId: 'demo', requirementIds: ['req-9999'] })).status).toBe(422);
      const dist = await api(base, 'POST', '/api/skills/distill', {
        projectId: 'demo',
        requirementIds: [reqId],
        cardIds: ['R1', 'R2'],
        instruction: '突出验收与失败处理',
      });
      expect(dist.status).toBe(200);
      expect(dist.json.optimizer).toBe('builtin');
      expect(dist.json.sources.map((s: any) => `${s.kind}:${s.id}`)).toEqual([`requirement:${reqId}`, 'card:R1', 'card:R2']);
      expect(dist.json.draft.name).toContain('订单导出需求');
      expect(dist.json.draft.id).toMatch(/^[a-z][a-z0-9-]{0,47}$/);
      expect(dist.json.draft.tags).toContain('distilled');
      expect(dist.json.draft.body).toContain('支持导出订单 CSV');
      expect(dist.json.draft.body).toContain('AC1：返回 200 且响应包含 status 字段');
      expect(dist.json.draft.body).toContain('导出前端按钮');
      expect(dist.json.draft.body).toContain('突出验收与失败处理');
      // distill does not save automatically
      expect((await api(base, 'GET', '/api/skills')).json.total).toBe(4);
      // save the distilled draft (source + sources persisted)
      const savedDist = await api(base, 'POST', '/api/skills', {
        id: dist.json.draft.id,
        name: dist.json.draft.name,
        description: dist.json.draft.description,
        tags: dist.json.draft.tags,
        body: dist.json.draft.body,
        source: 'distilled',
        sources: dist.json.sources.map((s: any) => s.id),
      });
      expect(savedDist.status).toBe(200);
      expect(savedDist.json.skill).toMatchObject({ source: 'distilled', sources: [reqId, 'R1', 'R2'] });
      const savedRaw = fs.readFileSync(path.join(ws, '.gatelane', 'skills', savedDist.json.skill.id, 'SKILL.md'), 'utf8');
      expect(savedRaw).toContain('source: distilled');
      expect(savedRaw).toContain(reqId);
      // second distill suggests a unique id
      const dist2 = await api(base, 'POST', '/api/skills/distill', { projectId: 'demo', cardIds: ['R1'] });
      expect(dist2.status).toBe(200);
      expect(dist2.json.draft.id).not.toBe(dist.json.draft.id);

      // external AI command path: optimize & distill run the command and parse SKILL.md output
      const script = [
        "import fs from 'node:fs';",
        "const input = fs.readFileSync(process.env.GATELANE_SKILL_INPUT, 'utf8');",
        "const out = process.env.GATELANE_SKILL_OUTPUT;",
        "const mode = process.env.GATELANE_SKILL_MODE;",
        "const md = `---\\nid: ai-made-skill\\nname: 外部 AI 生成 Skill\\ndescription: 来自外部命令的优化结果\\ntags: [ai, external]\\n---\\n\\n# 外部 AI 生成 Skill\\n\\n## 来源标记\\n- mode=${mode}\\n- hasInput=${input.includes('来源材料') || input.includes('当前 Skill')}\\n`;",
        "fs.writeFileSync(out, md, 'utf8');",
        '',
      ].join('\n');
      fs.writeFileSync(path.join(ws, 'ai-skill.mjs'), script, 'utf8');
      fs.writeFileSync(path.join(ws, '.gatelane', 'workspace.yaml'), workspaceYaml('node ai-skill.mjs {input} {output}'), 'utf8');
      const cmdAi = await api(base, 'POST', '/api/skills/ai', { skillId: 'order-export-test', instruction: '外部命令测试' });
      expect(cmdAi.status).toBe(200);
      expect(cmdAi.json.optimizer).toBe('command');
      expect(cmdAi.json.note).toContain('外部 AI');
      expect(cmdAi.json.draft).toMatchObject({ id: 'order-export-test', name: '外部 AI 生成 Skill', tags: ['ai', 'external'] });
      expect(cmdAi.json.draft.body).toContain('mode=optimize');
      expect(cmdAi.json.draft.body).toContain('hasInput=true');
      expect(fs.existsSync(path.join(ws, '.gatelane', 'runtime', 'ai', 'skill-order-export-test.input.md'))).toBe(true);
      const cmdDist = await api(base, 'POST', '/api/skills/distill', { projectId: 'demo', cardIds: ['R1'] });
      expect(cmdDist.status).toBe(200);
      expect(cmdDist.json.optimizer).toBe('command');
      expect(cmdDist.json.draft.body).toContain('mode=distill');
      expect(cmdDist.json.draft.id).toBe('ai-made-skill');
      // failing command surfaces 422
      fs.writeFileSync(path.join(ws, '.gatelane', 'workspace.yaml'), workspaceYaml('node missing-ai-script.mjs'), 'utf8');
      const cmdFail = await api(base, 'POST', '/api/skills/ai', { skillId: 'order-export-test', instruction: 'x' });
      expect(cmdFail.status).toBe(422);
      expect(cmdFail.json.error).toContain('AI 命令');

      // delete
      const del = await api(base, 'DELETE', '/api/skills/order-export-flow-2');
      expect(del.status).toBe(200);
      expect(del.json).toMatchObject({ ok: true, id: 'order-export-flow-2' });
      expect(fs.existsSync(path.join(ws, '.gatelane', 'skills', 'order-export-flow-2'))).toBe(false);
      expect((await api(base, 'GET', '/api/skills/order-export-flow-2')).status).toBe(404);
      expect((await api(base, 'DELETE', '/api/skills/order-export-flow-2')).status).toBe(404);
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 60000);
});
