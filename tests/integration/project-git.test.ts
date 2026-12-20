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

describe('integration: project git remote test / pull / push', () => {
  it('syncs origin, tests connectivity, pushes and pulls code, and reports non-git projects', async () => {
    const ws = await makeTempDir('gl-pgit-');
    let server: BoardServerHandle | null = null;
    try {
      fs.mkdirSync(path.join(ws, '.gatelane'), { recursive: true });
      fs.writeFileSync(
        path.join(ws, '.gatelane', 'workspace.yaml'),
        ['version: 1', 'name: Git 测试工作台', 'projects_root: ["projects"]', 'include_self: false', 'ai:', '  command: ""', '  timeout_seconds: 30', ''].join('\n'),
        'utf8',
      );
      const bare = path.join(ws, 'remote.git');
      await execa('git', ['init', '--bare', bare]);
      await execa('git', ['symbolic-ref', 'HEAD', 'refs/heads/main'], { cwd: bare });

      const proj = path.join(ws, 'projects', 'demo');
      fs.mkdirSync(path.join(proj, '.gatelane'), { recursive: true });
      fs.writeFileSync(path.join(proj, '.gatelane', 'config.yaml'), ['version: 1', 'project:', '  name: demo-service', '  language: zh-CN', ''].join('\n'), 'utf8');
      fs.writeFileSync(path.join(proj, 'README.md'), '# demo\n', 'utf8');
      await execa('git', ['init', '-b', 'main'], { cwd: proj });
      await execa('git', ['config', 'user.name', 'tester'], { cwd: proj });
      await execa('git', ['config', 'user.email', 'tester@example.com'], { cwd: proj });
      await execa('git', ['add', '-A'], { cwd: proj });
      await execa('git', ['commit', '-m', 'init'], { cwd: proj });

      const norepo = path.join(ws, 'projects', 'norepo');
      fs.mkdirSync(path.join(norepo, '.gatelane'), { recursive: true });
      fs.writeFileSync(path.join(norepo, '.gatelane', 'config.yaml'), ['version: 1', 'project:', '  name: no-repo', '  language: zh-CN', ''].join('\n'), 'utf8');

      const staticDir = path.join(ws, 'static-stub');
      fs.mkdirSync(staticDir, { recursive: true });
      fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><html><body></body></html>', 'utf8');
      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true, debounceMs: 25, ttlCheckMs: 100, scheduleTickMs: 0 });
      const base = `http://127.0.0.1:${server.port}`;

      // no remote configured yet → clear validation error
      const noUrl = await api(base, 'POST', '/api/projects/demo/git/test', {});
      expect(noUrl.status).toBe(422);
      expect(noUrl.json.error).toContain('尚未配置 Git 仓库地址');

      // save git url → config saved + local origin synced
      const saved = await api(base, 'PUT', '/api/projects/demo/info', { gitUrl: bare, gitUsername: 'tester', gitCredential: 'local-secret-should-not-leak' });
      expect(saved.status).toBe(200);
      expect(saved.json.info).toMatchObject({ gitUrl: bare, gitUrlSource: 'config', gitUsername: 'tester', gitCredentialSet: true });
      expect(JSON.stringify(saved.json)).not.toContain('local-secret-should-not-leak');
      const origin = await execa('git', ['remote', 'get-url', 'origin'], { cwd: proj });
      expect(origin.stdout.trim()).toBe(bare);

      // test connectivity
      const tested = await api(base, 'POST', '/api/projects/demo/git/test', {});
      expect(tested.status).toBe(200);
      expect(tested.json.ok).toBe(true);
      expect(tested.json.message).toContain('连接成功');

      // push commits to remote
      const pushed = await api(base, 'POST', '/api/projects/demo/git/push', {});
      expect(pushed.status).toBe(200);
      expect(pushed.json).toMatchObject({ ok: true, branch: 'main' });
      const remoteHead = await execa('git', ['--git-dir', bare, 'rev-parse', 'main']);
      expect(remoteHead.stdout.trim()).toHaveLength(40);

      // another clone pushes a new file → GateLane pull brings it into the project
      const clone2 = path.join(ws, 'clone2');
      await execa('git', ['clone', bare, clone2]);
      await execa('git', ['config', 'user.name', 'tester'], { cwd: clone2 });
      await execa('git', ['config', 'user.email', 'tester@example.com'], { cwd: clone2 });
      fs.writeFileSync(path.join(clone2, 'from-remote.txt'), 'pulled content\n', 'utf8');
      await execa('git', ['add', '-A'], { cwd: clone2 });
      await execa('git', ['commit', '-m', 'remote change'], { cwd: clone2 });
      await execa('git', ['push', 'origin', 'main'], { cwd: clone2 });

      const pulled = await api(base, 'POST', '/api/projects/demo/git/pull', {});
      expect(pulled.status).toBe(200);
      expect(pulled.json).toMatchObject({ ok: true, branch: 'main' });
      expect(fs.readFileSync(path.join(proj, 'from-remote.txt'), 'utf8')).toContain('pulled content');

      // non-git project: saving git url works (connectivity test ok) but pull/push explains how to fix
      const nsaved = await api(base, 'PUT', '/api/projects/norepo/info', { gitUrl: bare });
      expect(nsaved.status).toBe(200);
      const npull = await api(base, 'POST', '/api/projects/norepo/git/pull', {});
      expect(npull.status).toBe(422);
      expect(npull.json.error).toContain('不是 Git 仓库');
      expect(npull.json.hint).toContain('git init');
      const npush = await api(base, 'POST', '/api/projects/norepo/git/push', {});
      expect(npush.status).toBe(422);
      expect(npush.json.error).toContain('不是 Git 仓库');
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 90000);
});
