#!/usr/bin/env node
// GateLane MCP stdio server for TRAE (newline-delimited JSON-RPC 2.0).
// Read-only tools: gatelane_status / gatelane_next / gatelane_gate_report / gatelane_board_url.
// Zero dependencies. Never writes to the repository; stdout is protocol-only, logs go to stderr.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const cliPath = process.env.GATELANE_BIN || path.join(repoRoot, 'dist', 'cli.js');

function projectRoot() {
  return path.resolve(process.env.GATELANE_ROOT || process.cwd());
}

function log(msg) {
  process.stderr.write(`[gatelane-mcp] ${msg}\n`);
}

const TOOLS = [
  {
    name: 'gatelane_status',
    description: '查看 GateLane 当前仓库状态（卡分组、WIP、阻塞、最近 Gate 统计、下一步）— 只读',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'gatelane_next',
    description: '推荐下一张可派单的卡（按波次 → 关键路径 → ID 排序）— 只读',
    inputSchema: {
      type: 'object',
      properties: { n: { type: 'number', description: '返回条数，默认 3' } },
      additionalProperties: false,
    },
  },
  {
    name: 'gatelane_gate_report',
    description: '读取某张卡最近一次 gate 报告摘要（来自 .gatelane/generated/gate/）— 只读',
    inputSchema: {
      type: 'object',
      properties: { card: { type: 'string', description: '任务卡 ID，例如 T2' } },
      required: ['card'],
      additionalProperties: false,
    },
  },
  {
    name: 'gatelane_board_url',
    description: '返回本地看板 URL（优先 runtime/board.lock 的端口，缺失时回退配置 board.port）— 只读',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

function okPayload(data, issues = []) {
  return { ok: true, ...(data !== undefined ? { data } : {}), issues };
}
function errPayload(error) {
  return { ok: false, error };
}

function runCli(args, cwd) {
  const r = spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, GATELANE_NO_COLOR: '1', NO_COLOR: '1' },
  });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

function parseEnvelope(stdout) {
  try {
    const o = JSON.parse(stdout);
    if (!o || typeof o !== 'object' || typeof o.ok !== 'boolean') return null;
    return o;
  } catch {
    return null;
  }
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return !!e && e.code === 'EPERM';
  }
}

function readConfigPort(root) {
  try {
    const raw = fs.readFileSync(path.join(root, '.gatelane', 'config.yaml'), 'utf8');
    const m = raw.match(/^\s*port:\s*(\d+)\s*$/m);
    if (m) return Number(m[1]);
  } catch {
    // ignore
  }
  return 4173;
}

function readLatestGateReport(root, card) {
  const dir = path.join(root, '.gatelane', 'generated', 'gate');
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.startsWith(`${card}-`) && n.endsWith('.json')).sort();
  } catch {
    return null;
  }
  for (let i = names.length - 1; i >= 0; i--) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, names[i]), 'utf8'));
      return {
        card: raw.card ?? card,
        passed: !!raw.passed,
        head: raw.head,
        base: raw.base,
        generatedAt: raw.generatedAt,
        violations: (raw.violations ?? []).map((v) => ({
          rule: v.rule,
          level: v.effectiveLevel ?? v.level,
          message: v.message,
          waived: !!v.waived,
        })),
        waivers: raw.waivers ?? [],
        file: path.relative(root, path.join(dir, names[i])).replace(/\\/g, '/'),
      };
    } catch {
      // try older report
    }
  }
  return null;
}

function boardUrlPayload(root) {
  const host = '127.0.0.1';
  let lock = null;
  try {
    lock = JSON.parse(fs.readFileSync(path.join(root, '.gatelane', 'runtime', 'board.lock'), 'utf8'));
  } catch {
    lock = null;
  }
  if (lock && typeof lock.port === 'number') {
    const running = typeof lock.pid === 'number' ? isPidAlive(lock.pid) : true;
    return okPayload({
      url: `http://${host}:${lock.port}`,
      port: lock.port,
      running,
      source: 'lock',
      ...(running ? {} : { hint: '看板进程未在运行，请先执行 gatelane board' }),
    });
  }
  const port = readConfigPort(root);
  return okPayload({
    url: `http://${host}:${port}`,
    port,
    running: false,
    source: 'config',
    hint: '未找到 runtime/board.lock，请先执行 gatelane board',
  });
}

function callTool(name, args = {}) {
  const root = projectRoot();
  switch (name) {
    case 'gatelane_status': {
      const r = runCli(['status', '--json'], root);
      const env = parseEnvelope(r.stdout);
      if (!env) return errPayload(`gatelane status 输出不是合法 JSON（exit ${r.status}）：${(r.stderr || r.stdout).trim().slice(0, 300)}`);
      return { ok: !!env.ok, data: env.data ?? null, issues: env.issues ?? [] };
    }
    case 'gatelane_next': {
      const extra = [];
      if (typeof args.n === 'number' && args.n > 0) extra.push('--n', String(args.n));
      const r = runCli(['next', '--json', ...extra], root);
      const env = parseEnvelope(r.stdout);
      if (!env) return errPayload(`gatelane next 输出不是合法 JSON（exit ${r.status}）：${(r.stderr || r.stdout).trim().slice(0, 300)}`);
      return { ok: !!env.ok, data: env.data ?? null, issues: env.issues ?? [] };
    }
    case 'gatelane_gate_report': {
      if (!args.card || typeof args.card !== 'string') return errPayload('缺少参数 card');
      const card = args.card.trim();
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(card)) return errPayload(`card 参数不合法：${args.card}`);
      const report = readLatestGateReport(root, card);
      if (!report) return errPayload(`卡片 ${card} 暂无 gate 报告（先在本地运行 gatelane gate pr --card ${card}）`);
      return okPayload(report);
    }
    case 'gatelane_board_url':
      return boardUrlPayload(root);
    default:
      return errPayload(`未知工具：${name}`);
  }
}

function mcpToolResult(payload) {
  const isError = payload && payload.ok === false;
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;
  const reply = (result) => (isNotification ? null : { jsonrpc: '2.0', id, result });
  const fail = (code, message) => (isNotification ? null : { jsonrpc: '2.0', id, error: { code, message } });

  switch (method) {
    case 'initialize': {
      const protocolVersion = typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05';
      return reply({
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'gatelane', version: '0.1.0' },
      });
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return null;
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      const name = params?.name;
      const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      if (!TOOLS.some((t) => t.name === name)) return fail(-32602, `未知工具：${name}`);
      const payload = callTool(name, args);
      return reply(mcpToolResult(payload));
    }
    case 'resources/list':
      return reply({ resources: [] });
    case 'prompts/list':
      return reply({ prompts: [] });
    default:
      return fail(-32601, `Method not found: ${method}`);
  }
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    try {
      const resp = handleMessage(msg);
      if (resp) send(resp);
    } catch (e) {
      log(`handler error: ${e?.stack ?? e}`);
      if (msg && msg.id !== undefined && msg.id !== null) {
        send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: String(e?.message ?? e) } });
      }
    }
  }
});
process.stdin.on('end', () => process.exit(0));
process.on('uncaughtException', (e) => {
  log(`uncaught: ${e?.stack ?? e}`);
});
