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

describe('integration: requirement DDL (deadline)', () => {
  it('sets, updates and clears the DDL from any status via the board API and persists it to frontmatter', async () => {
    const ws = await makeTempDir('gl-ddl-');
    let server: BoardServerHandle | null = null;
    try {
      fs.mkdirSync(path.join(ws, '.gatelane'), { recursive: true });
      fs.writeFileSync(
        path.join(ws, '.gatelane', 'workspace.yaml'),
        ['version: 1', 'name: DDL 测试工作台', 'projects_root: ["projects"]', 'include_self: false', 'ai:', '  command: ""', '  timeout_seconds: 30', ''].join('\n'),
        'utf8',
      );
      const proj = path.join(ws, 'projects', 'demo');
      fs.mkdirSync(path.join(proj, '.gatelane', 'cards'), { recursive: true });
      fs.writeFileSync(path.join(proj, '.gatelane', 'config.yaml'), 'version: 1\nproject:\n  name: demo-service\n  language: zh-CN\n', 'utf8');
      const staticDir = path.join(ws, 'static-stub');
      fs.mkdirSync(staticDir, { recursive: true });
      fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>', 'utf8');

      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true, debounceMs: 25, ttlCheckMs: 100, scheduleTickMs: 0 });
      const base = `http://127.0.0.1:${server.port}`;

      const created = await api(base, 'POST', '/api/requirements', { title: 'DDL 测试需求', project: 'demo', content: '# DDL 测试需求\n\n正文' });
      expect(created.status).toBe(200);
      const id = (created.json.id ?? created.json.detail?.id) as string;
      expect(id).toBeTruthy();
      expect(created.json.detail?.ddl ?? created.json.ddl ?? null).toBeNull();

      // 1) set with date + time
      const set1 = await api(base, 'PUT', `/api/requirements/${id}/ddl`, { ddl: '2026-12-31T18:00' });
      expect(set1.status).toBe(200);
      expect(set1.json.ok).toBe(true);
      expect(set1.json.ddl).toBe('2026-12-31 18:00');
      expect(set1.json.detail.ddl).toBe('2026-12-31 18:00');

      const reqFile = path.join(ws, '.gatelane', 'requirements', id, 'requirement.md');
      expect(fs.readFileSync(reqFile, 'utf8')).toMatch(/ddl: ['"]?2026-12-31 18:00['"]?/);

      // list summary carries the DDL too
      const list = await api(base, 'GET', '/api/requirements');
      expect(list.status).toBe(200);
      const row = list.json.requirements.find((r: any) => r.id === id);
      expect(row.ddl).toBe('2026-12-31 18:00');

      // 2) invalid values are rejected and do not overwrite the stored DDL
      const bad = await api(base, 'PUT', `/api/requirements/${id}/ddl`, { ddl: '2026-02-30' });
      expect(bad.status).toBe(422);
      expect(bad.json.ok).toBe(false);
      expect(String(bad.json.error)).toContain('DDL');
      const still = await api(base, 'GET', `/api/requirements/${id}`);
      expect(still.json.ddl).toBe('2026-12-31 18:00');

      // 3) update to a date-only value
      const set2 = await api(base, 'PUT', `/api/requirements/${id}/ddl`, { ddl: '2027-01-15' });
      expect(set2.status).toBe(200);
      expect(set2.json.ddl).toBe('2027-01-15');

      // 4) clear with null
      const cleared = await api(base, 'PUT', `/api/requirements/${id}/ddl`, { ddl: null });
      expect(cleared.status).toBe(200);
      expect(cleared.json.ddl).toBeNull();
      expect(cleared.json.detail.ddl).toBeNull();
      expect(fs.readFileSync(reqFile, 'utf8')).not.toMatch(/^ddl:/m);

      // 5) missing payload key → 400, unknown requirement → 404
      const missing = await api(base, 'PUT', `/api/requirements/${id}/ddl`, {});
      expect(missing.status).toBe(400);
      const notFound = await api(base, 'PUT', '/api/requirements/req-9999/ddl', { ddl: '2027-01-01' });
      expect(notFound.status).toBe(404);
    } finally {
      if (server) await server.close();
      await cleanupDir(ws);
    }
  });
});
