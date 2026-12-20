#!/usr/bin/env node
// Smoke test for the GateLane MCP stdio server: initialize → tools/list → tools/call (read-only).
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, '..', 'server.mjs');
const repoRoot = path.resolve(here, '..', '..', '..');
const projectRoot = process.env.GATELANE_ROOT || repoRoot;

const child = spawn(process.execPath, [serverPath], {
  cwd: projectRoot,
  env: { ...process.env, GATELANE_ROOT: projectRoot },
  stdio: ['pipe', 'pipe', 'pipe'],
});

let buf = '';
const pending = new Map();
let nextId = 1;
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  buf += chunk;
  let idx;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    const resolver = pending.get(msg.id);
    if (resolver) {
      pending.delete(msg.id);
      resolver(msg);
    }
  }
});
child.stderr.on('data', (c) => process.stderr.write(c));

function request(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 30000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

function assert(cond, label) {
  if (!cond) {
    console.error(`✗ ${label}`);
    process.exitCode = 1;
  } else {
    console.log(`✓ ${label}`);
  }
}

const init = await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '0.1.0' } });
assert(init.result?.serverInfo?.name === 'gatelane', `initialize → serverInfo.name=gatelane (protocol ${init.result?.protocolVersion})`);
child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

const list = await request('tools/list', {});
const names = (list.result?.tools ?? []).map((t) => t.name).sort();
assert(JSON.stringify(names) === JSON.stringify(['gatelane_board_url', 'gatelane_gate_report', 'gatelane_next', 'gatelane_status']), `tools/list → ${names.join(', ')}`);

const status = await request('tools/call', { name: 'gatelane_status', arguments: {} });
let statusPayload = null;
try {
  statusPayload = JSON.parse(status.result?.content?.[0]?.text ?? 'null');
} catch {
  statusPayload = null;
}
assert(!!statusPayload?.ok, `gatelane_status → ok=${statusPayload?.ok}, project=${statusPayload?.data?.project}, cards=${statusPayload?.data?.groups ? Object.values(statusPayload.data.groups).reduce((n, g) => n + g.length, 0) : '?'}`);

const nextRes = await request('tools/call', { name: 'gatelane_next', arguments: { n: 3 } });
const nextPayload = JSON.parse(nextRes.result?.content?.[0]?.text ?? 'null');
assert(!!nextPayload?.ok, `gatelane_next → ok=${nextPayload?.ok}, candidates=${(nextPayload?.data?.candidates ?? []).map((c) => c.id).join(',') || '（无）'}`);

const urlRes = await request('tools/call', { name: 'gatelane_board_url', arguments: {} });
const urlPayload = JSON.parse(urlRes.result?.content?.[0]?.text ?? 'null');
assert(!!urlPayload?.ok && /^http:\/\/127\.0\.0\.1:\d+$/.test(urlPayload?.data?.url ?? ''), `gatelane_board_url → ${urlPayload?.data?.url} (running=${urlPayload?.data?.running}, source=${urlPayload?.data?.source})`);

const gateRes = await request('tools/call', { name: 'gatelane_gate_report', arguments: { card: 'T2' } });
const gatePayload = JSON.parse(gateRes.result?.content?.[0]?.text ?? 'null');
assert(typeof gatePayload?.ok === 'boolean', `gatelane_gate_report → ok=${gatePayload?.ok}${gatePayload?.ok ? '' : ` (${gatePayload?.error})`}`);

const bad = await request('tools/call', { name: 'gatelane_card_move', arguments: {} });
assert(!!bad.error, `unknown tool rejected → ${bad.error?.message}`);

child.stdin.end();
child.kill();
console.log(process.exitCode ? '\n smoke: FAILED' : '\n smoke: OK');
