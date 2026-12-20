import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  DSH_TOOL_COMMANDS,
  PANEL_ROUTE,
  buildToolCommand,
  canStartAgent,
  createPanelRouteHandler,
  loadPanelPayload,
  mapHostEventToReport,
  normalizeBoardBase,
  parseEnvelope,
  registerPanelRoute,
  resolveBoardUrl,
  invokeTool,
} from '../../../packages/dsh-gatelane/src/index';
import { repoRoot } from '../../helpers/repo';
import { registerTools } from '../../../packages/dsh-gatelane/src/register';

describe('dsh-gatelane adapter: tool wrappers', () => {
  it('exposes spec/card/dag/dispatch/verify/gate/status/next/agent report tools', () => {
    for (const tool of ['gatelane_spec_check', 'gatelane_card_check', 'gatelane_dag_show', 'gatelane_dispatch', 'gatelane_verify', 'gatelane_gate_pr', 'gatelane_status', 'gatelane_next', 'gatelane_agent_report']) {
      expect(DSH_TOOL_COMMANDS[tool], tool).toBeDefined();
    }
    expect(buildToolCommand('gatelane_status')).toEqual(['status', '--json']);
    expect(buildToolCommand('gatelane_dispatch', { card: 'T2' })).toEqual(['dispatch', 'T2', '--json']);
    expect(buildToolCommand('gatelane_gate_pr', { card: 'T2' })).toEqual(['gate', 'pr', '--card', 'T2', '--json']);
    expect(buildToolCommand('gatelane_verify', { card: 'T2', args: ['--timeout', '30'] })).toEqual(['verify', 'T2', '--timeout', '30', '--json']);
    expect(buildToolCommand('nope')).toBeNull();
    expect(DSH_TOOL_COMMANDS.gatelane_agent_list).toEqual(['agent', 'list']);
    expect(buildToolCommand('gatelane_agent_list')).toEqual(['agent', 'list', '--json']);
    expect(buildToolCommand('gatelane_card_check', { card: 'T2' })).toEqual(['card', 'check', 'T2', '--json']);
    expect(buildToolCommand('gatelane_spec_check', { card: 'spec-x' })).toEqual(['spec', 'check', 'spec-x', '--json']);
    expect(
      buildToolCommand('gatelane_agent_report', { card: 'T2', args: ['--state', 'working', '--step', '编辑代码'] }),
    ).toEqual(['agent', 'report', '--card', 'T2', '--state', 'working', '--step', '编辑代码', '--json']);
  });

  it('invokeTool spawns gatelane --json and parses the envelope; errors are reported not thrown', async () => {
    const calls: string[][] = [];
    const ok = await invokeTool(async (args) => {
      calls.push(args);
      return { exitCode: 0, stdout: JSON.stringify({ ok: true, command: 'status', data: { counts: { ready: 1 } }, issues: [] }), stderr: '' };
    }, 'gatelane_status');
    expect(calls[0]).toEqual(['status', '--json']);
    expect(ok).toMatchObject({ ok: true, command: 'status', data: { counts: { ready: 1 } } });

    const badJson = await invokeTool(async () => ({ exitCode: 2, stdout: 'not json', stderr: 'boom' }), 'gatelane_next');
    expect(badJson.ok).toBe(false);
    expect((badJson as any).error).toContain('不是合法 JSON');

    const missing = await invokeTool(async () => {
      throw new Error('spawn gatelane ENOENT');
    }, 'gatelane_next');
    expect(missing.ok).toBe(false);
    expect((missing as any).error).toContain('无法执行 gatelane');

    const unknown = await invokeTool(async () => ({ exitCode: 0, stdout: '{}', stderr: '' }), 'gatelane_rm_rf');
    expect(unknown.ok).toBe(false);
  });
});

describe('dsh-gatelane adapter: host tool registration', () => {
  it('registers all tools and normalizes gatelane JSON envelopes', async () => {
    const defs: any[] = [];
    const ctx = { tools: { register(d: unknown) { defs.push(d); } } };
    const calls: string[][] = [];
    const names = registerTools(ctx as any, (o: any) => o, {
      cli: 'gatelane',
      run: async (argv) => {
        calls.push(argv);
        return { exitCode: 0, stdout: JSON.stringify({ ok: true, command: 'status', data: { ready: 1 }, issues: [] }), stderr: '' };
      },
    });
    expect(names).toHaveLength(12);
    expect(defs).toHaveLength(12);
    const status = defs.find((d) => d.name === 'gatelane_status');
    expect(status).toBeDefined();
    const out = await status.execute({ args: undefined }, {});
    expect(calls[0]).toEqual(['status', '--json']);
    expect(JSON.parse(out)).toEqual({ ok: true, command: 'status', data: { ready: 1 }, issues: [] });
    const report = defs.find((d) => d.name === 'gatelane_agent_report');
    await report.execute({ card: 'T2', args: ['--state', 'working'] }, {});
    expect(calls[1]).toEqual(['agent', 'report', '--card', 'T2', '--state', 'working', '--json']);
  });

  it('turns missing CLI / non-JSON output into a host error envelope', async () => {
    const defs: any[] = [];
    const ctx = { tools: { register(d: unknown) { defs.push(d); } } };
    registerTools(ctx as any, (o: any) => o, {
      run: async () => {
        throw new Error('spawn gatelane ENOENT');
      },
    });
    const next = defs.find((d) => d.name === 'gatelane_next');
    const out = JSON.parse(await next.execute({}, {}));
    expect(out.ok).toBe(false);
    expect(out.issues[0].rule).toBe('HOST');
    expect(out.issues[0].message).toContain('无法执行 gatelane');
    expect(out.issues[0].hint).toContain('GATELANE_CLI');

    const defs2: any[] = [];
    registerTools({ tools: { register(d: unknown) { defs2.push(d); } } } as any, (o: any) => o, {
      run: async () => ({ exitCode: 2, stdout: 'oops', stderr: 'bad args' }),
    });
    const out2 = JSON.parse(await defs2.find((d) => d.name === 'gatelane_status').execute({}, {}));
    expect(out2.ok).toBe(false);
    expect(out2.issues[0].message).toContain('不是合法 JSON');
  });
});

describe('dsh-gatelane adapter: lifecycle mapping & scheduler guard & UI url', () => {
  it('maps host events to claimed/working/testing/verifying/exited/blocked', () => {
    expect(mapHostEventToReport({ type: 'agent_start', card: 'T2', agent: 'claude' })).toEqual({ card: 'T2', agent: 'claude', state: 'claimed', step: '接收任务' });
    expect(mapHostEventToReport({ type: 'tool_call', card: 'T2', tool: 'write_file' })).toMatchObject({ card: 'T2', state: 'working' });
    expect(mapHostEventToReport({ type: 'tool_call', card: 'T2', tool: 'run_tests' })?.state).toBe('testing');
    expect(mapHostEventToReport({ type: 'tool_call', card: 'T2', tool: 'gatelane_verify' })?.state).toBe('verifying');
    expect(mapHostEventToReport({ type: 'agent_end', card: 'T2' })).toMatchObject({ card: 'T2', state: 'exited' });
    expect(mapHostEventToReport({ type: 'error', card: 'T2', detail: 'OOM' })).toMatchObject({ card: 'T2', state: 'blocked', note: 'OOM' });
    expect(mapHostEventToReport({ type: 'agent_start', card: '' })).toBeNull();
  });

  it('slot guard uses agents.max_total semantics', () => {
    expect(canStartAgent({ used: 2, total: 3 })).toEqual({ ok: true });
    expect(canStartAgent({ used: 3, total: 3 }).ok).toBe(false);
    expect(canStartAgent({ used: 3, total: 3 }).reason).toContain('槽位已满');
    expect(canStartAgent({ used: 0, total: 1 }, 2).ok).toBe(false);
    expect(canStartAgent({ used: 0, total: 3 }, 0).ok).toBe(false);
  });

  it('resolves board url from lock or config and reports liveness', () => {
    expect(resolveBoardUrl({ pid: 42, port: 5000 }, 4173, () => true)).toEqual({ url: 'http://127.0.0.1:5000', port: 5000, running: true, source: 'lock' });
    expect(resolveBoardUrl({ pid: 42, port: 5000 }, 4173, () => false)).toMatchObject({ running: false, source: 'lock' });
    expect(resolveBoardUrl(null, 4173, () => true)).toEqual({ url: 'http://127.0.0.1:4173', port: 4173, running: false, source: 'config' });
  });

  it('parseEnvelope rejects malformed input', () => {
    expect(parseEnvelope('nope')).toBeNull();
    expect(parseEnvelope('{"ok":"yes"}')).toBeNull();
    expect(parseEnvelope('{"ok":true,"data":{}}')?.ok).toBe(true);
  });

  it('root package.json does not pull dsh / Cordis into the core', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(Object.keys(deps).some((d) => /cordis|^dsh/i.test(d))).toBe(false);
    const pkgDsh = JSON.parse(fs.readFileSync(path.join(repoRoot, 'packages', 'dsh-gatelane', 'package.json'), 'utf8'));
    expect(Object.keys(pkgDsh.dependencies ?? {}).some((d) => /cordis|^dsh/i.test(d))).toBe(false);
  });
});

describe('dsh-gatelane adapter: native panel host bridge', () => {
  const boardData = (url: string): Record<string, unknown> => {
    if (url.endsWith('/api/workspace')) {
      return { name: 'demo', rootFolder: 'demo', projects: [{ id: 'proj-a', name: 'A' }, { id: 'proj-b', name: 'B' }] };
    }
    if (url.endsWith('/api/requirements')) return { requirements: [], counts: {}, total: 0 };
    if (url.endsWith('/api/bugs')) return { bugs: [], counts: {}, total: 0 };
    if (url.endsWith('/api/projects/proj-a/snapshot')) return { project: 'proj-a', cards: [] };
    if (url.endsWith('/api/projects/proj-b/snapshot')) return { project: 'proj-b', cards: [] };
    return { ok: false };
  };
  const okFetch = (urls: string[]) => async (url: string) => {
    urls.push(url);
    if (url.includes('/api/projects/unknown/')) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => boardData(url) };
  };

  it('accepts only bare loopback board origins', () => {
    expect(normalizeBoardBase('http://127.0.0.1:4173')).toBe('http://127.0.0.1:4173');
    expect(normalizeBoardBase('http://localhost:4173/')).toBe('http://localhost:4173');
    expect(normalizeBoardBase('https://[::1]:4173')).toBe('https://[::1]:4173');
    expect(normalizeBoardBase('http://evil.example.com:4173')).toBeNull();
    expect(normalizeBoardBase('ftp://127.0.0.1:4173')).toBeNull();
    expect(normalizeBoardBase('http://127.0.0.1:4173/prefix')).toBeNull();
    expect(normalizeBoardBase('http://user:pass@127.0.0.1:4173')).toBeNull();
    expect(normalizeBoardBase('')).toBeNull();
    expect(normalizeBoardBase(null)).toBeNull();
  });

  it('loads workspace + requirements + bugs and the selected project snapshot', async () => {
    const urls: string[] = [];
    const payload = await loadPanelPayload('http://127.0.0.1:4173', undefined, { fetchImpl: okFetch(urls) });
    expect(payload.ok).toBe(true);
    expect(payload.base).toBe('http://127.0.0.1:4173');
    expect(payload.projectId).toBe('proj-a');
    expect(payload.snapshot).toMatchObject({ project: 'proj-a' });
    expect(urls).toContain('http://127.0.0.1:4173/api/projects/proj-a/snapshot');

    const urls2: string[] = [];
    const payload2 = await loadPanelPayload('http://localhost:4173', 'proj-b', { fetchImpl: okFetch(urls2) });
    expect(payload2.projectId).toBe('proj-b');
    expect(payload2.snapshot).toMatchObject({ project: 'proj-b' });

    // Unknown/stale project falls back to the first known project.
    const urls3: string[] = [];
    const payload3 = await loadPanelPayload('http://127.0.0.1:4173', 'unknown', { fetchImpl: okFetch(urls3) });
    expect(payload3.projectId).toBe('proj-a');
  });

  it('reports unreachable board and snapshot failures without throwing on snapshot', async () => {
    await expect(
      loadPanelPayload('http://127.0.0.1:4173', undefined, {
        fetchImpl: async () => {
          throw new Error('connect ECONNREFUSED');
        },
      }),
    ).rejects.toThrow('无法连接看板服务');

    const payload = await loadPanelPayload('http://127.0.0.1:4173', 'proj-b', {
      fetchImpl: async (url) => {
        if (url.includes('/snapshot')) return { ok: false, status: 500, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => boardData(url) };
      },
    });
    expect(payload.snapshot).toBeNull();
    expect(payload.snapshotError).toContain('HTTP 500');
  });

  it('exposes GET /api/gatelane/panel and validates the base parameter', async () => {
    const urls: string[] = [];
    const handler = createPanelRouteHandler({ fetchImpl: okFetch(urls) });
    const ok = await handler(
      new Request('http://dsh.internal/api/gatelane/panel?base=http%3A%2F%2F127.0.0.1%3A4173&project=proj-b'),
    );
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.projectId).toBe('proj-b');
    expect(ok.headers.get('cache-control')).toBe('no-store');

    const bad = await handler(
      new Request('http://dsh.internal/api/gatelane/panel?base=http%3A%2F%2Fevil.example.com'),
    );
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as any).error).toContain('本机回环地址');

    const failed = await createPanelRouteHandler({
      fetchImpl: async () => {
        throw new Error('fetch failed');
      },
    })(new Request('http://dsh.internal/api/gatelane/panel'));
    expect(failed.status).toBe(502);
    expect(((await failed.json()) as any).ok).toBe(false);
  });

  it('registers the panel exact Fetch route on the DSH connection', async () => {
    const routes: any[] = [];
    const ctx = {
      connection: {
        fetch: {
          register(route: any) {
            routes.push(route);
          },
        },
      },
    };
    expect(registerPanelRoute(ctx, { fetchImpl: okFetch([]) })).toBe(true);
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe(PANEL_ROUTE);
    expect(routes[0].methods).toEqual(['GET']);
    expect(routes[0].requestBody).toBe('buffered');
    const res = await routes[0].fetch(new Request('http://dsh.internal/api/gatelane/panel'));
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).ok).toBe(true);

    expect(registerPanelRoute({})).toBe(false);
    expect(
      registerPanelRoute({
        get(name: string) {
          return name === 'connection'
            ? {
                fetch: {
                  register(route: any) {
                    routes.push(route);
                  },
                },
              }
            : undefined;
        },
      }),
    ).toBe(true);
    expect(routes).toHaveLength(2);
  });
});
