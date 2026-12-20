import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { makeFixtureRepo, cleanupDir, runCli } from '../helpers/repo';
import { createBoardServer, type BoardServerHandle } from '../../src/board/server/server';

function makeStaticDir(root: string): string {
  const dir = path.join(root, 'static-stub');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>', 'utf8');
  return dir;
}

const BOARD_HEADERS = { 'Content-Type': 'application/json', 'X-Gatelane-Board': '1' };

async function api(base: string, method: string, p: string, body?: unknown, headers: Record<string, string> = BOARD_HEADERS) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: method === 'GET' ? undefined : headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json, headers: res.headers };
}

function rawRequest(port: number, method: string, p: string, headers: Record<string, string>, body = ''): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...headers, ...(body ? { 'Content-Length': String(Buffer.byteLength(body)) } : {}) } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function openSse(port: number): { chunks: string[]; close: () => void; waitFor: (pred: (text: string) => boolean, timeoutMs?: number) => Promise<string> } {
  const chunks: string[] = [];
  const req = http.get({ host: '127.0.0.1', port, path: '/api/stream', headers: { Accept: 'text/event-stream' } }, (res) => {
    res.setEncoding('utf8');
    res.on('data', (c: string) => chunks.push(c));
  });
  req.on('error', () => {});
  return {
    chunks,
    close: () => req.destroy(),
    waitFor(pred, timeoutMs = 5000) {
      return new Promise((resolve, reject) => {
        const started = Date.now();
        const timer = setInterval(() => {
          const text = chunks.join('');
          if (pred(text)) {
            clearInterval(timer);
            resolve(text);
          } else if (Date.now() - started > timeoutMs) {
            clearInterval(timer);
            reject(new Error(`SSE wait timeout; got: ${text.slice(0, 200)}`));
          }
        }, 30);
      });
    },
  };
}

describe('integration: board server API', () => {
  it('snapshot / validate / save / layout / card detail / SSE / security / lock', async () => {
    const dir = makeFixtureRepo();
    const staticDir = makeStaticDir(dir);
    let server: BoardServerHandle | null = null;
    let sse: ReturnType<typeof openSse> | null = null;
    try {
      server = await createBoardServer({ root: dir, port: 0, host: '127.0.0.1', staticDir, ttlCheckMs: 100, debounceMs: 25, ignoreLock: true });
      const base = `http://127.0.0.1:${server.port}`;

      // 1. snapshot
      const snap = await api(base, 'GET', '/api/snapshot');
      expect(snap.status).toBe(200);
      expect(snap.headers.get('access-control-allow-origin')).toBeNull();
      expect(snap.json.project).toBe('order-service');
      expect(snap.json.cards).toHaveLength(6);
      expect(snap.json.counts.slots.total).toBe(3);
      expect(snap.json.counts.workingAgents).toBe(0);
      expect(snap.json.dag.waves).toHaveLength(4);
      expect(snap.json.dag.criticalPath).toEqual(['T1', 'T2', 'T4', 'T6']);
      expect(snap.json.seq).toBeGreaterThan(0);
      const t2 = snap.json.cards.find((c: any) => c.id === 'T2');
      expect(t2).toMatchObject({ wave: 2, critical: true, locked: false });
      expect(t2.cardHash).toMatch(/^[0-9a-f]{64}$/);
      expect(Array.isArray(snap.json.events)).toBe(true);

      // static index
      const idx = await fetch(`${base}/`);
      expect(idx.status).toBe(200);
      expect(await idx.text()).toContain('<div id="root">');

      // 2. validate: cycle → ok false with D001, nothing written
      const cycle = await api(base, 'POST', '/api/dag/validate', { deps: { T2: ['T1', 'T3'], T3: ['T1', 'T2'] } });
      expect(cycle.status).toBe(200);
      expect(cycle.json.ok).toBe(false);
      expect(cycle.json.issues.some((i: any) => i.rule === 'D001' && i.level === 'error')).toBe(true);
      const badShape = await api(base, 'POST', '/api/dag/validate', { deps: [1, 2] });
      expect(badShape.status).toBe(400);

      // 3. valid save: T4 depends_on T2 → T3
      const hashes = Object.fromEntries(snap.json.cards.map((c: any) => [c.id, c.cardHash]));
      const t4Path = path.join(dir, '.gatelane', 'cards', 'T4-order-export-permission.md');
      const t4Before = fs.readFileSync(t4Path, 'utf8');
      const save = await api(base, 'PUT', '/api/dag', { baseHashes: { T4: hashes.T4 }, deps: { T4: ['T3'] } });
      expect(save.status).toBe(200);
      expect(save.json.ok).toBe(true);
      expect(save.json.added).toEqual([['T3', 'T4']]);
      expect(save.json.removed).toEqual([['T2', 'T4']]);
      const t4After = fs.readFileSync(t4Path, 'utf8');
      expect(t4After).toMatch(/depends_on:\n\s*- T3/);
      expect(t4After).toContain('## 目标与背景');
      expect(t4Before).toContain('## 目标与背景');
      expect(t4Before).toContain('## 边界与失败路径');
      expect(t4After).toContain('## 边界与失败路径');
      const eventsText = fs.readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8');
      expect(eventsText).toContain('dag_edited');
      expect(eventsText).toContain('T3→T4');
      expect(save.json.snapshot.cards.find((c: any) => c.id === 'T4').wave).toBe(3);

      // 4. 409 optimistic lock: stale base hash → nothing written
      const snap2 = (await api(base, 'GET', '/api/snapshot')).json;
      const hashes2 = Object.fromEntries(snap2.cards.map((c: any) => [c.id, c.cardHash]));
      const t3Path = path.join(dir, '.gatelane', 'cards', 'T3-order-export-frontend.md');
      const t3Before = fs.readFileSync(t3Path, 'utf8');
      const conflict = await api(base, 'PUT', '/api/dag', { baseHashes: { T3: 'deadbeef' }, deps: { T3: ['T1'] } });
      expect(conflict.status).toBe(409);
      expect(fs.readFileSync(t3Path, 'utf8')).toBe(t3Before);
      const missingBase = await api(base, 'PUT', '/api/dag', { baseHashes: {}, deps: { T3: ['T1'] } });
      expect(missingBase.status).toBe(409);

      // 5. 422 candidate error: self dependency / cycle
      const self = await api(base, 'PUT', '/api/dag', { baseHashes: { T4: hashes2.T4 }, deps: { T4: ['T4'] } });
      expect(self.status).toBe(422);
      expect(self.json.issues.some((i: any) => i.level === 'error')).toBe(true);
      expect(fs.readFileSync(t4Path, 'utf8')).toBe(t4After);

      // 6. 403 locked card (in_progress)
      const t2Path = path.join(dir, '.gatelane', 'cards', 'T2-order-export-backend.md');
      fs.writeFileSync(t2Path, fs.readFileSync(t2Path, 'utf8').replace('status: ready', 'status: in_progress'), 'utf8');
      const snap3 = (await api(base, 'GET', '/api/snapshot')).json;
      const hashes3 = Object.fromEntries(snap3.cards.map((c: any) => [c.id, c.cardHash]));
      expect(snap3.cards.find((c: any) => c.id === 'T2').locked).toBe(true);
      const locked = await api(base, 'PUT', '/api/dag', { baseHashes: { T2: hashes3.T2 }, deps: { T2: ['T1'] } });
      expect(locked.status).toBe(403);
      expect(locked.json.error).toContain('已锁定');

      // 7. 400 malformed requests
      const noBase = await api(base, 'PUT', '/api/dag', { deps: {} });
      expect(noBase.status).toBe(400);
      const badJson = await api(base, 'PUT', '/api/dag', 'not-json');
      expect(badJson.status).toBe(400);

      // 8. layout isolated from cards & events
      const eventsBeforeLayout = fs.readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8').length;
      const layout = await api(base, 'PUT', '/api/dag/layout', { positions: { T1: { x: 10, y: 20 }, T2: { x: 300, y: 40 } }, viewport: { x: 0, y: 0, zoom: 1 } });
      expect(layout.status).toBe(200);
      const layoutFile = path.join(dir, '.gatelane', 'generated', 'board', 'layout.yaml');
      expect(fs.existsSync(layoutFile)).toBe(true);
      expect(fs.readFileSync(layoutFile, 'utf8')).toContain('T1:');
      expect(fs.readFileSync(t2Path, 'utf8')).toContain('status: in_progress');
      expect(fs.readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8').length).toBe(eventsBeforeLayout);
      const gotLayout = await api(base, 'GET', '/api/dag/layout');
      expect(gotLayout.json.positions.T1).toEqual({ x: 10, y: 20 });
      const badLayout = await api(base, 'PUT', '/api/dag/layout', { positions: { T1: { x: 'a', y: 1 } } });
      expect(badLayout.status).toBe(400);

      // 9. card detail
      const detail = await api(base, 'GET', '/api/cards/T2');
      expect(detail.status).toBe(200);
      expect(detail.json.id).toBe('T2');
      expect(detail.json.acceptance).toHaveLength(5);
      expect(detail.json.body).toContain('目标与背景');
      expect(Array.isArray(detail.json.checkIssues)).toBe(true);
      const notFound = await api(base, 'GET', '/api/cards/NOPE');
      expect(notFound.status).toBe(404);

      // 10. security: non-loopback Host, missing header, cross-origin, same-origin accepted
      const evilHost = await rawRequest(server.port, 'GET', '/api/snapshot', { Host: 'evil.example.com' });
      expect(evilHost.status).toBe(403);
      const noHeader = await rawRequest(server.port, 'PUT', '/api/dag', { Host: `127.0.0.1:${server.port}`, 'Content-Type': 'application/json' }, '{"baseHashes":{},"deps":{}}');
      expect(noHeader.status).toBe(403);
      const badOrigin = await rawRequest(
        server.port,
        'PUT',
        '/api/dag',
        { Host: `127.0.0.1:${server.port}`, 'Content-Type': 'application/json', 'X-Gatelane-Board': '1', Origin: 'http://evil.example.com' },
        '{"baseHashes":{},"deps":{}}',
      );
      expect(badOrigin.status).toBe(403);
      const sameOrigin = await rawRequest(
        server.port,
        'PUT',
        '/api/dag/layout',
        { Host: `127.0.0.1:${server.port}`, 'Content-Type': 'application/json', 'X-Gatelane-Board': '1', Origin: `http://127.0.0.1:${server.port}` },
        '{"positions":{"T3":{"x":1,"y":2}}}',
      );
      expect(sameOrigin.status).toBe(200);
      expect(sameOrigin.headers['access-control-allow-origin']).toBeUndefined();
      const wrongCt = await rawRequest(
        server.port,
        'PUT',
        '/api/dag/layout',
        { Host: `127.0.0.1:${server.port}`, 'Content-Type': 'text/plain', 'X-Gatelane-Board': '1' },
        '{}',
      );
      expect(wrongCt.status).toBe(403);

      // 11. SSE: initial snapshot frame, then push after runtime file change
      sse = openSse(server.port);
      const first = await sse.waitFor((t) => t.includes('event: snapshot'));
      expect(first).toContain('"project":"order-service"');
      const seqBefore = Math.max(...(first.match(/"seq":\d+/g) ?? ['"seq":0']).map((s) => Number(s.split(':')[1])));
      const nowIso = new Date().toISOString();
      fs.writeFileSync(
        path.join(dir, '.gatelane', 'runtime', 'agents', 'T2.json'),
        JSON.stringify({ card: 'T2', agent: 'claude', state: 'working', step: '实现 AC1', started_at: nowIso, heartbeat_at: nowIso }),
        'utf8',
      );
      const pushed = await sse.waitFor((t) => t.includes('"workingAgents":1') && t.includes('实现 AC1'));
      const seqs = (pushed.match(/"seq":\d+/g) ?? []).map((s) => Number(s.split(':')[1]));
      expect(Math.max(...seqs)).toBeGreaterThan(seqBefore);
      sse.close();
      sse = null;

      // 12. lock reuse: second server on same root sees the live instance
      const second = await createBoardServer({ root: dir, port: 0, host: '127.0.0.1', staticDir });
      expect(second.reused).toBe(true);
      expect(second.url).toBe(base);
      await second.close();
      expect(fs.existsSync(path.join(dir, '.gatelane', 'runtime', 'board.lock'))).toBe(true);

      await server.close();
      server = null;
      expect(fs.existsSync(path.join(dir, '.gatelane', 'runtime', 'board.lock'))).toBe(false);

      // 13. non-loopback --host is refused via CLI (exit 2)
      const badHost = runCli(dir, ['board', '--host', '0.0.0.0', '--no-open']);
      expect(badHost.status).toBe(2);
    } finally {
      if (sse) sse.close();
      if (server) await server.close().catch(() => {});
      cleanupDir(dir);
    }
  }, 60000);

  it('falls back to the next port when the requested port is occupied', async () => {
    const dir = makeFixtureRepo();
    const staticDir = makeStaticDir(dir);
    const blocker = net.createServer();
    const busyPort: number = await new Promise((resolve) => {
      blocker.listen(0, '127.0.0.1', () => {
        const addr = blocker.address();
        resolve(typeof addr === 'object' && addr ? addr.port : 0);
      });
    });
    let handle: BoardServerHandle | null = null;
    try {
      handle = await createBoardServer({ root: dir, port: busyPort, host: '127.0.0.1', staticDir, ignoreLock: true });
      expect(handle.port).toBeGreaterThan(busyPort);
      expect(handle.port).toBeLessThanOrEqual(busyPort + 10);
      const r = await fetch(`http://127.0.0.1:${handle.port}/api/snapshot`);
      expect(r.status).toBe(200);
    } finally {
      if (handle) await handle.close().catch(() => {});
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
      cleanupDir(dir);
    }
  }, 30000);
});
