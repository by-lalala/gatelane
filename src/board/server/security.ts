import type { IncomingMessage } from 'node:http';

const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '::1'];

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.includes(host.replace(/^\[|\]$/g, ''));
}

const HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

export function isValidHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  return HOST_RE.test(hostHeader.trim());
}

export interface WriteCheck {
  ok: boolean;
  reason?: string;
}

/** Validate POST/PUT/DELETE requests: custom header + JSON content-type + same-origin Origin. */
export function checkWriteRequest(req: IncomingMessage, port: number): WriteCheck {
  const method = (req.method ?? 'GET').toUpperCase();
  if (!['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) return { ok: true };
  if (req.headers['x-gatelane-board'] !== '1') {
    return { ok: false, reason: '缺少 X-Gatelane-Board: 1 请求头' };
  }
  const ct = String(req.headers['content-type'] ?? '');
  if (!ct.toLowerCase().includes('application/json')) {
    return { ok: false, reason: 'Content-Type 必须为 application/json' };
  }
  const origin = req.headers.origin;
  if (origin !== undefined) {
    const allowed = [`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`];
    if (!allowed.includes(String(origin))) {
      return { ok: false, reason: `Origin 不同源：${origin}` };
    }
  }
  return { ok: true };
}

export function isWriteMethod(method: string | undefined): boolean {
  return ['POST', 'PUT', 'DELETE', 'PATCH'].includes((method ?? 'GET').toUpperCase());
}
