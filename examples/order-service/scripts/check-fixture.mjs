#!/usr/bin/env node
// Validate the order-service fixture: 6 cards, 1 frozen spec, DAG waves / critical path / parallelism.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const errors = [];
const fail = (msg) => errors.push(msg);

const cfgRaw = fs.readFileSync(path.join(root, '.gatelane', 'config.yaml'), 'utf8');
if (!/name:\s*order-service/.test(cfgRaw)) fail('config.yaml project.name 不是 order-service');
if (!/index\.mjs/.test(cfgRaw)) fail('config.yaml 缺少 shared_files index.mjs 配置');

const specPath = path.join(root, '.gatelane', 'specs', 'order-export.md');
const spec = matter(fs.readFileSync(specPath, 'utf8')).data;
if (spec.id !== 'order-export' || spec.version !== 1 || spec.status !== 'frozen') fail('规格必须是 order-export v1 frozen');

const cardsDir = path.join(root, '.gatelane', 'cards');
const files = fs.readdirSync(cardsDir).filter((f) => f.endsWith('.md')).sort();
if (files.length !== 6) fail(`应有 6 张卡，实际 ${files.length}`);
const cards = files.map((f) => {
  const parsed = matter(fs.readFileSync(path.join(cardsDir, f), 'utf8'));
  return { file: f, ...parsed.data };
});
const byId = new Map(cards.map((c) => [c.id, c]));

for (const c of cards) {
  if (!c.title || !c.type || !c.status || !c.risk || !c.size) fail(`${c.id} 缺少必填字段`);
  if (!Array.isArray(c.acceptance) || c.acceptance.length < 1 || c.acceptance.length > 7) fail(`${c.id} AC 数量不合法`);
  if (!Array.isArray(c.out_of_scope) || c.out_of_scope.length < 1) fail(`${c.id} out_of_scope 为空`);
  for (const ac of c.acceptance ?? []) {
    const m = /^cmd:(\d+)$/.exec(String(ac.verify ?? ''));
    if (String(ac.verify) === 'manual') continue;
    if (!m) fail(`${c.id} ${ac.id} verify 非法：${ac.verify}`);
    else if (Number(m[1]) >= (c.verify_commands?.length ?? 0)) fail(`${c.id} ${ac.id} verify 下标越界`);
  }
  for (const d of c.depends_on ?? []) {
    if (d === c.id) fail(`${c.id} 依赖自身`);
    if (!byId.has(d)) fail(`${c.id} 依赖不存在：${d}`);
  }
}

const expectedDeps = { T1: [], T2: ['T1'], T3: ['T1'], T4: ['T2'], T5: ['T4'], T6: ['T3', 'T4'] };
for (const [id, deps] of Object.entries(expectedDeps)) {
  const actual = (byId.get(id)?.depends_on ?? []).slice().sort().join(',');
  if (actual !== deps.slice().sort().join(',')) fail(`${id} depends_on 应为 [${deps.join(', ')}]，实际 [${actual}]`);
}
if (!(byId.get('T6')?.write_scope ?? []).includes('src/server/routes/index.mjs')) fail('T6 write_scope 必须覆盖 src/server/routes/index.mjs');
if (byId.get('T4')?.risk !== 'high' || !byId.get('T4')?.reviewer) fail('T4 必须是 risk high 且有 reviewer');

// DAG: Kahn layers + critical path, deterministic tie-break by smaller id
const ids = [...byId.keys()].sort();
const levels = {};
const remaining = new Set(ids);
while (remaining.size) {
  const ready = [...remaining].filter((id) => (byId.get(id).depends_on ?? []).every((d) => !remaining.has(d) || !byId.has(d))).sort();
  if (!ready.length) {
    fail('存在循环依赖');
    break;
  }
  for (const id of ready) {
    const deps = (byId.get(id).depends_on ?? []).filter((d) => byId.has(d));
    levels[id] = deps.length ? 1 + Math.max(...deps.map((d) => levels[d])) : 1;
    remaining.delete(id);
  }
}
const weights = { S: 1, M: 2, L: 3 };
const order = [...ids].sort((a, b) => levels[a] - levels[b] || a.localeCompare(b));
const dist = {};
const prev = {};
for (const id of order) {
  let best = 0;
  let bestDep = null;
  for (const d of byId.get(id).depends_on ?? []) {
    if (!byId.has(d)) continue;
    if (dist[d] > best || (dist[d] === best && bestDep !== null && d < bestDep)) {
      best = dist[d];
      bestDep = d;
    }
  }
  dist[id] = (weights[byId.get(id).size] ?? 1) + best;
  prev[id] = bestDep;
}
let end = null;
for (const id of order) {
  if (end === null || dist[id] > dist[end] || (dist[id] === dist[end] && id < end)) end = id;
}
const criticalPath = [];
for (let cur = end; cur; cur = prev[cur]) criticalPath.unshift(cur);
const waves = {};
for (const id of ids) (waves[levels[id]] ??= []).push(id);
const waveCount = Object.keys(waves).length;
const maxParallel = Math.max(...Object.values(waves).map((w) => w.length));

const expectLevels = { T1: 1, T2: 2, T3: 2, T4: 3, T5: 4, T6: 4 };
for (const [id, lvl] of Object.entries(expectLevels)) {
  if (levels[id] !== lvl) fail(`层级错误 ${id}: 期望 ${lvl} 实际 ${levels[id]}`);
}
if (criticalPath.join('→') !== 'T1→T2→T4→T6') fail(`关键路径应为 T1→T2→T4→T6，实际 ${criticalPath.join('→')}`);

if (errors.length) {
  console.error('✗ fixture 校验失败：');
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}
console.log(`order-service fixture OK · cards=${cards.length} · spec=${spec.id}@v${spec.version}`);
console.log(`waves=${waveCount} levels=${JSON.stringify(levels)}`);
console.log(`critical path=${criticalPath.join('→')} (weight ${dist[end]}) · max parallel=${maxParallel}`);
