import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execa } from 'execa';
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

function projectConfig(projectLines: string[]): string {
  return ['version: 1', 'project:', ...projectLines.map((l) => `  ${l}`), ''].join('\n');
}

describe('integration: project basics info API', () => {
  it('returns project name, description (README/config), git URL, push account, AGENTS doc and stats', async () => {
    const ws = await makeTempDir('gl-pinfo-');
    let server: BoardServerHandle | null = null;
    try {
      fs.mkdirSync(path.join(ws, '.gatelane'), { recursive: true });
      fs.writeFileSync(
        path.join(ws, '.gatelane', 'workspace.yaml'),
        ['version: 1', 'name: 信息测试工作台', 'projects_root: ["projects"]', 'include_self: false', 'ai:', '  command: ""', '  timeout_seconds: 30', ''].join('\n'),
        'utf8',
      );
      const proj = path.join(ws, 'projects', 'demo');
      fs.mkdirSync(path.join(proj, '.gatelane', 'cards'), { recursive: true });
      fs.writeFileSync(path.join(proj, '.gatelane', 'config.yaml'), projectConfig(['name: demo-service', 'language: zh-CN']), 'utf8');
      fs.writeFileSync(
        path.join(proj, 'README.md'),
        ['# Demo Service', '', '> **订单导出服务**：把订单导出为 CSV 并支持权限控制。', '> 第二行简介。', '', '## 快速开始', '', '正文'].join('\n'),
        'utf8',
      );
      fs.writeFileSync(
        path.join(proj, 'AGENTS.md'),
        ['# demo-service 开发规则', '', '## 铁律', '', '- 核心层不做 I/O。', '- 每个改动必须有测试。', ''].join('\n'),
        'utf8',
      );
      const cardRaw = [
        '---',
        'id: D1',
        'title: Demo card',
        'type: feature',
        'status: backlog',
        'risk: low',
        'size: S',
        'depends_on: []',
        'write_scope:',
        '  - src/d1/**',
        'acceptance:',
        '  - id: AC1',
        '    text: "返回 200"',
        '    verify: "manual"',
        'verify_commands: []',
        'out_of_scope:',
        '  - x',
        '---',
        '',
        '## 目标与背景',
        'demo',
        '',
      ].join('\n');
      fs.writeFileSync(path.join(proj, '.gatelane', 'cards', 'D1-demo.md'), cardRaw, 'utf8');
      const staticDir = path.join(ws, 'static-stub');
      fs.mkdirSync(staticDir, { recursive: true });
      fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>', 'utf8');

      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true, debounceMs: 25, ttlCheckMs: 100, scheduleTickMs: 0 });
      const base = `http://127.0.0.1:${server.port}`;
      const req = await api(base, 'POST', '/api/requirements', { title: '需求一', project: 'demo', content: '# 需求一\n\n内容' });
      expect(req.status).toBe(200);

      // 1) auto-detected basics: README intro, default AGENTS.md, stats, config defaults
      const auto = await api(base, 'GET', '/api/projects/demo/info');
      expect(auto.status).toBe(200);
      const info = auto.json.info;
      expect(info).toMatchObject({
        id: 'demo',
        name: 'demo-service',
        folder: 'projects/demo',
        language: 'zh-CN',
        descriptionSource: 'readme',
        descriptionFrom: 'README.md',
        baseBranch: 'main',
        stats: { requirements: 1, cards: 1 },
      });
      expect(info.description).toContain('订单导出服务');
      expect(info.description).toContain('第二行简介');
      expect(info.description).not.toContain('# Demo Service');
      expect(info.agentsDoc).toMatchObject({ exists: true, path: 'AGENTS.md' });
      expect(info.agentsDoc.size).toBeGreaterThan(0);
      expect(info.agentsDoc.updatedAt).toBeTruthy();
      expect(info.agentsDoc.content).toContain('核心层不做 I/O');
      expect(info.agentsDoc.excerpt).toContain('核心层不做 I/O');
      expect(['git-config', 'none']).toContain(info.pushAccountSource);
      if (info.pushAccountSource === 'none') expect(info.pushAccount).toBe('');
      // not a git repo → no git remote detected
      expect(info.isGitRepo).toBe(false);
      expect(info.gitUrlSource).toBe('none');
      expect(info.gitUrl).toBe('');

      // 2) config overrides: description / git_url / push_account / agents_doc
      fs.mkdirSync(path.join(proj, 'docs'), { recursive: true });
      fs.writeFileSync(path.join(proj, 'docs', 'AGENTS.md'), '# 自定义 AGENTS\n\n- 自定义规则\n', 'utf8');
      fs.writeFileSync(
        path.join(proj, '.gatelane', 'config.yaml'),
        projectConfig([
          'name: demo-service',
          'language: zh-CN',
          'description: 来自配置的项目简介',
          'git_url: https://git.example.com/team/demo.git',
          'push_account: bot <bot@example.com>',
          'agents_doc: docs/AGENTS.md',
        ]),
        'utf8',
      );
      const ov = await api(base, 'GET', '/api/projects/demo/info');
      expect(ov.status).toBe(200);
      expect(ov.json.info).toMatchObject({
        description: '来自配置的项目简介',
        descriptionSource: 'config',
        descriptionFrom: null,
        gitUrl: 'https://git.example.com/team/demo.git',
        gitUrlSource: 'config',
        pushAccount: 'bot <bot@example.com>',
        pushAccountSource: 'config',
      });
      expect(ov.json.info.agentsDoc).toMatchObject({ exists: true, path: 'docs/AGENTS.md' });
      expect(ov.json.info.agentsDoc.content).toContain('自定义规则');

      // 2b) edit project info via PUT: config updated (unrelated sections preserved), AGENTS doc content written
      fs.appendFileSync(path.join(proj, '.gatelane', 'config.yaml'), '\nwip:\n  in_progress: 2\n', 'utf8');
      const upd = await api(base, 'PUT', '/api/projects/demo/info', {
        name: 'demo-service-v2',
        description: '编辑后的项目简介',
        gitUrl: 'https://git.example.com/edited.git',
        gitUsername: 'deploy-bot',
        gitCredential: 'tok-secret-123',
        pushAccount: 'editor <editor@example.com>',
        agentsDocPath: 'docs/AGENTS.md',
        agentsContent: '# 更新后的 AGENTS\n\n- 新规则\n',
      });
      expect(upd.status).toBe(200);
      expect(upd.json.info).toMatchObject({
        name: 'demo-service-v2',
        description: '编辑后的项目简介',
        descriptionSource: 'config',
        gitUrl: 'https://git.example.com/edited.git',
        gitUrlSource: 'config',
        gitUsername: 'deploy-bot',
        gitCredentialSet: true,
        pushAccount: 'editor <editor@example.com>',
        pushAccountSource: 'config',
      });
      expect(JSON.stringify(upd.json)).not.toContain('tok-secret-123');
      expect(upd.json.info.agentsDoc).toMatchObject({ exists: true, path: 'docs/AGENTS.md' });
      expect(upd.json.info.agentsDoc.content).toContain('新规则');
      const cfgRawAfter = fs.readFileSync(path.join(proj, '.gatelane', 'config.yaml'), 'utf8');
      expect(cfgRawAfter).toContain('name: demo-service-v2');
      expect(cfgRawAfter).toContain('git_url: https://git.example.com/edited.git');
      expect(cfgRawAfter).toContain('git_username: deploy-bot');
      expect(cfgRawAfter).not.toContain('tok-secret-123');
      expect(cfgRawAfter).toContain('push_account: editor <editor@example.com>');
      expect(cfgRawAfter).toContain('agents_doc: docs/AGENTS.md');
      expect(cfgRawAfter).toContain('in_progress: 2');
      // password / access token is stored in workspace runtime credentials (never config.yaml / export)
      const credFile = JSON.parse(fs.readFileSync(path.join(ws, '.gatelane', 'runtime', 'git-credentials.json'), 'utf8'));
      expect(credFile.projects.demo.secret).toBe('tok-secret-123');
      // clearing credential works and config username remains editable
      const cleared = await api(base, 'PUT', '/api/projects/demo/info', { clearGitCredential: true, gitUsername: 'deploy-bot-2' });
      expect(cleared.status).toBe(200);
      expect(cleared.json.info).toMatchObject({ gitCredentialSet: false, gitCredentialUpdatedAt: null, gitUsername: 'deploy-bot-2' });
      expect(fs.readFileSync(path.join(proj, '.gatelane', 'config.yaml'), 'utf8')).toContain('git_username: deploy-bot-2');
      expect(fs.readFileSync(path.join(proj, 'docs', 'AGENTS.md'), 'utf8')).toContain('更新后的 AGENTS');
      const afterUpd = await api(base, 'GET', '/api/projects/demo/info');
      expect(afterUpd.json.info.name).toBe('demo-service-v2');
      // validation errors
      expect((await api(base, 'PUT', '/api/projects/demo/info', { name: '   ' })).status).toBe(422);
      const badDocPath = await api(base, 'PUT', '/api/projects/demo/info', { agentsDocPath: '../escape.md' });
      expect(badDocPath.status).toBe(422);
      expect(badDocPath.json.error).toContain('AGENTS 文档路径非法');
      const embeddedCreds = await api(base, 'PUT', '/api/projects/demo/info', { gitUrl: 'https://user:pass@github.com/acme/demo.git' });
      expect(embeddedCreds.status).toBe(422);
      expect(embeddedCreds.json.error).toContain('不能内嵌账号或密码');

      // 3) git repo detection: own repo remote origin + git config user
      await execa('git', ['init'], { cwd: proj });
      await execa('git', ['remote', 'add', 'origin', 'https://github.com/acme/demo-service.git'], { cwd: proj });
      await execa('git', ['config', 'user.name', 'pusher'], { cwd: proj });
      await execa('git', ['config', 'user.email', 'pusher@example.com'], { cwd: proj });
      fs.writeFileSync(path.join(proj, '.gatelane', 'config.yaml'), projectConfig(['name: demo-service', 'language: zh-CN']), 'utf8');
      const gitInfo = await api(base, 'GET', '/api/projects/demo/info');
      expect(gitInfo.status).toBe(200);
      expect(gitInfo.json.info).toMatchObject({
        isGitRepo: true,
        gitUrl: 'https://github.com/acme/demo-service.git',
        gitUrlSource: 'git-remote',
        pushAccount: 'pusher <pusher@example.com>',
        pushAccountSource: 'git-config',
        descriptionSource: 'readme',
      });
      expect(gitInfo.json.info.agentsDoc.path).toBe('AGENTS.md');
      // saving git info updates local remote origin to the configured address
      const synced = await api(base, 'PUT', '/api/projects/demo/info', { gitUrl: 'https://github.com/acme/synced.git' });
      expect(synced.status).toBe(200);
      const remoteAfter = await execa('git', ['remote', 'get-url', 'origin'], { cwd: proj });
      expect(remoteAfter.stdout.trim()).toBe('https://github.com/acme/synced.git');

      // 4) path escape via agents_doc is rejected safely
      fs.writeFileSync(path.join(proj, '.gatelane', 'config.yaml'), projectConfig(['name: demo-service', 'agents_doc: ../workspace.yaml']), 'utf8');
      const escaped = await api(base, 'GET', '/api/projects/demo/info');
      expect(escaped.status).toBe(200);
      expect(escaped.json.info.agentsDoc.exists).toBe(false);
      expect(escaped.json.info.agentsDoc.content).toBeNull();

      // unknown project → 404
      expect((await api(base, 'GET', '/api/projects/nope/info')).status).toBe(404);
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 60000);
});
