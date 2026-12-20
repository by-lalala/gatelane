import path from 'node:path';
import fsSync from 'node:fs';
import { ensureDir, readTextFile, writeFileAtomic } from '../fs/atomic';
import { updateFrontmatterFields } from '../fs/frontmatter';
import { appendEvent, makeEvent, readEvents } from '../fs/events';
import { loadProjectConfig, loadRawSpecs, projectPaths } from '../fs/project';
import { findProject, loadWorkspace, projectDisplayFolder, workspacePaths, type ProjectDescriptor, type WorkspaceDescriptor } from '../workspace';
import * as store from './store';
import * as reqStore from '../requirement/store';
import { readProjectCards, type CardFileEntry } from '../requirement/service';
import { generateBugfixCards, type GeneratedBugfixCard } from './cardGen';
import { checkCard } from '../../core/card/check';
import { parseSpec } from '../../core/spec/parse';
import { defaultConfig, type Config } from '../../core/config/schema';
import { EDITABLE_DEP_STATUSES, type Card } from '../../core/model/card';
import type { Spec } from '../../core/model/spec';
import { finding, type RuleFinding } from '../../core/rules/registry';
import { runBugRules, bugRulesFor, type BugCardSummary } from '../../core/rules/bug/rules';
import { BUG_ACTIONS, canPerformBug, computeBugProgress, type BugAction, type BugProgress } from '../../core/bug/status';
import { hasHumanVerification, parseManualYaml, parseVerifyJson } from '../../core/verify/evidence';
import { branchExists, resolveRepoRoot } from '../git/branches';
import { parseRequirementDag } from '../../core/requirement/dag';
import { normalizeDeadline } from '../../core/shared/deadline';
import {
  BUG_FIX_MODES,
  BUG_FIX_MODE_LABELS,
  BUG_ROOT_CAUSE_CATEGORIES,
  BUG_ROOT_CAUSE_LABELS,
  BUG_SEVERITIES,
  BUG_SEVERITY_LABELS,
  BUG_STATUS_LABELS,
  BUG_STATUSES,
  defaultBugContent,
  isSectionFilled,
  readBugSections,
  readExpectedActual,
  renderExpectedActual,
  updateBugSections,
  type Bug,
  type BugFixMode,
  type BugRootCauseCategory,
  type BugSeverity,
  type BugStatus,
} from '../../core/bug/model';
import { GatelaneError } from '../../shared/errors';
import { isoNow } from '../../shared/time';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

async function appendWorkspaceEvent(root: string, event: string, data: Record<string, unknown>, bugId: string | null = null, now = new Date()): Promise<void> {
  await appendEvent(workspacePaths(root).workspaceEvents, makeEvent(event, data, bugId, now));
}

async function readSpecs(projectDir: string): Promise<{ specs: Spec[]; map: Record<string, { status: string; version: number }> }> {
  const raws = await loadRawSpecs(projectDir);
  const specs: Spec[] = [];
  const map: Record<string, { status: string; version: number }> = {};
  for (const r of raws) {
    try {
      const spec = parseSpec(r.raw, r.filePath);
      if (!spec.id) continue;
      specs.push(spec);
      map[spec.id] = { status: spec.status, version: spec.version };
    } catch {
      // ignore broken spec
    }
  }
  return { specs, map };
}

function planTextReader(projectDir: string): (cardId: string) => string | null {
  return (cardId: string) => {
    try {
      return fsSync.readFileSync(path.join(projectPaths(projectDir).plans, `${cardId}.md`), 'utf8');
    } catch {
      return null;
    }
  };
}

function previewOf(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`_\-|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

function throwIssues(prefix: string, issues: RuleFinding[]): never {
  const errors = issues.filter((i) => i.level === 'error');
  const list = errors.length ? errors : issues;
  const first = list[0];
  throw new GatelaneError('VALIDATION', `${prefix}：${first?.message ?? '校验未通过'}`, first?.hint, list);
}

function badRequest(message: string, hint?: string, issues?: RuleFinding[]): never {
  throw new GatelaneError('VALIDATION', message, hint, issues);
}

// ---------------------------------------------------------------------------
// view types
// ---------------------------------------------------------------------------

export interface BugLinkedCardView {
  id: string;
  title: string;
  type: string;
  status: string;
  risk: string;
  size: string;
  dependsOn: string[];
  writeScope: string[];
  readOnly: string[];
  outOfScope: string[];
  acceptance: { id: string; text: string; verify: string }[];
  estimatedFiles?: number;
  reviewer?: string | null;
  locked: boolean;
  bug: string | null;
  fileName: string;
  filePath: string;
  folderPath: string;
  raw: string;
  hash: string;
  ok: boolean;
  issues: RuleFinding[];
  humanVerified: boolean;
  humanVerification?: { verifiedBy: string; verifiedAt: string; note?: string } | null;
  verifyPassed: boolean;
  verifyAt?: string | null;
  latestGate?: { passed: boolean; generatedAt: string } | null;
}

export interface BugSummaryView {
  id: string;
  title: string;
  project: string;
  projectName: string;
  projectFolder: string;
  status: BugStatus;
  statusLabel: string;
  severity: BugSeverity;
  severityLabel: string;
  fixMode: BugFixMode;
  fixModeLabel: string;
  owner: string;
  reporter: string;
  environment: string;
  affectedVersion: string;
  requirement: string | null;
  ddl: string | null;
  branch: string | null;
  branchMergedAt: string | null;
  mergeCommit: string | null;
  fixedVersion: string | null;
  rootCauseCategory: BugRootCauseCategory | null;
  acceptedBy: string | null;
  reopenedCount: number;
  progress: BugProgress;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  preview: string;
}

export interface BugDetailView extends BugSummaryView {
  folderPath: string;
  filePath: string;
  content: string;
  rootCause: string;
  reproVerified: boolean;
  reproCommand: string;
  acceptedAt: string | null;
  duplicateOf: string | null;
  closeReason: string;
  confirmedAt: string | null;
  linkedCards: BugLinkedCardView[];
  /** Cached `linked_cards` frontmatter (authoritative list is linkedCards). */
  linkedCardIds: string[];
  sections: {
    phenomenon: string;
    reproSteps: string;
    expected: string;
    actual: string;
    environmentEvidence: string;
    rootCauseAnalysis: string;
    fixPlan: string;
  };
  blockers: RuleFinding[];
  allowed: Record<BugAction, boolean>;
  allowedReasons: Partial<Record<BugAction, string>>;
  nextHint: string;
  /** Bug-scoped events in chronological append order (timeline). */
  events: { ts: string; event: string; card: string | null; data: Record<string, any> }[];
}

export interface BugListFilters {
  project?: string;
  status?: string;
  severity?: string;
  q?: string;
}

// ---------------------------------------------------------------------------
// linked cards & rule context
// ---------------------------------------------------------------------------

function linkedEntries(entries: CardFileEntry[], bugId: string): CardFileEntry[] {
  return entries
    .filter((e) => String(e.card.bug ?? '') === bugId)
    .sort((a, b) => a.card.id.localeCompare(b.card.id));
}

async function readLatestGate(projectDir: string, cardId: string): Promise<{ passed: boolean; generatedAt: string } | null> {
  try {
    const gateDir = projectPaths(projectDir).gateDir;
    const names = (await (await import('node:fs/promises')).readdir(gateDir))
      .filter((n) => n.startsWith(`${cardId}-`) && n.endsWith('.json'))
      .sort();
    if (!names.length) return null;
    const raw = await readTextFile(path.join(gateDir, names[names.length - 1]));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return { passed: !!parsed.passed, generatedAt: String(parsed.generatedAt ?? '') };
  } catch {
    return null;
  }
}

async function readGatePassed(projectDir: string, cardId: string): Promise<boolean | null> {
  const g = await readLatestGate(projectDir, cardId);
  return g ? g.passed : null;
}

async function buildLinkedCardViews(
  entries: CardFileEntry[],
  project: ProjectDescriptor,
  projectDir: string,
  config: Config,
  specMap: Record<string, { status: string; version: number }>,
  planText: (cardId: string) => string | null,
  bugIds: string[],
): Promise<{ views: BugLinkedCardView[]; summaries: BugCardSummary[] }> {
  const allIds = entries.map((e) => e.card.id);
  const views: BugLinkedCardView[] = [];
  const summaries: BugCardSummary[] = [];
  for (const e of entries) {
    const card = e.card;
    const res = checkCard(card, { config, allCardIds: allIds, specs: specMap, planText, bugIds }, e.parseIssues);
    const manualRaw = await readTextFile(path.join(projectPaths(projectDir).evidenceDir(card.id), 'manual.yaml')).catch(() => null);
    const manual = parseManualYaml(manualRaw, card.id);
    const humanVerified = hasHumanVerification(manual);
    const verifyRaw = await readTextFile(path.join(projectPaths(projectDir).evidenceDir(card.id), 'verify.json')).catch(() => null);
    const verify = parseVerifyJson(verifyRaw);
    const latestGate = await readLatestGate(projectDir, card.id);
    const filePath = path.relative(projectDir, e.filePath).replace(/\\/g, '/');
    views.push({
      id: card.id,
      title: card.title,
      type: card.type,
      status: card.status,
      risk: card.risk,
      size: card.size,
      dependsOn: [...card.dependsOn],
      writeScope: [...card.writeScope],
      readOnly: [...card.readOnly],
      outOfScope: [...card.outOfScope],
      acceptance: card.acceptance.map((a) => ({ ...a })),
      ...(card.estimatedFiles !== undefined ? { estimatedFiles: card.estimatedFiles } : {}),
      reviewer: card.reviewer ?? null,
      locked: !EDITABLE_DEP_STATUSES.includes(card.status),
      bug: card.bug ?? null,
      fileName: path.basename(e.filePath),
      filePath,
      folderPath: `${projectDisplayFolder(project)}/.gatelane/cards`,
      raw: e.raw,
      hash: e.hash,
      ok: res.ok,
      issues: res.issues,
      humanVerified,
      humanVerification: manual?.verification
        ? {
            verifiedBy: manual.verification.verified_by,
            verifiedAt: manual.verification.verified_at,
            ...(manual.verification.note ? { note: manual.verification.note } : {}),
          }
        : null,
      verifyPassed: !!verify?.passed,
      verifyAt: verify?.finished_at ?? null,
      latestGate,
    });
    summaries.push({
      id: card.id,
      type: card.type,
      status: card.status,
      ok: res.ok,
      humanVerified,
      verifyPassed: !!verify?.passed,
      bodyIncludesRepro: card.body.includes('复现步骤'),
      bodyIncludesRegression: card.body.includes('回归测试'),
      issues: res.issues,
    });
  }
  return { views, summaries };
}

async function bugDagIssues(root: string, bugId: string, linkedCards: BugLinkedCardView[]): Promise<RuleFinding[]> {
  const raw = await store.readBugDagYaml(root, bugId).catch(() => null);
  if (raw === null || !raw.trim()) return [];
  const parsed = parseRequirementDag(raw);
  if (!parsed.ok) {
    return [finding('BUG_DAG', 'error', `缺陷 DAG 解析失败：${parsed.error}`, { target: bugId, hint: '修正缺陷 DAG 后重试' })];
  }
  const linkedIds = new Set(linkedCards.map((c) => c.id));
  const missing = parsed.dag.cards.filter((id) => !linkedIds.has(id));
  if (missing.length) {
    return [
      finding('BUG_DAG', 'error', `缺陷 DAG 引用了不存在的修复卡：${missing.join('、')}`, {
        target: bugId,
        hint: '只把已关联当前缺陷的 bugfix 卡放入缺陷 DAG',
      }),
    ];
  }
  return [];
}

// ---------------------------------------------------------------------------
// detail / summary builders
// ---------------------------------------------------------------------------

function submitVerifyIssues(cards: BugCardSummary[]): RuleFinding[] {
  const out: RuleFinding[] = [];
  if (!cards.length) {
    out.push(finding('BUG_VERIFY', 'error', '还没有关联修复任务卡，无法提交验证', { hint: '先生成并完成修复卡' }));
    return out;
  }
  const notDone = cards.filter((c) => c.status !== 'done');
  if (notDone.length) {
    out.push(finding('BUG_VERIFY', 'error', `存在未验收完毕的修复卡：${notDone.map((c) => c.id).join('、')}`, { hint: '所有关联卡必须到达「验收完毕」（done）' }));
  }
  const notVerified = cards.filter((c) => c.status === 'done' && !c.humanVerified);
  if (notVerified.length) {
    out.push(finding('BUG_VERIFY', 'error', `修复卡缺少人工验证：${notVerified.map((c) => c.id).join('、')}`, { hint: '每张修复卡完成前必须有人工验证记录' }));
  }
  const noVerify = cards.filter((c) => !c.verifyPassed);
  if (noVerify.length) {
    out.push(finding('BUG_VERIFY', 'error', `修复卡缺少通过的 verify 证据：${noVerify.map((c) => c.id).join('、')}`, { hint: '运行 gatelane verify 并确保 verify.json passed=true' }));
  }
  const c015 = cards.filter((c) => c.issues.some((i) => i.level === 'error' && i.rule === 'C015'));
  if (c015.length) {
    out.push(finding('BUG_VERIFY', 'error', `修复卡 C015 校验未通过：${c015.map((c) => c.id).join('、')}`, { hint: '修正关联缺陷与根因/回归测试说明' }));
  }
  return out;
}

function nextHintForBug(bug: Bug, blockers: RuleFinding[], progress: BugProgress, linkedCount: number): string {
  switch (bug.status) {
    case 'new': {
      const errs = blockers.filter((b) => ['B001', 'B002', 'B003'].includes(b.rule) && b.level === 'error');
      if (errs.length) return `待分诊：确认前还需补齐 ${errs.map((e) => e.message).join('；')}`;
      return '待分诊：缺陷信息已齐全，可确认缺陷（confirm）；确认后进入复现定位或 hotfix 快速通道。';
    }
    case 'confirmed':
      if (bug.fixMode === 'hotfix') {
        const errs = blockers.filter((b) => b.rule === 'B004' && b.level === 'error');
        return errs.length
          ? `hotfix 快速通道：开始修复前还需 ${errs[0].message}`
          : 'hotfix 快速通道：生成修复卡并关联有效分支后可直接开始修复（跳过复现定位，其余门禁不跳过）。';
      }
      return '已确认：开始复现定位（analyze），补齐复现记录、根因分析与回归测试方案，或直接生成修复卡。';
    case 'analyzing': {
      const errs = blockers.filter((b) => b.rule === 'B004' && b.level === 'error');
      if (!linkedCount) return '复现定位：请生成修复任务卡（bug split），填写根因/复现命令并关联修复分支后再开始修复。';
      if (errs.length) return `开始修复前还需：${errs.map((e) => e.message).join('；')}`;
      return '复现定位：修复卡、分支与根因/复现记录已就绪，可开始修复（start）。';
    }
    case 'fixing':
      return linkedCount
        ? `修复中：关联修复卡已验收 ${progress.done}/${progress.total}，人工验证 ${progress.verified}/${progress.total}；全部 done 且人工验证后提交验证（submit-verify）。`
        : '修复中：尚未关联修复卡，请先生成修复任务卡。';
    case 'verifying': {
      const errs = blockers.filter((b) => b.rule === 'B005' && b.level === 'error');
      if (errs.length) return `待验证：关闭前还需 ${errs.map((e) => e.message).join('；')}`;
      return '待验证：关闭门禁已满足，可关闭缺陷（close）。';
    }
    case 'closed':
      return '缺陷已关闭。如问题复现可重新打开（reopen，需填写原因），重开后需补充新的回归卡或修复卡。';
    case 'rejected':
    case 'wontfix':
      return `已标记「${BUG_STATUS_LABELS[bug.status]}」；如需继续处理可重新打开（reopen，需填写原因）。`;
    case 'duplicate':
      return `重复缺陷${bug.duplicateOf ? `，主缺陷：${bug.duplicateOf}` : ''}；不可直接重开。`;
    default:
      return '';
  }
}

async function buildDetail(root: string, ws: WorkspaceDescriptor, bug: Bug): Promise<BugDetailView> {
  const project = findProject(ws, bug.project);
  const projectFolder = project ? projectDisplayFolder(project) : bug.project;
  const projectName = project ? project.name : bug.project;
  let config: Config = defaultConfig({ projectName: path.basename(root) });
  let specMap: Record<string, { status: string; version: number }> = {};
  let planText: (cardId: string) => string | null = () => null;
  let entries: CardFileEntry[] = [];
  let views: BugLinkedCardView[] = [];
  let summaries: BugCardSummary[] = [];
  let branchExistsValue: boolean | null = null;
  if (project) {
    entries = await readProjectCards(project.dir).catch(() => []);
    config = (await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: project.name }) }))).config;
    specMap = (await readSpecs(project.dir).catch(() => ({ specs: [], map: {} }))).map;
    planText = planTextReader(project.dir);
    const allBugIds = await store.listBugIds(root);
    const linked = linkedEntries(entries, bug.id);
    const built = await buildLinkedCardViews(linked, project, project.dir, config, specMap, planText, allBugIds);
    views = built.views;
    summaries = built.summaries;
    if (bug.branch) {
      const repoRoot = await resolveRepoRoot(project.dir).catch(() => null);
      branchExistsValue = repoRoot ? await branchExists(repoRoot, bug.branch).catch(() => false) : false;
    }
  }
  const progress = computeBugProgress(views.map((c) => ({ status: c.status, humanVerified: c.humanVerified })));
  const otherBugIds = (await store.listBugIds(root)).filter((id) => id !== bug.id);
  const dagIssues = project ? await bugDagIssues(root, bug.id, views) : [];
  const blockers = runBugRules(bug, {
    cards: summaries,
    branchExists: branchExistsValue,
    dagIssues,
    otherBugIds,
  });
  const errorsOf = (ruleIds: string[]) => blockers.filter((b) => ruleIds.includes(b.rule) && b.level === 'error');
  const verifyIssues = bug.status === 'fixing' ? submitVerifyIssues(summaries) : [];
  const completionIssues: RuleFinding[] = [];
  if (bug.status === 'verifying') {
    if (!summaries.length) completionIssues.push(finding('BUG_MERGE', 'error', '还没有关联修复任务卡，无法合并分支'));
    for (const c of summaries) {
      if (c.status !== 'done') completionIssues.push(finding('BUG_MERGE', 'error', `修复卡 ${c.id} 尚未验收完毕（当前 ${c.status}）`));
      else if (!c.humanVerified) completionIssues.push(finding('BUG_MERGE', 'error', `修复卡 ${c.id} 缺少人工验证记录`));
    }
  }
  const allowed = {} as Record<BugAction, boolean>;
  const allowedReasons: Partial<Record<BugAction, string>> = {};
  for (const action of BUG_ACTIONS) {
    const perm = canPerformBug(bug, action);
    let ok = perm.ok;
    let reason = perm.reason;
    if (ok) {
      const gate = (issues: RuleFinding[], fallback: string) => {
        const f = issues.filter((i) => i.level === 'error');
        if (f.length) {
          ok = false;
          reason = `${fallback}：${f[0].message}`;
        }
      };
      if (action === 'confirm') gate(errorsOf(['B001', 'B002', 'B003']), '确认校验未通过');
      if (action === 'start') gate(errorsOf(['B004']), '开始修复校验未通过');
      if (action === 'submitVerify') gate(verifyIssues, '提交验证校验未通过');
      if (action === 'mergeBranch') gate(completionIssues, '合并分支校验未通过');
      if (action === 'close') gate(errorsOf(['B005']), '关闭门禁未满足');
    }
    allowed[action] = ok;
    if (!ok && reason) allowedReasons[action] = reason;
  }
  const sectionsRaw = readBugSections(bug.content);
  const ea = readExpectedActual(sectionsRaw.expectedActual);
  const nextHint = nextHintForBug(bug, blockers, progress, views.length);
  const summary = summarizeCore(bug, projectName, projectFolder, progress, views.length);
  const allEvents = await readEvents(workspacePaths(root).workspaceEvents).catch(() => []);
  const bugEvents = allEvents
    .filter((e) => e.card === bug.id && String(e.event).startsWith('bug_'))
    .map((e) => ({ ts: e.ts, event: e.event, card: e.card, data: e.data ?? {} }));

  return {
    ...summary,
    folderPath: `.gatelane/bugs/${bug.id}`,
    filePath: bug.filePath,
    content: bug.content,
    rootCause: bug.rootCause,
    reproVerified: !!bug.reproVerified,
    reproCommand: bug.reproCommand ?? '',
    acceptedAt: bug.acceptedAt ?? null,
    duplicateOf: bug.duplicateOf ?? null,
    closeReason: bug.closeReason ?? '',
    confirmedAt: bug.confirmedAt ?? null,
    linkedCards: views,
    linkedCardIds: [...(bug.linkedCards ?? [])],
    sections: {
      phenomenon: sectionsRaw.phenomenon,
      reproSteps: sectionsRaw.reproSteps,
      expected: ea.expected,
      actual: ea.actual,
      environmentEvidence: sectionsRaw.environmentEvidence,
      rootCauseAnalysis: sectionsRaw.rootCauseAnalysis,
      fixPlan: sectionsRaw.fixPlan,
    },
    blockers,
    allowed,
    allowedReasons,
    nextHint,
    events: bugEvents,
  };
}

function summarizeCore(
  bug: Bug,
  projectName: string,
  projectFolder: string,
  progress: BugProgress,
  linkedCount: number,
): BugSummaryView {
  return {
    id: bug.id,
    title: bug.title,
    project: bug.project,
    projectName,
    projectFolder,
    status: bug.status,
    statusLabel: BUG_STATUS_LABELS[bug.status] ?? bug.status,
    severity: bug.severity,
    severityLabel: BUG_SEVERITY_LABELS[bug.severity] ?? String(bug.severity),
    fixMode: bug.fixMode,
    fixModeLabel: BUG_FIX_MODE_LABELS[bug.fixMode] ?? String(bug.fixMode),
    owner: bug.owner ?? '',
    reporter: bug.reporter ?? '',
    environment: bug.environment ?? '',
    affectedVersion: bug.affectedVersion ?? '',
    requirement: bug.requirement ?? null,
    ddl: bug.ddl ?? null,
    branch: bug.branch ?? null,
    branchMergedAt: bug.branchMergedAt ?? null,
    mergeCommit: bug.mergeCommit ?? null,
    fixedVersion: bug.fixedVersion ?? null,
    rootCauseCategory: bug.rootCauseCategory ?? null,
    acceptedBy: bug.acceptedBy ?? null,
    reopenedCount: Number(bug.reopenedCount ?? 0),
    progress: { ...progress, total: progress.total || linkedCount },
    createdAt: bug.createdAt,
    updatedAt: bug.updatedAt,
    closedAt: bug.closedAt ?? null,
    preview: previewOf(bug.content),
  };
}

// ---------------------------------------------------------------------------
// queries
// ---------------------------------------------------------------------------

export async function svcListBugs(
  root: string,
  filters: BugListFilters = {},
): Promise<{ bugs: BugSummaryView[]; counts: Record<BugStatus, number>; total: number }> {
  const ws = await loadWorkspace(root);
  const bugs = await store.listBugs(root);
  const entriesByProject = new Map<string, CardFileEntry[]>();
  for (const p of ws.projects) entriesByProject.set(p.id, await readProjectCards(p.dir).catch(() => []));
  const counts = Object.fromEntries(BUG_STATUSES.map((s) => [s, 0])) as Record<BugStatus, number>;
  const views: BugSummaryView[] = [];
  for (const bug of bugs) {
    counts[bug.status] = (counts[bug.status] ?? 0) + 1;
    const project = findProject(ws, bug.project);
    const entries = entriesByProject.get(bug.project) ?? [];
    const linked = bug.project ? linkedEntries(entries, bug.id) : [];
    const progress = computeBugProgress(linked.map((e) => ({ status: e.card.status, humanVerified: false })));
    views.push(summarizeCore(bug, project?.name ?? bug.project, project ? projectDisplayFolder(project) : bug.project, progress, linked.length));
  }
  const q = String(filters.q ?? '').trim().toLowerCase();
  let list = views;
  if (filters.project) list = list.filter((b) => b.project === filters.project);
  if (filters.status) list = list.filter((b) => b.status === filters.status);
  if (filters.severity) list = list.filter((b) => b.severity === filters.severity);
  if (q) {
    list = list.filter((b) =>
      [b.id, b.title, b.owner, b.reporter, b.environment, b.affectedVersion, b.projectName, b.rootCauseCategory ?? '', b.ddl ?? '']
        .join('\n')
        .toLowerCase()
        .includes(q),
    );
  }
  list.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || b.id.localeCompare(a.id));
  return { bugs: list, counts, total: list.length };
}

export async function svcGetBug(root: string, id: string): Promise<BugDetailView | null> {
  const ws = await loadWorkspace(root);
  const bug = await store.loadBug(root, id);
  if (!bug) return null;
  return buildDetail(root, ws, bug);
}

/** Load bug + workspace + project; throws NOT_FOUND/VALIDATION when missing. */
export async function loadBugContext(root: string, id: string): Promise<{ ws: WorkspaceDescriptor; bug: Bug; project: ProjectDescriptor | undefined }> {
  const ws = await loadWorkspace(root);
  const bug = await store.loadBug(root, id);
  if (!bug) throw new GatelaneError('NOT_FOUND', `缺陷不存在：${id}`, '运行 gatelane bug list 查看可用缺陷');
  const project = findProject(ws, bug.project);
  return { ws, bug, project };
}

// ---------------------------------------------------------------------------
// create / save / ddl
// ---------------------------------------------------------------------------

export interface CreateBugInput {
  title: string;
  project: string;
  severity?: string;
  fixMode?: string;
  owner?: string;
  reporter?: string;
  environment?: string;
  affectedVersion?: string;
  requirement?: string | null;
  ddl?: string | null;
  content?: string;
  phenomenon?: string;
  reproSteps?: string;
  expected?: string;
  actual?: string;
  evidence?: string;
}

async function resolveRequirementLink(root: string, requirement: unknown): Promise<string | null> {
  if (requirement === null || requirement === undefined) return null;
  const s = String(requirement).trim();
  if (!s) return null;
  const req = await reqStore.loadRequirement(root, s);
  if (!req) throw new GatelaneError('VALIDATION', `关联的需求不存在：${s}`, '选择工作台中已有的需求 ID，或留空');
  return s;
}

function applySectionFields(
  content: string,
  fields: {
    phenomenon?: string;
    reproSteps?: string;
    expected?: string;
    actual?: string;
    evidence?: string;
    rootCauseAnalysis?: string;
    fixPlan?: string;
  },
): { content: string; changed: boolean } {
  const sections = readBugSections(content);
  const updates: Parameters<typeof updateBugSections>[1] = {};
  if (fields.phenomenon !== undefined) updates.phenomenon = fields.phenomenon;
  if (fields.reproSteps !== undefined) updates.reproSteps = fields.reproSteps;
  if (fields.evidence !== undefined) updates.environmentEvidence = fields.evidence;
  if (fields.rootCauseAnalysis !== undefined) updates.rootCauseAnalysis = fields.rootCauseAnalysis;
  if (fields.fixPlan !== undefined) updates.fixPlan = fields.fixPlan;
  if (fields.expected !== undefined || fields.actual !== undefined) {
    const ea = readExpectedActual(sections.expectedActual);
    updates.expectedActual = renderExpectedActual(fields.expected ?? ea.expected, fields.actual ?? ea.actual);
  }
  if (!Object.keys(updates).length) return { content, changed: false };
  return { content: updateBugSections(content, updates), changed: true };
}

export async function svcCreateBug(root: string, input: CreateBugInput): Promise<BugDetailView> {
  const ws = await loadWorkspace(root);
  const title = String(input.title ?? '').trim();
  if (!title) badRequest('缺陷标题不能为空', '填写缺陷标题后再保存');
  const project = findProject(ws, String(input.project ?? ''));
  if (!project) {
    const available = ws.projects.map((p) => p.id).join('、') || '（当前工作台未发现项目）';
    badRequest(`目标项目不存在：${input.project || '(未选择)'}`, `可选项目：${available}`);
  }
  const severity = String(input.severity ?? 'S3') as BugSeverity;
  if (!(BUG_SEVERITIES as string[]).includes(severity)) {
    badRequest(`严重级别非法：${severity}`, `可选值：${BUG_SEVERITIES.join(' / ')}`);
  }
  const fixMode = String(input.fixMode ?? 'standard') as BugFixMode;
  if (!(BUG_FIX_MODES as string[]).includes(fixMode)) {
    badRequest(`修复方式非法：${fixMode}`, '可选值：standard / hotfix');
  }
  if (fixMode === 'hotfix' && !['S1', 'S2'].includes(severity)) {
    badRequest('hotfix 仅允许 S1/S2 缺陷', '调整严重级别为 S1/S2，或将修复方式改为 standard');
  }
  const requirement = await resolveRequirementLink(root, input.requirement);
  const ddl = normalizeDeadline(input.ddl);
  let content = input.content !== undefined && input.content !== null && String(input.content).trim()
    ? String(input.content).replace(/\r\n/g, '\n')
    : defaultBugContent(title);
  const applied = applySectionFields(content, {
    ...(input.phenomenon !== undefined ? { phenomenon: input.phenomenon } : {}),
    ...(input.reproSteps !== undefined ? { reproSteps: input.reproSteps } : {}),
    ...(input.expected !== undefined ? { expected: input.expected } : {}),
    ...(input.actual !== undefined ? { actual: input.actual } : {}),
    ...(input.evidence !== undefined ? { evidence: input.evidence } : {}),
  });
  content = applied.content;
  const bug = await store.createBugFiles(root, {
    title,
    project: project.id,
    severity,
    fixMode,
    owner: input.owner?.trim() || 'owner',
    reporter: input.reporter?.trim() || input.owner?.trim() || 'owner',
    environment: input.environment?.trim() || '',
    affectedVersion: input.affectedVersion?.trim() || '',
    requirement,
    ddl,
    content,
  });
  await appendWorkspaceEvent(root, 'bug_created', { project: project.id, title, severity, fix_mode: fixMode }, bug.id);
  return buildDetail(root, ws, bug);
}

export interface SaveBugInput {
  title?: string;
  severity?: string;
  fixMode?: string;
  owner?: string;
  reporter?: string;
  environment?: string;
  affectedVersion?: string;
  requirement?: string | null;
  rootCause?: string;
  rootCauseCategory?: string | null;
  reproVerified?: boolean;
  reproCommand?: string;
  fixedVersion?: string | null;
  content?: string;
  phenomenon?: string;
  reproSteps?: string;
  expected?: string;
  actual?: string;
  evidence?: string;
  rootCauseAnalysis?: string;
  fixPlan?: string;
}

export async function svcSaveBug(root: string, id: string, input: SaveBugInput): Promise<BugDetailView> {
  const { ws, bug } = await loadBugContext(root, id);
  const perm = canPerformBug(bug, 'save');
  if (!perm.ok) badRequest(perm.reason ?? '当前状态不可保存');
  const changedFields: string[] = [];
  if (input.title !== undefined) {
    const t = String(input.title).trim();
    if (!t) badRequest('缺陷标题不能为空');
    if (t !== bug.title) {
      bug.title = t;
      changedFields.push('title');
    }
  }
  if (input.severity !== undefined) {
    const s = String(input.severity) as BugSeverity;
    if (!(BUG_SEVERITIES as string[]).includes(s)) badRequest(`严重级别非法：${s}`, `可选值：${BUG_SEVERITIES.join(' / ')}`);
    if (s !== bug.severity) {
      bug.severity = s;
      changedFields.push('severity');
    }
  }
  if (input.fixMode !== undefined) {
    const m = String(input.fixMode) as BugFixMode;
    if (!(BUG_FIX_MODES as string[]).includes(m)) badRequest(`修复方式非法：${m}`, '可选值：standard / hotfix');
    if (m !== bug.fixMode) {
      bug.fixMode = m;
      changedFields.push('fix_mode');
    }
  }
  if (bug.fixMode === 'hotfix' && !['S1', 'S2'].includes(bug.severity)) {
    badRequest(`hotfix 仅允许 S1/S2 缺陷（当前 ${bug.severity}）`, '调整严重级别为 S1/S2，或将修复方式改为 standard');
  }
  if (input.owner !== undefined) {
    bug.owner = String(input.owner).trim();
    changedFields.push('owner');
  }
  if (input.reporter !== undefined) {
    bug.reporter = String(input.reporter).trim() || bug.reporter;
    changedFields.push('reporter');
  }
  if (input.environment !== undefined) {
    bug.environment = String(input.environment).trim();
    changedFields.push('environment');
  }
  if (input.affectedVersion !== undefined) {
    bug.affectedVersion = String(input.affectedVersion).trim();
    changedFields.push('affected_version');
  }
  if (input.requirement !== undefined) {
    bug.requirement = await resolveRequirementLink(root, input.requirement);
    changedFields.push('requirement');
  }
  if (input.rootCause !== undefined) {
    bug.rootCause = String(input.rootCause).trim();
    changedFields.push('root_cause');
  }
  if (input.rootCauseCategory !== undefined) {
    const c = input.rootCauseCategory === null || input.rootCauseCategory === '' ? null : (String(input.rootCauseCategory) as BugRootCauseCategory);
    if (c && !(BUG_ROOT_CAUSE_CATEGORIES as string[]).includes(c)) {
      badRequest(`根因分类非法：${c}`, `可选值：${BUG_ROOT_CAUSE_CATEGORIES.join(' / ')}`);
    }
    bug.rootCauseCategory = c;
    changedFields.push('root_cause_category');
  }
  if (input.reproVerified !== undefined) {
    bug.reproVerified = !!input.reproVerified;
    changedFields.push('repro_verified');
  }
  if (input.reproCommand !== undefined) {
    bug.reproCommand = String(input.reproCommand).trim();
    changedFields.push('repro_command');
  }
  if (input.fixedVersion !== undefined) {
    bug.fixedVersion = input.fixedVersion === null || !String(input.fixedVersion).trim() ? null : String(input.fixedVersion).trim();
    changedFields.push('fixed_version');
  }
  let contentChanged = false;
  if (input.content !== undefined && typeof input.content === 'string') {
    bug.content = input.content.replace(/\r\n/g, '\n');
    contentChanged = true;
    changedFields.push('content');
  }
  const applied = applySectionFields(bug.content, {
    ...(input.phenomenon !== undefined ? { phenomenon: input.phenomenon } : {}),
    ...(input.reproSteps !== undefined ? { reproSteps: input.reproSteps } : {}),
    ...(input.expected !== undefined ? { expected: input.expected } : {}),
    ...(input.actual !== undefined ? { actual: input.actual } : {}),
    ...(input.evidence !== undefined ? { evidence: input.evidence } : {}),
    ...(input.rootCauseAnalysis !== undefined ? { rootCauseAnalysis: input.rootCauseAnalysis } : {}),
    ...(input.fixPlan !== undefined ? { fixPlan: input.fixPlan } : {}),
  });
  if (applied.changed) {
    bug.content = applied.content;
    contentChanged = true;
    changedFields.push('sections');
  }
  bug.updatedAt = isoNow(new Date());
  await store.writeBug(root, bug, { contentChanged });
  await appendWorkspaceEvent(root, 'bug_updated', { project: bug.project, fields: [...new Set(changedFields)] }, bug.id);
  return buildDetail(root, ws, bug);
}

/** Manually set or clear a bug's DDL (deadline); allowed in any status. */
export async function svcSetBugDdl(
  root: string,
  id: string,
  ddlInput: unknown,
): Promise<{ detail: BugDetailView; ddl: string | null; previous: string | null }> {
  const { ws, bug } = await loadBugContext(root, id);
  const next = normalizeDeadline(ddlInput);
  const previous = bug.ddl ?? null;
  if (next !== previous) {
    bug.ddl = next;
    bug.updatedAt = isoNow();
    await store.writeBug(root, bug);
    await appendWorkspaceEvent(root, 'bug_ddl_set', { project: bug.project, ddl: next, previous }, bug.id);
  }
  return { detail: await buildDetail(root, ws, bug), ddl: next, previous };
}

// ---------------------------------------------------------------------------
// triage actions
// ---------------------------------------------------------------------------

function assertPerm(bug: Bug, action: BugAction): void {
  const perm = canPerformBug(bug, action);
  if (!perm.ok) badRequest(perm.reason ?? `当前状态不可执行 ${action}`);
}

export async function svcConfirmBug(
  root: string,
  id: string,
  input: { owner?: string; severity?: string; fixMode?: string; title?: string; content?: string } = {},
): Promise<BugDetailView> {
  const { ws, bug } = await loadBugContext(root, id);
  assertPerm(bug, 'confirm');
  if (input.title !== undefined && input.title.trim()) bug.title = input.title.trim();
  if (input.content !== undefined) bug.content = input.content.replace(/\r\n/g, '\n');
  if (input.owner !== undefined) bug.owner = input.owner.trim();
  if (input.severity !== undefined) {
    const s = String(input.severity) as BugSeverity;
    if (!(BUG_SEVERITIES as string[]).includes(s)) badRequest(`严重级别非法：${s}`, `可选值：${BUG_SEVERITIES.join(' / ')}`);
    bug.severity = s;
  }
  if (input.fixMode !== undefined) {
    const m = String(input.fixMode) as BugFixMode;
    if (!(BUG_FIX_MODES as string[]).includes(m)) badRequest(`修复方式非法：${m}`, '可选值：standard / hotfix');
    bug.fixMode = m;
  }
  const issues = bugRulesFor(['B001', 'B002', 'B003'], bug);
  if (issues.some((i) => i.level === 'error')) throwIssues('缺陷确认校验未通过', issues);
  const now = new Date();
  bug.status = 'confirmed';
  bug.confirmedAt = isoNow(now);
  bug.updatedAt = isoNow(now);
  await store.writeBug(root, bug, { contentChanged: input.content !== undefined });
  await appendWorkspaceEvent(root, 'bug_confirmed', { project: bug.project, by: bug.owner || 'owner', severity: bug.severity, fix_mode: bug.fixMode }, bug.id, now);
  return buildDetail(root, ws, bug);
}

async function markBugNotBug(
  root: string,
  id: string,
  target: 'rejected' | 'wontfix' | 'duplicate',
  input: { reason?: unknown; of?: unknown },
): Promise<BugDetailView> {
  const { ws, bug } = await loadBugContext(root, id);
  assertPerm(bug, target === 'duplicate' ? 'duplicate' : target === 'rejected' ? 'reject' : 'wontfix');
  const reason = String(input.reason ?? '').trim();
  const duplicateOf = target === 'duplicate' ? String(input.of ?? '').trim() || null : bug.duplicateOf ?? null;
  const otherBugIds = (await store.listBugIds(root)).filter((x) => x !== bug.id);
  const draft: Bug = { ...bug, status: target, closeReason: reason, duplicateOf };
  const issues = bugRulesFor(['B006'], draft, { reason, otherBugIds });
  if (issues.some((i) => i.level === 'error')) throwIssues('缺陷状态校验未通过', issues);
  const now = new Date();
  bug.status = target;
  bug.closeReason = reason;
  if (target === 'duplicate') bug.duplicateOf = duplicateOf;
  bug.closedAt = isoNow(now);
  bug.updatedAt = isoNow(now);
  await store.writeBug(root, bug);
  const event = target === 'duplicate' ? 'bug_duplicated' : target === 'rejected' ? 'bug_rejected' : 'bug_wontfix';
  await appendWorkspaceEvent(root, event, { project: bug.project, reason, ...(target === 'duplicate' ? { duplicate_of: duplicateOf } : {}) }, bug.id, now);
  return buildDetail(root, ws, bug);
}

export async function svcRejectBug(root: string, id: string, input: { reason?: unknown }): Promise<BugDetailView> {
  return markBugNotBug(root, id, 'rejected', input);
}

export async function svcDuplicateBug(root: string, id: string, input: { of?: unknown; reason?: unknown }): Promise<BugDetailView> {
  return markBugNotBug(root, id, 'duplicate', input);
}

export async function svcWontfixBug(root: string, id: string, input: { reason?: unknown }): Promise<BugDetailView> {
  return markBugNotBug(root, id, 'wontfix', input);
}

export async function svcAnalyzeBug(root: string, id: string): Promise<BugDetailView> {
  const { ws, bug } = await loadBugContext(root, id);
  assertPerm(bug, 'analyze');
  const now = new Date();
  bug.status = 'analyzing';
  bug.updatedAt = isoNow(now);
  await store.writeBug(root, bug);
  await appendWorkspaceEvent(root, 'bug_analysis_started', { project: bug.project }, bug.id, now);
  return buildDetail(root, ws, bug);
}

// ---------------------------------------------------------------------------
// split → bugfix cards
// ---------------------------------------------------------------------------

export interface SplitBugInput {
  cards?: number;
  writeScope?: string[] | string;
  verifyCommands?: string[] | string;
  fixScope?: string;
  dependsOn?: string[];
  count?: number;
}

export interface BugCardGenResult {
  id: string;
  title: string;
  fileName: string;
  ok: boolean;
  issues: RuleFinding[];
}

export interface SplitBugResult {
  ok: boolean;
  cards: BugCardGenResult[];
  issues: RuleFinding[];
  detail: BugDetailView;
}

function toList(v: string[] | string | undefined): string[] {
  if (v === undefined) return [];
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  return String(v)
    .split(/[,，]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export async function svcSplitBug(root: string, id: string, input: SplitBugInput = {}): Promise<SplitBugResult> {
  const { ws, bug, project } = await loadBugContext(root, id);
  assertPerm(bug, 'split');
  if (!project) badRequest(`目标项目不存在：${bug.project}`);
  const entries = await readProjectCards(project.dir).catch(() => []);
  const { config } = await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: project.name }) }));
  const { map: specMap } = await readSpecs(project.dir).catch(() => ({ specs: [], map: {} }));
  const planText = planTextReader(project.dir);
  const allBugIds = await store.listBugIds(root);
  const count = Math.max(1, Math.min(10, Math.floor(Number(input.cards ?? input.count ?? 1) || 1)));
  const generated: GeneratedBugfixCard[] = generateBugfixCards({
    bug,
    existingCards: entries.map((e) => e.card),
    config,
    specs: specMap,
    planText,
    bugIds: allBugIds,
    count,
    writeScope: toList(input.writeScope),
    verifyCommands: toList(input.verifyCommands),
    fixScope: input.fixScope,
    dependsOn: Array.isArray(input.dependsOn) ? input.dependsOn.map(String) : [],
  });
  const cardsDir = projectPaths(project.dir).cards;
  await ensureDir(cardsDir);
  for (const c of generated) {
    await writeFileAtomic(path.join(cardsDir, c.fileName), c.raw);
  }
  const now = new Date();
  const afterEntries = await readProjectCards(project.dir).catch(() => []);
  const linkedIds = linkedEntries(afterEntries, bug.id).map((e) => e.card.id);
  bug.linkedCards = [...new Set(linkedIds)].sort();
  bug.updatedAt = isoNow(now);
  await store.writeBug(root, bug);
  const issues = generated.flatMap((c) => c.issues);
  await appendWorkspaceEvent(
    root,
    'bug_cards_created',
    { project: bug.project, cards: generated.map((c) => c.id), count: generated.length, okCount: generated.filter((c) => c.ok).length },
    bug.id,
    now,
  );
  for (const c of generated) {
    await appendEvent(projectPaths(project.dir).events, makeEvent('card_imported', { bug: bug.id, source: 'bug-split', ok: c.ok }, c.id, now)).catch(() => {});
  }
  return {
    ok: true,
    cards: generated.map((c) => ({ id: c.id, title: c.title, fileName: c.fileName, ok: c.ok, issues: c.issues })),
    issues,
    detail: await buildDetail(root, ws, bug),
  };
}

// ---------------------------------------------------------------------------
// fixing / verification / close / reopen
// ---------------------------------------------------------------------------

export interface BugActionResult {
  ok: boolean;
  issues: RuleFinding[];
  detail: BugDetailView;
  promoted?: string[];
  merge?: { source: string; target: string; mode: 'no-ff' | 'ff-only'; commit: string | null; summary: string | null };
}

export async function svcStartBug(root: string, id: string): Promise<BugActionResult> {
  const { ws, bug, project } = await loadBugContext(root, id);
  const perm = canPerformBug(bug, 'start');
  if (!perm.ok) {
    return { ok: false, issues: [finding('BUG', 'error', perm.reason ?? '当前状态不可开始修复', { target: bug.id })], detail: await buildDetail(root, ws, bug) };
  }
  if (!project) {
    return { ok: false, issues: [finding('B004', 'error', `目标项目不存在：${bug.project}`, { target: bug.id })], detail: await buildDetail(root, ws, bug) };
  }
  const entries = await readProjectCards(project.dir).catch(() => []);
  const linked = linkedEntries(entries, id);
  const { config } = await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: project.name }) }));
  const { map: specMap } = await readSpecs(project.dir).catch(() => ({ specs: [], map: {} }));
  const planText = planTextReader(project.dir);
  const allBugIds = await store.listBugIds(root);
  const built = await buildLinkedCardViews(linked, project, project.dir, config, specMap, planText, allBugIds);
  let branchExistsValue: boolean | null = null;
  if (bug.branch) {
    const repoRoot = await resolveRepoRoot(project.dir).catch(() => null);
    branchExistsValue = repoRoot ? await branchExists(repoRoot, bug.branch).catch(() => false) : false;
  }
  const dagIssues = await bugDagIssues(root, id, built.views);
  const issues = bugRulesFor(['B004'], { ...bug, branch: bug.branch }, { cards: built.summaries, branchExists: branchExistsValue, dagIssues });
  const allDone = linked.length > 0 && linked.every((e) => e.card.status === 'done');
  if (allDone) {
    issues.push(
      finding('B004', 'error', '所有关联修复卡均已验收完毕，重开后需先补充新的回归卡或修复卡再开始修复', {
        target: bug.id,
        hint: '执行 gatelane bug split <id> 生成新的修复/回归卡后重试',
      }),
    );
  }
  if (issues.some((i) => i.level === 'error')) {
    return { ok: false, issues, detail: await buildDetail(root, ws, bug) };
  }
  const now = new Date();
  const nowIso = isoNow(now);
  const promoted: string[] = [];
  for (const e of linked) {
    if (e.card.status !== 'backlog') continue;
    const rawOut = updateFrontmatterStatus(e.raw, 'ready');
    await writeFileAtomic(e.filePath, rawOut);
    await appendEvent(projectPaths(project.dir).events, makeEvent('card_status', { from: 'backlog', to: 'ready', by: 'bug-start' }, e.card.id, now));
    promoted.push(e.card.id);
  }
  bug.status = 'fixing';
  bug.updatedAt = nowIso;
  await store.writeBug(root, bug);
  await appendWorkspaceEvent(root, 'bug_fix_started', { project: bug.project, cards: linked.map((e) => e.card.id), promoted }, bug.id, now);
  return { ok: true, issues: [], promoted, detail: await buildDetail(root, ws, bug) };
}

function updateFrontmatterStatus(raw: string, status: string): string {
  return updateFrontmatterFields(raw, { status });
}

export async function svcSubmitBugVerify(root: string, id: string): Promise<BugActionResult> {
  const { ws, bug, project } = await loadBugContext(root, id);
  const perm = canPerformBug(bug, 'submitVerify');
  if (!perm.ok) {
    return { ok: false, issues: [finding('BUG', 'error', perm.reason ?? '当前状态不可提交验证', { target: bug.id })], detail: await buildDetail(root, ws, bug) };
  }
  if (!project) {
    return { ok: false, issues: [finding('BUG_VERIFY', 'error', `目标项目不存在：${bug.project}`, { target: bug.id })], detail: await buildDetail(root, ws, bug) };
  }
  const entries = await readProjectCards(project.dir).catch(() => []);
  const linked = linkedEntries(entries, id);
  const { config } = await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: project.name }) }));
  const { map: specMap } = await readSpecs(project.dir).catch(() => ({ specs: [], map: {} }));
  const planText = planTextReader(project.dir);
  const allBugIds = await store.listBugIds(root);
  const built = await buildLinkedCardViews(linked, project, project.dir, config, specMap, planText, allBugIds);
  const issues = submitVerifyIssues(built.summaries);
  if (issues.length) {
    return { ok: false, issues, detail: await buildDetail(root, ws, bug) };
  }
  const now = new Date();
  bug.status = 'verifying';
  bug.updatedAt = isoNow(now);
  await store.writeBug(root, bug);
  await appendWorkspaceEvent(root, 'bug_verify_submitted', { project: bug.project, cards: linked.map((e) => e.card.id) }, bug.id, now);
  return { ok: true, issues: [], detail: await buildDetail(root, ws, bug) };
}

export async function svcRejectBugVerification(root: string, id: string, input: { reason?: unknown }): Promise<BugActionResult> {
  const { ws, bug } = await loadBugContext(root, id);
  const perm = canPerformBug(bug, 'rejectVerification');
  if (!perm.ok) {
    return { ok: false, issues: [finding('BUG', 'error', perm.reason ?? '当前状态不可退回修复', { target: bug.id })], detail: await buildDetail(root, ws, bug) };
  }
  const reason = String(input?.reason ?? '').trim();
  if (!reason) {
    return { ok: false, issues: [finding('BUG_VERIFY', 'error', '验证不通过必须填写原因', { target: bug.id, hint: '提供 --reason "<回归失败 / 验收不通过原因>"' })], detail: await buildDetail(root, ws, bug) };
  }
  const now = new Date();
  bug.status = 'fixing';
  bug.updatedAt = isoNow(now);
  await store.writeBug(root, bug);
  await appendWorkspaceEvent(root, 'bug_verification_failed', { project: bug.project, reason }, bug.id, now);
  return { ok: true, issues: [], detail: await buildDetail(root, ws, bug) };
}

export interface CloseBugInput {
  by?: unknown;
  acceptedBy?: unknown;
  fixedVersion?: unknown;
  rootCauseCategory?: unknown;
  rootCause?: unknown;
  note?: unknown;
}

export async function svcCloseBug(root: string, id: string, input: CloseBugInput): Promise<BugActionResult> {
  const { ws, bug, project } = await loadBugContext(root, id);
  const perm = canPerformBug(bug, 'close');
  if (!perm.ok) {
    return { ok: false, issues: [finding('B005', 'error', perm.reason ?? '当前状态不可关闭缺陷', { target: bug.id })], detail: await buildDetail(root, ws, bug) };
  }
  const acceptedBy = String(input.acceptedBy ?? input.by ?? '').trim();
  const finalAcceptedBy = acceptedBy || bug.acceptedBy || bug.owner || 'owner';
  const fixedVersion = String(input.fixedVersion ?? '').trim();
  const category = String(input.rootCauseCategory ?? '').trim();
  const draft: Bug = {
    ...bug,
    acceptedBy: finalAcceptedBy,
    fixedVersion: fixedVersion || bug.fixedVersion,
    rootCauseCategory: (category || bug.rootCauseCategory) as BugRootCauseCategory | null,
    ...(input.rootCause !== undefined ? { rootCause: String(input.rootCause).trim() } : {}),
  };
  let summaries: BugCardSummary[] = [];
  if (project) {
    const entries = await readProjectCards(project.dir).catch(() => []);
    const linked = linkedEntries(entries, id);
    const { config } = await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: project.name }) }));
    const { map: specMap } = await readSpecs(project.dir).catch(() => ({ specs: [], map: {} }));
    const planText = planTextReader(project.dir);
    const allBugIds = await store.listBugIds(root);
    const built = await buildLinkedCardViews(linked, project, project.dir, config, specMap, planText, allBugIds);
    summaries = built.summaries;
  }
  const issues = bugRulesFor(['B005'], draft, { cards: summaries });
  if (issues.some((i) => i.level === 'error')) {
    return { ok: false, issues, detail: await buildDetail(root, ws, bug) };
  }
  const now = new Date();
  const nowIso = isoNow(now);
  bug.status = 'closed';
  bug.acceptedBy = finalAcceptedBy;
  bug.fixedVersion = fixedVersion || bug.fixedVersion;
  bug.rootCauseCategory = (category || bug.rootCauseCategory) as BugRootCauseCategory | null;
  if (input.rootCause !== undefined) bug.rootCause = String(input.rootCause).trim();
  if (input.note !== undefined && String(input.note).trim()) bug.closeReason = String(input.note).trim();
  bug.acceptedAt = nowIso;
  bug.closedAt = nowIso;
  bug.updatedAt = nowIso;
  await store.writeBug(root, bug);
  await appendWorkspaceEvent(
    root,
    'bug_closed',
    { project: bug.project, accepted_by: bug.acceptedBy, fixed_version: bug.fixedVersion, root_cause_category: bug.rootCauseCategory },
    bug.id,
    now,
  );
  return { ok: true, issues: [], detail: await buildDetail(root, ws, bug) };
}

export async function svcReopenBug(root: string, id: string, input: { reason?: unknown }): Promise<BugActionResult> {
  const { ws, bug } = await loadBugContext(root, id);
  const perm = canPerformBug(bug, 'reopen');
  if (!perm.ok) {
    return { ok: false, issues: [finding('BUG', 'error', perm.reason ?? '当前状态不可重新打开', { target: bug.id })], detail: await buildDetail(root, ws, bug) };
  }
  const reason = String(input?.reason ?? '').trim();
  if (!reason) {
    return { ok: false, issues: [finding('BUG', 'error', '重新打开缺陷必须填写原因', { target: bug.id, hint: '提供 --reason "<重开原因>"' })], detail: await buildDetail(root, ws, bug) };
  }
  const now = new Date();
  bug.status = 'confirmed';
  bug.reopenedCount = Number(bug.reopenedCount ?? 0) + 1;
  bug.branchMergedAt = null;
  bug.mergeCommit = null;
  bug.closedAt = null;
  bug.acceptedBy = null;
  bug.acceptedAt = null;
  bug.closeReason = reason;
  bug.updatedAt = isoNow(now);
  await store.writeBug(root, bug);
  await appendWorkspaceEvent(root, 'bug_reopened', { project: bug.project, reason, reopened_count: bug.reopenedCount }, bug.id, now);
  return { ok: true, issues: [], detail: await buildDetail(root, ws, bug) };
}

// ---------------------------------------------------------------------------
// check helper
// ---------------------------------------------------------------------------

export async function svcCheckBug(root: string, id: string): Promise<{ ok: boolean; detail: BugDetailView; issues: RuleFinding[]; allowed: Record<BugAction, boolean> }> {
  const detail = await svcGetBug(root, id);
  if (!detail) throw new GatelaneError('NOT_FOUND', `缺陷不存在：${id}`, '运行 gatelane bug list 查看可用缺陷');
  const errors = detail.blockers.filter((b) => b.level === 'error');
  return { ok: errors.length === 0, detail, issues: detail.blockers, allowed: detail.allowed };
}

export async function svcBugBranchRecordMerge(
  root: string,
  id: string,
  merge: { source: string; target: string; mode: 'no-ff' | 'ff-only'; commit: string | null },
): Promise<void> {
  const bug = await store.loadBug(root, id);
  if (!bug) return;
  const now = new Date();
  bug.branchMergedAt = isoNow(now);
  bug.mergeCommit = merge.commit;
  bug.updatedAt = isoNow(now);
  await store.writeBug(root, bug);
  await appendWorkspaceEvent(root, 'bug_branch_merged', { project: bug.project, ...merge }, bug.id, now);
}

/** For merge branch gate checks: linked cards must all be done and human-verified. */
export async function bugMergeBlockers(root: string, id: string): Promise<{ ok: boolean; issues: RuleFinding[] }> {
  const { bug, project } = await loadBugContext(root, id);
  if (!project) return { ok: false, issues: [finding('BUG_MERGE', 'error', `目标项目不存在：${bug.project}`, { target: bug.id })] };
  const entries = await readProjectCards(project.dir).catch(() => []);
  const linked = linkedEntries(entries, id);
  const { config } = await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: project.name }) }));
  const { map: specMap } = await readSpecs(project.dir).catch(() => ({ specs: [], map: {} }));
  const planText = planTextReader(project.dir);
  const allBugIds = await store.listBugIds(root);
  const built = await buildLinkedCardViews(linked, project, project.dir, config, specMap, planText, allBugIds);
  const issues: RuleFinding[] = [];
  if (!built.summaries.length) issues.push(finding('BUG_MERGE', 'error', '缺陷尚未关联修复任务卡，暂不可合并分支', { target: bug.id }));
  for (const c of built.summaries) {
    if (c.status !== 'done') issues.push(finding('BUG_MERGE', 'error', `修复卡 ${c.id} 尚未验收完毕（当前 ${c.status}）`, { target: bug.id }));
    else if (!c.humanVerified) issues.push(finding('BUG_MERGE', 'error', `修复卡 ${c.id} 缺少人工验证记录`, { target: bug.id }));
  }
  return { ok: issues.length === 0, issues };
}
