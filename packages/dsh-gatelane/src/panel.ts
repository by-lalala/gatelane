/**
 * Host-side bridge for the native DSH panel.
 *
 * The browser half renders GateLane natively inside the DSH shell. GateLane's
 * own board server deliberately emits no CORS headers, so the panel never
 * calls it directly: the host plugin registers one exact Fetch route on the
 * DSH connection (`GET /api/gatelane/panel`) and proxies the loopback board
 * JSON through Node. Only loopback board origins are accepted.
 */

export const DEFAULT_BOARD_URL = 'http://127.0.0.1:4173';
export const PANEL_ROUTE = '/api/gatelane/panel';

const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '::1', '[::1]'];

export interface JsonResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type FetchJson = (url: string, init?: { signal?: AbortSignal }) => Promise<JsonResponseLike>;

export interface PanelDeps {
  fetchImpl?: FetchJson;
  timeoutMs?: number;
}

export interface PanelPayload {
  ok: true;
  base: string;
  projectId: string | null;
  workspace: unknown;
  requirements: unknown;
  bugs: unknown;
  snapshot: unknown | null;
  snapshotError?: string;
}

/**
 * Accept only a bare loopback HTTP(S) origin. The client stores this value in
 * localStorage, so the host route validates it again before proxying.
 */
export function normalizeBoardBase(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.includes(host)) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== '/' && url.pathname !== '') return null;
  return `${url.protocol}//${url.host}`;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function fetchJsonWithTimeout(
  fetchImpl: FetchJson,
  url: string,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (error) {
    if (controller.signal.aborted) throw new Error(`请求超时（${timeoutMs}ms）`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function defaultFetchJson(): FetchJson {
  return (url, init) => fetch(url, init);
}

/**
 * Gather everything the native panel needs from the local GateLane board:
 * workspace totals, requirements, bugs and the selected project snapshot.
 */
export async function loadPanelPayload(
  base: string,
  projectId: string | undefined,
  deps: PanelDeps = {},
): Promise<PanelPayload> {
  const normalized = normalizeBoardBase(base);
  if (!normalized) throw new Error('看板地址必须是本机回环地址，例如 http://127.0.0.1:4173');
  const fetchImpl = deps.fetchImpl ?? defaultFetchJson();
  const timeoutMs = deps.timeoutMs ?? 4000;

  let workspace: any;
  let requirements: unknown;
  let bugs: unknown;
  try {
    const [ws, reqs, bugList] = await Promise.all([
      fetchJsonWithTimeout(fetchImpl, `${normalized}/api/workspace`, timeoutMs),
      fetchJsonWithTimeout(fetchImpl, `${normalized}/api/requirements`, timeoutMs),
      fetchJsonWithTimeout(fetchImpl, `${normalized}/api/bugs`, timeoutMs),
    ]);
    workspace = ws;
    requirements = reqs;
    bugs = bugList;
  } catch (error) {
    throw new Error(`无法连接看板服务（${normalized}）：${errorMessage(error)}`);
  }

  const projects: Array<{ id?: unknown }> = Array.isArray(workspace?.projects) ? workspace.projects : [];
  const requested = typeof projectId === 'string' && projectId.trim() ? projectId.trim() : '';
  const known = projects.some((p) => p && String(p.id) === requested);
  const target = known
    ? requested
    : projects.length > 0 && typeof projects[0]?.id === 'string'
      ? projects[0].id
      : requested || null;

  let snapshot: unknown = null;
  let snapshotError: string | undefined;
  if (target) {
    try {
      snapshot = await fetchJsonWithTimeout(
        fetchImpl,
        `${normalized}/api/projects/${encodeURIComponent(target)}/snapshot`,
        timeoutMs,
      );
    } catch (error) {
      snapshotError = errorMessage(error);
    }
  } else {
    try {
      snapshot = await fetchJsonWithTimeout(fetchImpl, `${normalized}/api/snapshot`, timeoutMs);
    } catch {
      // Legacy single-project endpoint is optional when the workspace has no projects.
    }
  }

  return {
    ok: true,
    base: normalized,
    projectId: target,
    workspace,
    requirements,
    bugs,
    snapshot,
    ...(snapshotError ? { snapshotError } : {}),
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export function createPanelRouteHandler(deps: PanelDeps = {}): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    try {
      const url = new URL(request.url);
      const rawBase = url.searchParams.get('base');
      const base = rawBase ? normalizeBoardBase(rawBase) : DEFAULT_BOARD_URL;
      if (!base) {
        return jsonResponse(400, {
          ok: false,
          error: '看板地址必须是本机回环地址，例如 http://127.0.0.1:4173',
        });
      }
      const project = url.searchParams.get('project') ?? undefined;
      const payload = await loadPanelPayload(base, project, deps);
      return jsonResponse(200, payload);
    } catch (error) {
      return jsonResponse(502, { ok: false, error: errorMessage(error) });
    }
  };
}

interface ConnectionRegistryLike {
  register?(route: {
    path: string;
    methods: string[];
    requestBody: 'buffered';
    fetch: (request: Request) => Promise<Response>;
  }): unknown;
}

interface ConnectionHostLike {
  connection?: { fetch?: ConnectionRegistryLike };
  get?(name: string): unknown;
}

/**
 * Register the panel route on the DSH connection when available.
 * Returns false in host environments without a connection service.
 */
export function registerPanelRoute(ctx: unknown, deps: PanelDeps = {}): boolean {
  const host = ctx as ConnectionHostLike | null | undefined;
  if (!host) return false;
  const connection =
    (host.connection as { fetch?: ConnectionRegistryLike } | undefined) ??
    (typeof host.get === 'function'
      ? (host.get('connection') as { fetch?: ConnectionRegistryLike } | undefined)
      : undefined);
  const registry = connection?.fetch;
  if (!registry || typeof registry.register !== 'function') return false;
  registry.register({
    path: PANEL_ROUTE,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: createPanelRouteHandler(deps),
  });
  return true;
}
