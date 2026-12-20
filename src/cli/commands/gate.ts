import path from 'node:path';
import fs from 'node:fs/promises';
import type { Command } from 'commander';
import { writeFileAtomic, writeJsonAtomic, readTextFile } from '../../adapters/fs/atomic';
import { revParse, nameStatus, diffText, currentBranch, gitRaw } from '../../adapters/git/git';
import { buildDiffFiles, type DiffFile } from '../../core/gate/diff';
import { evaluateGate } from '../../core/gate/engine';
import { renderGateMarkdown } from '../../core/gate/report';
import { getGateRuleById, GATE_RULES, type GateRuleContext } from '../../core/rules/gate/rules';
import { parseVerifyJson, parseManualYaml } from '../../core/verify/evidence';
import { loadProject, loadCardEntries, requireCardEntry, loadSpecsWithMap, loadRegistryEntries, appendProjectEvent, readCardEvidence, loadEventsFor, cardIdFromBranch, formatIssuesText } from '../helpers';
import { emit } from '../../shared/output';
import { GatelaneError } from '../../shared/errors';
import { paint } from '../../shared/logger';
import type { Card } from '../../core/model/card';
import type { GateWaiver } from '../../core/model/gate';

interface GatePrOptions {
  card?: string;
  base?: string;
  head?: string;
  strict?: boolean;
  skipVerifyCheck?: boolean;
  override?: string;
  reason?: string;
  by?: string;
}

async function resolveBase(root: string, explicit: string | undefined, baseBranch: string): Promise<string> {
  if (explicit) {
    if (!(await revParse(explicit, root))) throw new GatelaneError('GIT', `base ref 不存在：${explicit}`, '确认 --base 或先 fetch');
    return explicit;
  }
  const remote = await revParse(`origin/${baseBranch}`, root);
  if (remote) return `origin/${baseBranch}`;
  if (await revParse(baseBranch, root)) return baseBranch;
  throw new GatelaneError('GIT', `找不到 base 分支 ${baseBranch} 或 origin/${baseBranch}`, '用 --base <ref> 指定基线，或创建/拉取 base 分支');
}

function emptyCard(id: string): Card {
  return {
    id,
    title: '',
    type: 'feature',
    status: 'backlog',
    risk: 'low',
    size: 'M',
    dependsOn: [],
    writeScope: [],
    readOnly: [],
    contractRefs: [],
    acceptance: [],
    verifyCommands: [],
    outOfScope: [],
    plan: { required: false },
    body: '',
    filePath: '',
    rawData: {},
  };
}

function buildRulesSummary(onlyRules: string[]): string {
  const ids = onlyRules.map((r) => getGateRuleById(r)?.id ?? r);
  return ids.join(' / ');
}

async function runGatePr(project: { root: string; config: any; paths: any }, options: GatePrOptions): Promise<{ ok: boolean; exitCode: number; data: any; human: string; issues: any[] }> {
  const { root, config, paths } = project;
  const entries = await loadCardEntries(root);
  let cardId: string | null = null;
  if (options.card) {
    cardId = requireCardEntry(entries, options.card).card.id;
  } else {
    let branch = '';
    try {
      branch = await currentBranch(root);
    } catch {
      branch = '';
    }
    cardId = branch ? cardIdFromBranch(branch, config.git.branch_pattern, entries.map((e) => e.card.id)) : null;
    if (cardId && !entries.some((e) => e.card.id === cardId)) cardId = null;
  }
  if (!cardId) {
    throw new GatelaneError('USAGE', '无法确定卡片：请用 --card <id>，或让当前分支名匹配 branch_pattern', `gatelane gate pr --card <id>`);
  }
  const entry = requireCardEntry(entries, cardId);
  const card = entry.card;
  const base = await resolveBase(root, options.base, config.git.base_branch);
  const headRef = options.head ?? 'HEAD';
  const headSha = await revParse(headRef, root);
  if (!headSha) throw new GatelaneError('GIT', `head ref 不存在：${headRef}`);
  const baseSha = await revParse(base, root);
  const ns = await nameStatus([`${base}...${headRef}`], root);
  const unified = await diffText([`${base}...${headRef}`], root);
  const files: DiffFile[] = buildDiffFiles(ns, unified);
  const { map: specs } = await loadSpecsWithMap(root);
  const contractRegistry = await loadRegistryEntries(root);
  const contractCardScopes = entries.filter((e) => e.card.type === 'contract').flatMap((e) => e.card.writeScope);
  const evidence = await readCardEvidence(root, card.id);

  let overrides: GateWaiver[] = [];
  if (options.override) {
    if (!options.reason || !options.by) {
      throw new GatelaneError('USAGE', '--override 必须同时提供 --reason <text> 与 --by <name>', '豁免会写入报告与事件日志，便于复盘');
    }
    const def = getGateRuleById(options.override);
    if (!def) throw new GatelaneError('USAGE', `未知规则：${options.override}`, '例如 --override G008');
    overrides = [{ rule: def.id, reason: String(options.reason), by: String(options.by) }];
  }

  const ctx: GateRuleContext = {
    config,
    card,
    head: headSha,
    base: baseSha ?? base,
    files,
    contractRegistry,
    evidence: evidence.verify,
    manual: evidence.manual,
    specs,
    skipVerifyCheck: !!options.skipVerifyCheck,
    contractCardScopes,
  };
  const res = evaluateGate(ctx, config, { strict: !!options.strict, overrides });
  const report = res.report;

  let branch = '';
  try {
    branch = await currentBranch(root);
  } catch {
    branch = '(detached)';
  }
  const shortSha = headSha.slice(0, 7);
  const mdPath = path.join(paths.gateDir, `${card.id}-${shortSha}.md`);
  const jsonPath = path.join(paths.gateDir, `${card.id}-${shortSha}.json`);
  const md = renderGateMarkdown(report, { branch, baseLabel: `${base}@${(baseSha ?? '').slice(0, 7)}` });
  await writeFileAtomic(mdPath, md);
  await writeJsonAtomic(jsonPath, report);

  const ruleIds = [...new Set(report.violations.map((v) => v.rule))];
  await appendProjectEvent(root, 'gate_run', {
    passed: report.passed,
    head_sha: headSha,
    block: res.block,
    warn: res.warn,
    advisory: res.advisory,
    violations: ruleIds,
    ...(overrides.length ? { overrides } : {}),
  }, card.id);

  const lines: string[] = [];
  lines.push(`Gate · ${card.id} · ${branch}  HEAD ${shortSha}  Base ${base}@${(baseSha ?? '').slice(0, 7)}`);
  for (const rr of report.ruleResults ?? []) {
    const vs = report.violations.filter((v) => v.rule === rr.rule && !v.waived);
    const waived = report.violations.filter((v) => v.rule === rr.rule && v.waived);
    const mark = rr.ok ? (waived.length ? paint.yellow('PASS(已豁免)') : paint.green('PASS')) : rr.level === 'block' ? paint.red('BLOCK') : rr.level === 'warn' ? paint.yellow('WARN') : paint.dim('ADVISORY');
    let detail = vs.map((v) => v.message).join('；');
    if (!vs.length && waived.length) detail = '已豁免：' + waived.map((v) => v.message).join('；');
    lines.push(`  ${mark.padEnd(10)} ${rr.rule} ${rr.key}${detail ? '  ' + detail : ''}`);
  }
  lines.push('');
  lines.push(`结论：${report.passed ? paint.green('PASS') : paint.red('BLOCK')}（${res.block} 阻断 / ${res.warn} 警告）`);
  const hints = report.violations.filter((v) => !v.waived && v.hint);
  if (hints.length) {
    lines.push('修复建议：');
    hints.forEach((v, i) => lines.push(`  ${i + 1}. [${v.rule}] ${v.hint}${v.target ? `（${v.target}）` : ''}`));
  }
  lines.push(`报告：${path.relative(root, mdPath).replace(/\\/g, '/')}`);
  const exitCode = report.passed ? 0 : 1;
  return {
    ok: report.passed,
    exitCode,
    data: { report, reportFile: path.relative(root, mdPath).replace(/\\/g, '/'), jsonFile: path.relative(root, jsonPath).replace(/\\/g, '/'), block: res.block, warn: res.warn },
    human: lines.join('\n'),
    issues: report.violations.map((v) => ({ rule: v.rule, level: v.effectiveLevel, message: v.message, target: v.target, hint: v.hint, ...(v.waived ? { waived: true } : {}) })),
  };
}

const STAGED_RULES = ['G002', 'G005', 'G006', 'G007', 'G010'];

async function runGateStaged(project: { root: string; config: any }): Promise<{ ok: boolean; exitCode: number; data: any; human: string; issues: any[] }> {
  const { root, config } = project;
  const nsRaw = await gitRaw(['diff', '--cached', '--name-status'], root);
  const diffOut = await gitRaw(['diff', '--cached', '--no-color'], root);
  const entries = await loadCardEntries(root);
  let card: Card;
  let cardId: string | null = null;
  try {
    const branch = await currentBranch(root);
    cardId = cardIdFromBranch(branch, config.git.branch_pattern, entries.map((e) => e.card.id));
  } catch {
    cardId = null;
  }
  const entry = cardId ? entries.find((e) => e.card.id === cardId) : undefined;
  card = entry ? entry.card : emptyCard('');
  const { parseNameStatus } = await import('../../adapters/git/git');
  const files = buildDiffFiles(parseNameStatus(nsRaw.stdout), diffOut.stdout);
  const { map: specs } = await loadSpecsWithMap(root);
  const ctx: GateRuleContext = {
    config,
    card,
    head: '',
    base: '',
    files,
    contractRegistry: [],
    evidence: null,
    manual: null,
    specs,
    skipVerifyCheck: true,
    contractCardScopes: [],
  };
  const res = evaluateGate(ctx, config, { onlyRules: STAGED_RULES });
  const lines: string[] = [`Gate staged · 暂存区 ${files.length} 个文件（规则 ${buildRulesSummary(STAGED_RULES)}）`];
  for (const rr of res.report.ruleResults ?? []) {
    const vs = res.report.violations.filter((v) => v.rule === rr.rule);
    lines.push(`  ${rr.ok ? paint.green('PASS') : rr.level === 'block' ? paint.red('BLOCK') : paint.yellow('WARN')}  ${rr.rule} ${rr.key}${vs.length ? '  ' + vs.map((v) => v.message).join('；') : ''}`);
  }
  if (!res.report.passed) {
    lines.push('修复建议：');
    res.report.violations.filter((v) => v.hint).forEach((v, i) => lines.push(`  ${i + 1}. [${v.rule}] ${v.hint}${v.target ? `（${v.target}）` : ''}`));
  }
  return {
    ok: res.report.passed,
    exitCode: res.report.passed ? 0 : 1,
    data: {
      report: res.report,
      fileCount: files.length,
      files: files.map((f) => ({ path: f.path, status: f.status, addedCount: f.addedCount, removedCount: f.removedCount })),
    },
    human: lines.join('\n'),
    issues: res.report.violations.map((v) => ({ rule: v.rule, level: v.effectiveLevel, message: v.message, target: v.target, hint: v.hint })),
  };
}

export function registerGate(program: Command): void {
  const gate = program.command('gate').description('门禁：PR diff 规则判定（G001–G011）与暂存区检查');

  gate
    .command('pr')
    .description('分析 diff 并按规则输出报告（本地 / CI 通用）')
    .option('--card <id>', '卡片 ID（缺省时从分支名解析）')
    .option('--base <ref>', '基线 ref（默认 origin/<base_branch> 或 <base_branch>）')
    .option('--head <ref>', '目标 ref（默认 HEAD）')
    .option('--strict', 'warn 视为 block')
    .option('--skip-verify-check', '跳过 verify.json 的 head 比对（不推荐）')
    .option('--override <rule>', '豁免某条 block 规则（需同时提供 --reason 与 --by）')
    .option('--reason <text>', '豁免原因')
    .option('--by <name>', '豁免操作人')
    .action(async (options, cmd) => {
      const project = await loadProject();
      const res = await runGatePr(project, options as GatePrOptions);
      emit(cmd, 'gate pr', { ok: res.ok, data: res.data, issues: res.issues, human: res.human, exitCode: res.exitCode });
    });

  gate
    .command('staged')
    .description('只检查暂存区（供 pre-commit hook 使用）')
    .action(async (_options, cmd) => {
      const project = await loadProject();
      const res = await runGateStaged(project);
      emit(cmd, 'gate staged', { ok: res.ok, data: res.data, issues: res.issues, human: res.human, exitCode: res.exitCode });
    });
}

export { runGatePr, runGateStaged, GATE_RULES, formatIssuesText };
