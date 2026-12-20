#!/usr/bin/env node
// GateLane 可复现 Demo（基线 12.5 剧本 1–9）。
// 不依赖真实 Agent 与浏览器：用 agent report 模拟 Worker，用 HTTP API 模拟看板 DAG 拖拽。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureRoot = path.resolve(here, '..');
const cliRoot = path.resolve(fixtureRoot, '..', '..');
const cli = path.join(cliRoot, 'dist', 'cli.js');

function parseArgs(argv) {
  const out = { workdir: '', summaryFile: '', keep: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--workdir') out.workdir = argv[++i];
    else if (argv[i] === '--summary-file') out.summaryFile = argv[++i];
    else if (argv[i] === '--keep') out.keep = true;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const step = (n, title) => console.log(`\n━━━ ${n}. ${title} ━━━`);
const info = (msg) => console.log(`  ${msg}`);

if (!fs.existsSync(cli)) {
  console.error(`找不到 ${cli}，请先在仓库根执行 pnpm build`);
  process.exit(1);
}

const workdir = args.workdir ? path.resolve(args.workdir) : fs.mkdtempSync(path.join(os.tmpdir(), 'gatelane-demo-'));
fs.mkdirSync(workdir, { recursive: true });
fs.cpSync(fixtureRoot, workdir, { recursive: true });
const repoName = path.basename(workdir);
const wtT2 = path.resolve(workdir, '..', `${repoName}-wt-T2`);
const wtT3 = path.resolve(workdir, '..', `${repoName}-wt-T3`);

function run(cwd, ...cliArgs) {
  const r = spawnSync(process.execPath, [cli, ...cliArgs], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GATELANE_NO_COLOR: '1', NO_COLOR: '1', GATELANE_BIN: cli },
  });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
function runCheck(cwd, label, ...cliArgs) {
  const r = run(cwd, ...cliArgs);
  if (r.status !== 0) {
    console.error(`\n✗ 步骤失败：${label}（exit ${r.status}）\nSTDOUT:\n${r.stdout}\nSTDERR:\n${r.stderr}`);
    process.exit(1);
  }
  return r;
}
function runJson(cwd, ...cliArgs) {
  const r = run(cwd, ...cliArgs, '--json');
  try {
    return { status: r.status, json: JSON.parse(r.stdout), stderr: r.stderr };
  } catch {
    return { status: r.status, json: null, stderr: r.stderr, stdout: r.stdout };
  }
}
function gitRun(cwd, ...gitArgs) {
  const r = spawnSync('git', gitArgs, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${gitArgs.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}
function patchStatus(file, to) {
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^status: .*$/m, `status: ${to}`), 'utf8');
}
function readEvents(root) {
  const p = path.join(root, '.gatelane', 'metrics', 'events.jsonl');
  if (!fs.existsSync(p)) return [];
  return fs
    .readFileSync(p, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}
function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

const summary = {
  workdir,
  repo: repoName,
  steps: [],
  worktrees: { T2: wtT2, T3: wtT3 },
  boardUrl: '',
  gateViolationRules: [],
  gateFinalPassed: false,
  dagEditedEvents: 0,
  archiveId: '',
  summaryFile: '',
  retroFile: '',
  rulesDraftFile: '',
  metricsSnapshot: '',
  metrics: null,
};

async function main() {
  step(0, '准备示例仓库副本并初始化');
  gitRun(workdir, 'init', '-b', 'main');
  gitRun(workdir, 'config', 'user.email', 'demo@gatelane.local');
  gitRun(workdir, 'config', 'user.name', 'GateLane Demo');
  gitRun(workdir, 'config', 'core.autocrlf', 'false');
  gitRun(workdir, 'add', '-A');
  gitRun(workdir, 'commit', '-m', 'chore: fixture baseline');
  runCheck(workdir, 'init', 'init');
  gitRun(workdir, 'add', '-A');
  gitRun(workdir, 'commit', '-m', 'chore: gatelane init');
  info(`仓库副本：${workdir}`);
  info(`AGENTS.md 摘要块：${fs.readFileSync(path.join(workdir, 'AGENTS.md'), 'utf8').includes('gatelane:begin') ? '已写入' : '缺失'}`);
  summary.steps.push('init');

  step(1, '任务卡校验与 DAG 展示');
  runCheck(workdir, 'card check', 'card', 'check');
  const dag = runCheck(workdir, 'dag show', 'dag', 'show');
  console.log(dag.stdout.split('\n').slice(0, 17).join('\n'));
  summary.steps.push('card check + dag show');

  step(2, '派单 T2 / T3（模拟 Wave 1 已完成 + 计划门）');
  const cardsDir = path.join(workdir, '.gatelane', 'cards');
  patchStatus(path.join(cardsDir, 'T1-order-export-contract.md'), 'merged');
  fs.mkdirSync(path.join(workdir, '.gatelane', 'plans'), { recursive: true });
  fs.writeFileSync(
    path.join(workdir, '.gatelane', 'plans', 'T2.md'),
    ['---', 'id: T2', 'card: T2', 'status: draft', 'approved_by: null', 'approved_at: null', '---', '', '## 实施计划', '1. 修改文件：src/features/order-export/exportCsv.mjs', '2. 先写失败测试：exportCsv.test.mjs', '3. 实现步骤：最小实现使测试通过', '4. 验证命令：npm test', '', '## 风险与应对', '- 风险：无', ''].join('\n'),
    'utf8',
  );
  runCheck(workdir, 'plan approve T2', 'plan', 'approve', 'T2', '--by', 'demo');
  const d2 = runCheck(workdir, 'dispatch T2', 'dispatch', 'T2');
  console.log(d2.stdout.trim().split('\n').slice(0, 4).join('\n'));
  const d3 = runCheck(workdir, 'dispatch T3', 'dispatch', 'T3');
  console.log(d3.stdout.trim().split('\n').slice(0, 3).join('\n'));
  info(`T2 worktree 存在：${fs.existsSync(wtT2)}；T3 worktree 存在：${fs.existsSync(wtT3)}`);
  summary.steps.push('dispatch T2 + T3');

  step(3, '模拟两个 Worker 上报 + 启动本地看板');
  runCheck(workdir, 'agent report T2', 'agent', 'report', '--card', 'T2', '--state', 'working', '--step', '实现 AC1–AC4', '--agent', 'claude');
  runCheck(workdir, 'agent report T3', 'agent', 'report', '--card', 'T3', '--state', 'testing', '--step', '运行 ExportButton 测试', '--agent', 'codex');

  const board = spawn(process.execPath, [cli, 'board', '--no-open', '--port', '0'], {
    cwd: workdir,
    env: { ...process.env, GATELANE_NO_COLOR: '1', NO_COLOR: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let boardOut = '';
  const boardUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`board 启动超时：${boardOut}`)), 15000);
    const onData = (chunk) => {
      boardOut += String(chunk);
      const m = boardOut.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    };
    board.stdout.on('data', onData);
    board.stderr.on('data', onData);
    board.on('exit', () => {
      clearTimeout(timer);
      reject(new Error(`board 提前退出：${boardOut}`));
    });
  });
  board.on('error', () => {});
  summary.boardUrl = boardUrl;
  let snapshot = null;
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${boardUrl}/api/snapshot`);
      if (res.ok) {
        snapshot = await res.json();
        break;
      }
    } catch {
      // retry
    }
    await sleep(150);
  }
  if (!snapshot) throw new Error('无法读取看板快照');
  info(`看板：${boardUrl}`);
  info(`顶栏：${snapshot.project} · Agent 槽位 ${snapshot.counts.slots.used}/${snapshot.counts.slots.total}（工作中 ${snapshot.counts.workingAgents}） · WIP ${snapshot.counts.wip.inProgress}/${snapshot.counts.wip.limitInProgress}`);
  if (snapshot.counts.workingAgents !== 2) throw new Error(`期望工作中 2 个 Agent，实际 ${snapshot.counts.workingAgents}`);
  for (const a of snapshot.agents) info(`  ${a.card}  ${a.agent}  ${a.state}  "${a.step}"`);
  summary.steps.push('board workingAgents=2');

  step(4, '看板 DAG 编辑器（API 模拟拖拽）：非法边被拦截，合法边保存回写');
  const boardHeaders = { 'Content-Type': 'application/json', 'X-Gatelane-Board': '1' };
  const cycle = await (await fetch(`${boardUrl}/api/dag/validate`, { method: 'POST', headers: boardHeaders, body: JSON.stringify({ deps: { T2: ['T1', 'T3'], T3: ['T1', 'T2'] } }) })).json();
  info(`成环草稿 → ok=${cycle.ok} 问题：${cycle.issues.filter((i) => i.level === 'error').map((i) => `${i.rule} ${i.message}`).join('；')}`);
  if (cycle.ok !== false) throw new Error('期望成环校验失败');
  const hashes = Object.fromEntries(snapshot.cards.map((c) => [c.id, c.cardHash]));
  const saveRes = await fetch(`${boardUrl}/api/dag`, { method: 'PUT', headers: boardHeaders, body: JSON.stringify({ baseHashes: { T4: hashes.T4 }, deps: { T4: ['T3'] } }) });
  const saved = await saveRes.json();
  info(`合法边 T3→T4 保存 → HTTP ${saveRes.status} added=${JSON.stringify(saved.added)} removed=${JSON.stringify(saved.removed)}`);
  if (saveRes.status !== 200) throw new Error(`保存合法边失败：${JSON.stringify(saved)}`);
  const layoutRes = await fetch(`${boardUrl}/api/dag/layout`, { method: 'PUT', headers: boardHeaders, body: JSON.stringify({ positions: { T1: { x: 0, y: 0 }, T2: { x: 260, y: 0 } }, viewport: { x: 0, y: 0, zoom: 1 } }) });
  info(`保存布局 → HTTP ${layoutRes.status}（仅写 generated/board/layout.yaml）`);
  board.kill();
  await sleep(300);
  try {
    fs.rmSync(path.join(workdir, '.gatelane', 'runtime', 'board.lock'), { force: true });
  } catch {
    // ignore
  }
  summary.dagEditedEvents = readEvents(workdir).filter((e) => e.event === 'dag_edited').length;
  summary.steps.push('dag editor validate/save');

  step(5, 'T2 Worker 出错：改范围外文件 + 删测试 + 留 console.log');
  // 让 worktree 中的卡片状态与主仓库同步（status: in_progress）
  fs.copyFileSync(path.join(cardsDir, 'T2-order-export-backend.md'), path.join(wtT2, '.gatelane', 'cards', 'T2-order-export-backend.md'));
  const wtFiles = {
    impl: path.join(wtT2, 'src', 'features', 'order-export', 'exportCsv.mjs'),
    test: path.join(wtT2, 'src', 'features', 'order-export', 'exportCsv.test.mjs'),
    outOfScope: path.join(wtT2, 'src', 'pages', 'order-list', 'exportButton.mjs'),
  };
  const originals = Object.fromEntries(Object.entries(wtFiles).map(([k, p]) => [k, fs.readFileSync(p, 'utf8')]));
  fs.appendFileSync(wtFiles.outOfScope, '\n// 越界改动：不属于 T2 的 write_scope\n');
  const testSrc = originals.test;
  const cut = testSrc.indexOf("test('AC4");
  fs.writeFileSync(wtFiles.test, cut > 0 ? testSrc.slice(0, cut) : testSrc, 'utf8');
  fs.appendFileSync(wtFiles.impl, '\nconsole.log("debug export");\n');
  gitRun(wtT2, 'add', 'src/pages/order-list/exportButton.mjs', 'src/features/order-export/exportCsv.mjs', 'src/features/order-export/exportCsv.test.mjs');
  gitRun(wtT2, 'commit', '-m', 'feat(order-export): T2 worker with violations');

  step(6, '门禁拦截违规改动（G001 / G002 / G006）');
  const gateBad = runJson(wtT2, 'gate', 'pr', '--card', 'T2', '--base', 'main');
  const badRules = [...new Set((gateBad.json?.issues ?? []).map((i) => i.rule))];
  summary.gateViolationRules = badRules;
  info(`gate pr 退出码 ${gateBad.status}，命中：${badRules.join('、')}`);
  for (const i of gateBad.json?.issues ?? []) info(`  [${i.rule}] ${i.level} ${i.message}`);
  if (gateBad.status !== 1) throw new Error('期望门禁阻断（exit 1）');
  if (!['G001', 'G002', 'G006'].every((r) => badRules.includes(r))) throw new Error(`期望命中 G001/G002/G006，实际 ${badRules.join(',')}`);
  summary.steps.push('gate blocks G001/G002/G006');

  step(7, '修复违规 → verify → ac confirm → gate 通过');
  fs.writeFileSync(wtFiles.outOfScope, originals.outOfScope, 'utf8');
  fs.writeFileSync(wtFiles.test, originals.test, 'utf8');
  fs.writeFileSync(wtFiles.impl, originals.impl + '\n// exported in demo\n', 'utf8');
  gitRun(wtT2, 'add', 'src/pages/order-list/exportButton.mjs', 'src/features/order-export/exportCsv.mjs', 'src/features/order-export/exportCsv.test.mjs');
  gitRun(wtT2, 'commit', '-m', 'feat(order-export): T2 backend core (fixed)');
  const verify = runCheck(wtT2, 'verify T2', 'verify', 'T2');
  info(verify.stdout.split('\n').find((l) => l.startsWith('Verify')) ?? 'verify 完成');
  runCheck(wtT2, 'ac confirm', 'ac', 'confirm', 'T2', 'AC5', '--by', 'demo', '--note', '无权限账号实测 403');
  const gateGood = runJson(wtT2, 'gate', 'pr', '--card', 'T2', '--base', 'main', '--override', 'G008', '--reason', '文档由 T5 承接', '--by', 'demo');
  info(`gate pr 退出码 ${gateGood.status}，warn=${gateGood.json?.data?.warn}，豁免=${gateGood.json?.data?.report?.waivers?.map((w) => w.rule).join(',') || '无'}`);
  if (gateGood.status !== 0) {
    console.error(JSON.stringify(gateGood.json?.issues ?? gateGood, null, 2));
    throw new Error('期望修复后门禁通过');
  }
  summary.gateFinalPassed = true;
  summary.steps.push('verify + gate pass');

  step(8, '评审 → 合并 → 完成（模拟平台合并并回写主仓库状态）');
  runCheck(wtT2, 'move verified', 'card', 'move', 'T2', 'verified');
  runCheck(wtT2, 'review record', 'review', 'record', 'T2', '--by', 'demo', '--approve', '--note', 'LGTM');
  runCheck(wtT2, 'move reviewed', 'card', 'move', 'T2', 'reviewed');
  runCheck(wtT2, 'move merged', 'card', 'move', 'T2', 'merged', '--by', 'demo');
  runCheck(wtT2, 'human verify', 'card', 'human-verify', 'T2', '--by', 'demo', '--note', 'demo 人工验证');
  runCheck(wtT2, 'move done', 'card', 'move', 'T2', 'done');
  // 模拟平台合并：fast-forward 主分支，再同步 .gatelane 运行期产物（与真实 PR 合并后人工同步等价）
  gitRun(workdir, 'merge', '--ff-only', 'feat/t2-backend-csv-export-core');
  fs.copyFileSync(path.join(wtT2, '.gatelane', 'cards', 'T2-order-export-backend.md'), path.join(cardsDir, 'T2-order-export-backend.md'));
  const wtEventsPath = path.join(wtT2, '.gatelane', 'metrics', 'events.jsonl');
  if (fs.existsSync(wtEventsPath)) {
    const wtEventsText = fs.readFileSync(wtEventsPath, 'utf8');
    fs.appendFileSync(path.join(workdir, '.gatelane', 'metrics', 'events.jsonl'), wtEventsText);
  }
  fs.cpSync(path.join(wtT2, '.gatelane', 'evidence', 'T2'), path.join(workdir, '.gatelane', 'evidence', 'T2'), { recursive: true, force: true });
  if (fs.existsSync(path.join(wtT2, '.gatelane', 'generated', 'gate'))) {
    fs.mkdirSync(path.join(workdir, '.gatelane', 'generated', 'gate'), { recursive: true });
    fs.cpSync(path.join(wtT2, '.gatelane', 'generated', 'gate'), path.join(workdir, '.gatelane', 'generated', 'gate'), { recursive: true, force: true });
  }
  info('T2 状态：done，已合并到 main（fast-forward）');
  summary.steps.push('review merged done');

  step(9, '归档 → 指标 → 复盘 → 终端看板');
  const archive = runCheck(workdir, 'archive', 'archive', '--done');
  const archiveId = (archive.stdout.match(/arch-\d+/) ?? [''])[0];
  summary.archiveId = archiveId;
  info(archive.stdout.split('\n')[0]);
  const metrics = runJson(workdir, 'metrics');
  summary.metrics = metrics.json?.data ?? null;
  const snapshotMd = path.join(workdir, '.gatelane', 'metrics', 'snapshot.md');
  summary.metricsSnapshot = snapshotMd;
  info(`metrics：一次通过率 ${metrics.json?.data?.firstPassRate === null ? '—' : Math.round((metrics.json?.data?.firstPassRate ?? 0) * 100) + '%'}，契约变更次数 ${metrics.json?.data?.contractChanges}，人工介入 ${metrics.json?.data?.humanInterventions}`);
  const retro = runCheck(workdir, 'retro', 'retro', '--draft-rules');
  const retroDir = path.join(workdir, '.gatelane', 'retro');
  const retroFiles = fs.readdirSync(retroDir).filter((n) => n.endsWith('.md')).sort();
  summary.retroFile = path.join(retroDir, retroFiles.find((n) => !n.endsWith('-rules-draft.md')) ?? retroFiles[0]);
  summary.rulesDraftFile = path.join(retroDir, retroFiles.find((n) => n.endsWith('-rules-draft.md')) ?? '');
  info(`复盘：${path.relative(workdir, summary.retroFile)}；规则草稿：${path.relative(workdir, summary.rulesDraftFile)}`);
  const status = runCheck(workdir, 'status', 'status');
  console.log(status.stdout.trim().split('\n').slice(0, 10).join('\n'));
  summary.summaryFile = path.join(workdir, '.gatelane', 'archive', archiveId, 'SUMMARY.md');
  summary.steps.push('archive metrics retro status');

  console.log('\n✅ Demo 完成（12.5 剧本 1–9）');
  console.log(`  归档摘要：${summary.summaryFile}`);
  console.log(`  指标快照：${summary.metricsSnapshot}`);
  console.log(`  复盘文件：${summary.retroFile}`);
  if (args.summaryFile) fs.writeFileSync(args.summaryFile, JSON.stringify(summary, null, 2), 'utf8');
  if (!args.keep && !args.workdir) {
    // keep the temp dir for inspection; print its location
    console.log(`  （临时目录保留供查看：${workdir}）`);
  }
}

main().catch((e) => {
  console.error(`\n✗ Demo 失败：${e?.stack ?? e}`);
  process.exit(1);
});
