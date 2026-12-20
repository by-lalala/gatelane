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

describe('integration: cockpit telemetry API', () => {
  it('aggregates projects, requirements, cards, agents, tokens, DAGs and 30 days of daily execution history', async () => {
    const ws = await makeTempDir('gl-cockpit-');
    let server: BoardServerHandle | null = null;
    try {
      fs.mkdirSync(path.join(ws, '.gatelane'), { recursive: true });
      fs.writeFileSync(
        path.join(ws, '.gatelane', 'workspace.yaml'),
        ['version: 1', 'name: 驾驶舱测试工作台', 'projects_root: ["projects"]', 'include_self: false', 'ai:', '  command: ""', '  timeout_seconds: 30', ''].join('\n'),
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

      const created = await api(base, 'POST', '/api/requirements', { title: '驾驶舱测试需求', project: 'demo', content: '# 驾驶舱测试需求\n\n正文' });
      expect(created.status).toBe(200);
      const id = (created.json.id ?? created.json.detail?.id) as string;
      const ddl = await api(base, 'PUT', `/api/requirements/${id}/ddl`, { ddl: '2099-12-31' });
      expect(ddl.status).toBe(200);

      const res = await api(base, 'GET', '/api/cockpit');
      expect(res.status).toBe(200);
      const c = res.json;
      expect(c.name).toBe('驾驶舱测试工作台');
      expect(c.projects).toHaveLength(1);
      expect(c.projects[0]).toMatchObject({ id: 'demo', name: 'demo-service', cardsTotal: 0, tokensUsed: 0 });
      expect(c.requirements).toMatchObject({ total: 1, active: 1, completed: 0, ddlOverdue: 0, ddlSoon: 0 });
      expect(c.requirements.byStatus.draft).toBe(1);
      expect(c.requirements.activeList[0]).toMatchObject({ id, ddl: '2099-12-31' });
      expect(c.cards).toMatchObject({ total: 0, done: 0, percent: 0 });
      expect(c.agents).toMatchObject({ total: 0, working: 0, slotsUsed: 0 });
      expect(c.tokens.byRole.length).toBeGreaterThanOrEqual(4);
      expect(typeof c.tokens.used).toBe('number');
      expect(c.dags.requirement.total).toBe(0);
      expect(c.dags.named.total).toBe(0);
      expect(c.dagErrors).toBeUndefined();
      expect(c.dags.errors).toBe(0);

      // 30 days of continuous daily points; today contains the requirement + ddl events
      expect(c.daily.items).toHaveLength(30);
      expect(c.daily.days).toBe(30);
      const today = String(c.generatedAt).slice(0, 10);
      const todayPoint = c.daily.items.find((d: any) => d.date === today);
      expect(todayPoint).toBeTruthy();
      expect(todayPoint.events).toBeGreaterThanOrEqual(2);
      expect(todayPoint.requirementsCreated).toBe(1);
      // every day point carries the full metric shape
      for (const key of ['events', 'cardMoves', 'cardsDone', 'requirementsCreated', 'agentActivities', 'tokens', 'gates']) {
        expect(typeof c.daily.items[0][key]).toBe('number');
      }
    } finally {
      if (server) await server.close();
      await cleanupDir(ws);
    }
  });
});
