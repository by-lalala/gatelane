import path from 'node:path';
import fsSync from 'node:fs';
import { ensureDir, writeFileAtomic, readTextFile } from '../fs/atomic';
import { appendEvent, makeEvent, readEvents } from '../fs/events';
import { updateFrontmatterFields } from '../fs/frontmatter';
import { loadProjectConfig, loadRawAgents, loadRawCards, loadRawSpecs, projectPaths } from '../fs/project';
import { readTemplate } from '../prompts';
import { findProject, loadWorkspace, projectDisplayFolder, workspacePaths, type ProjectDescriptor, type WorkspaceDescriptor } from '../workspace';
import { runRequirementOptimizer } from '../ai/optimizer';
import { branchExists, resolveRepoRoot } from '../git/branches';
import * as store from './store';
import { listBugIds, listBugs as listWorkspaceBugs } from '../bug/store';
import { BUG_STATUSES as BUG_WORKFLOW_STATUSES, type BugStatus } from '../../core/bug/model';
import { isBugOpen } from '../../core/bug/status';
import { parseCard, sha256Hex } from '../../core/card/parse';
import { checkCard } from '../../core/card/check';
import { buildDag } from '../../core/dag/build';
import { toDagCards, nextCandidates, wipCounts } from '../../core/dispatch/ready';
import { summarizeAgents } from '../../core/agents/status';
import { parseAgentRuntime } from '../../core/agents/runtime';
import { parseSpec } from '../../core/spec/parse';
import { parseContractRegistry, type ContractRegistryEntry } from '../../core/rules/dag/registry';
import { defaultConfig, type Config } from '../../core/config/schema';
import { EDITABLE_DEP_STATUSES, type Card } from '../../core/model/card';
import type { Spec } from '../../core/model/spec';
import type { AgentRuntimeFile } from '../../core/model/agent';
import { finding, type RuleFinding } from '../../core/rules/registry';
import { canPerform, checkRequirementComplete, computeRequirementProgress, effectiveStatus, stepStates, type RequirementAction, type RequirementProgress } from '../../core/requirement/status';
import { hasHumanVerification, parseManualYaml } from '../../core/verify/evidence';
import {
  AI_STATE_LABELS,
  REQUIREMENT_STATUSES,
  REQUIREMENT_STATUS_LABELS,
  REQUIREMENT_STEPS,
  normalizeRequirementDdl,
  type Requirement,
  type RequirementStatus,
} from '../../core/requirement/model';
import { buildSplitPacket } from '../../core/requirement/split';
import { prepareRequirementCards, previewSplitResult, extractCardBlocks, type SplitResultCandidate } from '../../core/requirement/cards';
import {
  REQ_DAG_END,
  REQ_DAG_START,
  defaultRequirementDag,
  normalizeRequirementDagDraft,
  orderRequirementCards,
  parseRequirementDag,
  reqEdgeId,
  serializeRequirementDag,
  taskDepsFromEdges,
  type EdgeFailurePolicy,
  type RequirementDag,
  type RequirementDagEdge,
} from '../../core/requirement/dag';
import { isValidLayoutPayload, parseLayout, serializeLayout } from '../../core/board/layout';
import { nextScheduleRunAt, validateDagSettings } from '../../core/requirement/schedule';
import { readDagScheduleState, writeDagScheduleState, type DagScheduleState } from './scheduleStore';
import { GatelaneError } from '../../shared/errors';
import { isoNow } from '../../shared/time';

// ---------------------------------------------------------------------------
// internal project data helpers
// ---------------------------------------------------------------------------

export interface CardFileEntry {
  card: Card;
  raw: string;
  hash: string;
  filePath: string;
  parseIssues: RuleFinding[];
}

export async function readProjectCards(projectDir: string): Promise<CardFileEntry[]> {
  const raws = await loadRawCards(projectDir);
  return raws.map((r) => {
    const p = parseCard(r.raw, r.filePath);
    return { card: p.card, raw: r.raw, hash: p.hash, filePath: r.filePath, parseIssues: p.parseIssues };
  });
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

function registryFromSpecs(specs: Spec[]): ContractRegistryEntry[] {
  const out: ContractRegistryEntry[] = [];
  for (const s of specs) out.push(...parseContractRegistry(s.body, s.id));
  return out;
}

async function loadAgents(projectDir: string): Promise<AgentRuntimeFile[]> {
  const out: AgentRuntimeFile[] = [];
  for (const r of await loadRawAgents(projectDir)) {
    const p = parseAgentRuntime(r.raw);
    if (p) out.push(p);
  }
  return out;
}

async function appendWorkspaceEvent(root: string, event: string, data: Record<string, unknown>, card: string | null = null, now = new Date()): Promise<void> {
  await appendEvent(workspacePaths(root).workspaceEvents, makeEvent(event, data, card, now));
}

// ---------------------------------------------------------------------------
// view types (camelCase JSON consumed by board / web UI)
// ---------------------------------------------------------------------------

export interface LinkedCardInfo {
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
  requirement: string | null;
  fileName: string;
  filePath: string;
  folderPath: string;
  raw: string;
  hash: string;
  ok: boolean;
  issues: RuleFinding[];
  /** True when evidence/<id>/manual.yaml carries a human verification record. */
  humanVerified?: boolean;
  humanVerification?: { verifiedBy: string; verifiedAt: string; note?: string } | null;
}

export interface RequirementSummaryView {
  id: string;
  title: string;
  project: string;
  projectName: string;
  projectFolder: string;
  status: RequirementStatus;
  statusLabel: string;
  baseStatus: RequirementStatus;
  aiState: string;
  aiStateLabel: string;
  owner: string;
  sourceName: string | null;
  branch: string | null;
  /** Manually entered deadline (DDL): "YYYY-MM-DD" or "YYYY-MM-DD HH:mm". */
  ddl: string | null;
  createdAt: string;
  updatedAt: string;
  progress: RequirementProgress;
  preview: string;
}

export type SplitCandidateView = SplitResultCandidate;

export interface SplitResultView {
  exists: boolean;
  markdown: string | null;
  candidates: SplitCandidateView[];
  issues: RuleFinding[];
  errors: number;
  okCount: number;
}

export interface RequirementDetailView extends RequirementSummaryView {
  aiOptimizer: string | null;
  aiOptimizedAt: string | null;
  aiError: string | null;
  confirmedAt: string | null;
  splitAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  content: string;
  original: string;
  folderPath: string;
  linkedCards: LinkedCardInfo[];
  splitPacket: string | null;
  splitPacketPath: string;
  /** Agent split result (split-result.md) parsed into selectable candidate cards. */
  splitResult: SplitResultView;
  splitResultPath: string;
  /** Why `complete` is blocked (cards not 验收完毕 / missing human verification). */
  completeBlockers: string[];
  steps: { key: RequirementStatus; label: string; done: boolean; active: boolean }[];
  allowed: Record<RequirementAction, boolean>;
  allowedReasons: Partial<Record<RequirementAction, string>>;
  nextHint: string;
}

export interface ProjectSummaryView {
  id: string;
  name: string;
  folder: string;
  cardsFolder: string;
  cardsTotal: number;
  byStatus: Record<string, number>;
  finished: number;
  inProgress: number;
  todo: number;
  blocked: number;
  percent: number;
  agents: {
    working: number;
    stale: number;
    blocked: number;
    waitingApproval: number;
    exited: number;
    slotsUsed: number;
    slotsTotal: number;
  };
  activeAgents: { card: string; agent: string; state: string; step?: string; category: string; heartbeatAgeMs: number }[];
  wip: { inProgress: number; inReview: number; limitInProgress: number; limitInReview: number };
  dagErrors: number;
  requirementsTotal: number;
  requirementsActive: number;
  bugsTotal: number;
  bugsOpen: number;
  bugsByStatus?: Record<string, number>;
  lastEventAt: string | null;
}

export interface WorkspaceOverviewView {
  name: string;
  rootFolder: string;
  generatedAt: string;
  ai: { configured: boolean; label: string };
  totals: {
    projects: number;
    cards: number;
    finished: number;
    inProgress: number;
    todo: number;
    blocked: number;
    workingAgents: number;
    slotsUsed: number;
    slotsTotal: number;
    requirements: number;
    requirementsActive: number;
    bugs: number;
    bugsOpen: number;
  };
  requirementsByStatus: Record<RequirementStatus, number>;
  bugsByStatus: Record<BugStatus, number>;
  projects: ProjectSummaryView[];
  issues: RuleFinding[];
}

export const ACTIVE_REQUIREMENT_STATUSES: RequirementStatus[] = ['draft', 'ai_review', 'confirmed', 'splitting', 'developing'];

function previewOf(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`_\-|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

function linkedEntries(entries: CardFileEntry[], requirementId: string): CardFileEntry[] {
  return entries
    .filter((e) => String(e.card.requirement ?? '') === requirementId)
    .sort((a, b) => a.card.id.localeCompare(b.card.id));
}

function buildLinkedCardInfo(entry: CardFileEntry, project: ProjectDescriptor, projectDir: string, issues: RuleFinding[]): LinkedCardInfo {
  const card = entry.card;
  const filePath = path.relative(projectDir, entry.filePath).replace(/\\/g, '/');
  return {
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
    requirement: card.requirement ?? null,
    fileName: path.basename(entry.filePath),
    filePath,
    folderPath: `${projectDisplayFolder(project)}/.gatelane/cards`,
    raw: entry.raw,
    hash: entry.hash,
    ok: !issues.some((i) => i.level === 'error'),
    issues,
  };
}

function nextHintFor(
  req: Requirement,
  status: RequirementStatus,
  progress: RequirementProgress,
  linkedCount: number,
  aiState: string,
  splitInfo: { exists: boolean; count: number; okCount: number } = { exists: false, count: 0, okCount: 0 },
): string {
  switch (status) {
    case 'draft':
      return '编辑需求文档后，点击「保存并发送 AI 优化」，或先保存草稿稍后继续。';
    case 'ai_review':
      if (aiState === 'running') return 'AI 正在优化补充需求文档，请稍候…';
      if (aiState === 'failed') return 'AI 优化失败，可重试，或直接修改文档后重新优化。';
      return '请人工审阅并修改 AI 补充内容；确认无误后点击「确认需求」。';
    case 'confirmed':
      return '需求已由人工确认，点击「提交 Agent 拆卡」生成拆卡指令包。';
    case 'splitting':
      if (linkedCount > 0) return '请逐张审阅/编辑任务卡并编辑 DAG，确认无误后点击「开始执行」。';
      if (splitInfo.exists && splitInfo.count > 0) {
        return `已读取到 ${splitInfo.count} 张候选任务卡（可导入 ${splitInfo.okCount} 张）：直接勾选并审核后导入即可，无需复制粘贴。`;
      }
      return `等待 Agent 拆卡结果：把拆卡指令包交给 Agent，把多卡 Markdown 写入 .gatelane/requirements/${req.id}/split-result.md（或执行 gatelane requirement submit-split ${req.id} <file>），本页会自动刷新。`;
    case 'developing':
      return `开发中：已验收完毕 ${progress.done}/${progress.total} 张卡（进行中 ${progress.inProgress}，阻塞 ${progress.blocked}）。每张任务卡必须完成状态流转并由人验证通过后才是验收完毕，所有卡片验收完毕后再人工确认开发完毕。`;
    case 'completed':
      return '开发完毕。';
    default:
      return '';
  }
}

async function buildDetail(root: string, ws: WorkspaceDescriptor, req: Requirement): Promise<RequirementDetailView> {
  const project = findProject(ws, req.project);
  let linked: CardFileEntry[] = [];
  let linkedInfos: LinkedCardInfo[] = [];
  let linkedForProgress: { status: string }[] = [];
  const projectFolder = project ? projectDisplayFolder(project) : req.project;
  const projectName = project ? project.name : req.project;
  const bugIds = await listBugIds(root).catch(() => [] as string[]);
  let entries: CardFileEntry[] = [];
  let config = defaultConfig({ projectName: path.basename(root) });
  let specsMap: Record<string, { status: string; version: number }> = {};
  let planText: (cardId: string) => string | null = () => null;
  if (project) {
    entries = await readProjectCards(project.dir);
    linked = linkedEntries(entries, req.id);
    config = (await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: path.basename(project.dir) }) }))).config;
    specsMap = (await readSpecs(project.dir)).map;
    planText = planTextReader(project.dir);
    const allIds = entries.map((e) => e.card.id);
    for (const e of linked) {
      const res = checkCard(e.card, { config, allCardIds: allIds, specs: specsMap, planText, bugIds }, e.parseIssues);
      const info = buildLinkedCardInfo(e, project, project.dir, res.issues);
      // Human verification record lives in evidence/<cardId>/manual.yaml
      const manualRaw = await readTextFile(path.join(projectPaths(project.dir).evidenceDir(e.card.id), 'manual.yaml')).catch(() => null);
      const manual = parseManualYaml(manualRaw, e.card.id);
      info.humanVerified = hasHumanVerification(manual);
      info.humanVerification = manual?.verification
        ? {
            verifiedBy: manual.verification.verified_by,
            verifiedAt: manual.verification.verified_at,
            ...(manual.verification.note ? { note: manual.verification.note } : {}),
          }
        : null;
      linkedInfos.push(info);
    }
    linkedForProgress = linked.map((e) => ({ status: e.card.status }));
  }
  const progress = computeRequirementProgress(linkedForProgress);
  const status = effectiveStatus(req, linkedForProgress);
  const original = (await store.readOriginal(root, req.id)) ?? '';
  const splitPacket = await store.readSplitPacket(root, req.id);
  const splitResultRaw = await store.readSplitResult(root, req.id);
  const splitResult: SplitResultView = {
    exists: splitResultRaw !== null,
    markdown: splitResultRaw,
    candidates: [],
    issues: [],
    errors: 0,
    okCount: 0,
  };
  if (splitResultRaw !== null) {
    const preview = previewSplitResult({
      raw: splitResultRaw,
      requirementId: req.id,
      projectCards: entries.map((e) => e.card),
      config,
      specs: specsMap,
      planText,
    });
    splitResult.candidates = preview.candidates;
    splitResult.issues = preview.issues;
    splitResult.errors = preview.errors;
    splitResult.okCount = preview.okCount;
  }
  const labels = REQUIREMENT_STATUS_LABELS;
  const actions: RequirementAction[] = ['save', 'ai-optimize', 'confirm', 'split', 'submit-split', 'import-cards', 'start', 'complete'];
  const allowed = {} as Record<RequirementAction, boolean>;
  const allowedReasons: Partial<Record<RequirementAction, string>> = {};
  for (const a of actions) {
    const perm = canPerform({ status: req.status, aiState: req.aiState }, a);
    allowed[a] = perm.ok;
    if (!perm.ok && perm.reason) allowedReasons[a] = perm.reason;
  }
  if (req.status === 'splitting' && linked.length === 0) {
    allowed.start = false;
    allowedReasons.start = '还没有导入任务卡，无法开始执行';
  }
  // Every requirement must be associated with an existing git branch before development starts.
  let branchGateReason: string | null = null;
  if (req.status === 'splitting' && linked.length > 0) {
    if (!req.branch) {
      branchGateReason = '请先为需求新建并关联 Git 分支，再开始执行';
    } else if (!project) {
      branchGateReason = '目标项目不存在，无法校验需求分支';
    } else {
      const repoRoot = await resolveRepoRoot(project.dir);
      if (!repoRoot) {
        branchGateReason = '项目所在目录不是 Git 仓库，无法使用需求分支；请先初始化 Git 仓库并新建分支';
      } else if (!(await branchExists(repoRoot, req.branch))) {
        branchGateReason = `需求关联的分支不存在：${req.branch}；请重新选择或新建分支`;
      }
    }
    if (branchGateReason) {
      allowed.start = false;
      allowedReasons.start = branchGateReason;
    }
  }
  // Requirement can only be confirmed 开发完毕 when every linked card is 验收完毕 (done) AND human-verified.
  const completeCheck = checkRequirementComplete(linkedInfos.map((c) => ({ id: c.id, status: c.status, humanVerified: !!c.humanVerified })));
  if (req.status === 'developing') {
    allowed.complete = completeCheck.ok;
    if (!completeCheck.ok) allowedReasons.complete = completeCheck.blockers[0] ?? '还有任务卡未验收完毕或未完成人工验证';
  }
  let nextHint =
    status === 'developing'
      ? !progress.total
        ? '还没有关联任务卡，无法确认开发完毕。'
        : progress.allDone
          ? completeCheck.ok
            ? '所有任务卡均已验收完毕并完成人工验证，请人工点击「确认开发完毕」。'
            : `所有任务卡均已验收完毕，但${completeCheck.blockers[0] ?? '仍有人工验证缺失'}；补齐后才能确认开发完毕。`
          : `开发中：已验收完毕 ${progress.done}/${progress.total} 张卡（进行中 ${progress.inProgress}，阻塞 ${progress.blocked}）。卡片流转：待办 → 就绪 → 已计划 → 进行中 → 已自检 → 已评审 → 已合并 → 验收完毕；每张卡必须由人验证通过才能验收完毕，所有卡片验收完毕后人工确认开发完毕。`
      : nextHintFor(req, status, progress, linked.length, req.aiState, {
          exists: splitResult.exists,
          count: splitResult.candidates.length,
          okCount: splitResult.okCount,
        });
  if (req.status === 'splitting' && linked.length > 0 && branchGateReason) {
    nextHint = `${branchGateReason}；完成后即可点击「开始执行」。`;
  }
  return {
    id: req.id,
    title: req.title,
    project: req.project,
    projectName,
    projectFolder,
    status,
    statusLabel: labels[status],
    baseStatus: req.status,
    aiState: req.aiState,
    aiStateLabel: AI_STATE_LABELS[req.aiState],
    owner: req.owner,
    sourceName: req.sourceName ?? null,
    branch: req.branch ?? null,
    ddl: req.ddl ?? null,
    createdAt: req.createdAt,
    updatedAt: req.updatedAt,
    progress,
    preview: previewOf(req.content),
    aiOptimizer: req.aiOptimizer ?? null,
    aiOptimizedAt: req.aiOptimizedAt ?? null,
    aiError: req.aiError ?? null,
    confirmedAt: req.confirmedAt ?? null,
    splitAt: req.splitAt ?? null,
    startedAt: req.startedAt ?? null,
    completedAt: req.completedAt ?? null,
    content: req.content,
    original,
    folderPath: `.gatelane/requirements/${req.id}`,
    linkedCards: linkedInfos,
    splitPacket,
    splitPacketPath: `.gatelane/requirements/${req.id}/split-packet.md`,
    splitResult,
    splitResultPath: `.gatelane/requirements/${req.id}/split-result.md`,
    completeBlockers: completeCheck.blockers,
    steps: stepStates(status),
    allowed,
    allowedReasons,
    nextHint,
  };
}

function summarize(root: string, ws: WorkspaceDescriptor, req: Requirement, entries: CardFileEntry[] | null): RequirementSummaryView {
  const project = findProject(ws, req.project);
  const linked = entries ? linkedEntries(entries, req.id) : [];
  const progress = computeRequirementProgress(linked.map((e) => ({ status: e.card.status })));
  const status = effectiveStatus(req, linked.map((e) => ({ status: e.card.status })));
  return {
    id: req.id,
    title: req.title,
    project: req.project,
    projectName: project ? project.name : req.project,
    projectFolder: project ? projectDisplayFolder(project) : req.project,
    status,
    statusLabel: REQUIREMENT_STATUS_LABELS[status],
    baseStatus: req.status,
    aiState: req.aiState,
    aiStateLabel: AI_STATE_LABELS[req.aiState],
    owner: req.owner,
    sourceName: req.sourceName ?? null,
    branch: req.branch ?? null,
    ddl: req.ddl ?? null,
    createdAt: req.createdAt,
    updatedAt: req.updatedAt,
    progress,
    preview: previewOf(req.content),
  };
}

// ---------------------------------------------------------------------------
// requirement operations
// ---------------------------------------------------------------------------

export async function svcListRequirements(
  root: string,
): Promise<{ requirements: RequirementSummaryView[]; counts: Record<RequirementStatus, number>; total: number }> {
  const ws = await loadWorkspace(root);
  const reqs = await store.listRequirements(root);
  const entriesByProject = new Map<string, CardFileEntry[]>();
  for (const p of ws.projects) {
    entriesByProject.set(p.id, await readProjectCards(p.dir).catch(() => []));
  }
  const counts = Object.fromEntries(REQUIREMENT_STATUSES.map((s) => [s, 0])) as Record<RequirementStatus, number>;
  const views: RequirementSummaryView[] = [];
  for (const req of reqs) {
    const entries = entriesByProject.get(req.project) ?? null;
    const v = summarize(root, ws, req, entries);
    counts[v.status]++;
    views.push(v);
  }
  views.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || b.id.localeCompare(a.id));
  return { requirements: views, counts, total: views.length };
}

export async function svcGetRequirement(root: string, id: string): Promise<RequirementDetailView | null> {
  const ws = await loadWorkspace(root);
  const req = await store.loadRequirement(root, id);
  if (!req) return null;
  return buildDetail(root, ws, req);
}

export interface CreateRequirementInput {
  title: string;
  project: string;
  content?: string;
  owner?: string;
  sourceName?: string | null;
}

export async function svcCreateRequirement(root: string, input: CreateRequirementInput): Promise<RequirementDetailView> {
  const ws = await loadWorkspace(root);
  const title = (input.title ?? '').trim();
  if (!title) throw new GatelaneError('VALIDATION', '需求标题不能为空', '填写标题后再保存');
  const project = findProject(ws, input.project ?? '');
  if (!project) {
    const available = ws.projects.map((p) => p.id).join('、') || '（当前工作台未发现项目）';
    throw new GatelaneError('VALIDATION', `目标项目不存在：${input.project || '(未选择)'}`, `可选项目：${available}`);
  }
  const content = (input.content ?? '').replace(/\r\n/g, '\n');
  const finalContent = content.trim() ? content : `# ${title}\n\n`;
  const req = await store.createRequirementFiles(root, {
    title,
    project: project.id,
    owner: input.owner?.trim() || 'owner',
    content: finalContent,
    sourceName: input.sourceName ?? null,
  });
  await appendWorkspaceEvent(root, 'requirement_created', { project: project.id, title }, req.id);
  return buildDetail(root, ws, req);
}

export interface SaveRequirementInput {
  title?: string;
  content?: string;
}

export async function svcSaveRequirement(root: string, id: string, input: SaveRequirementInput): Promise<RequirementDetailView> {
  const ws = await loadWorkspace(root);
  const req = await store.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  const perm = canPerform(req, 'save');
  if (!perm.ok) throw new GatelaneError('VALIDATION', perm.reason ?? '当前状态不可保存');
  if (input.title !== undefined) {
    const t = input.title.trim();
    if (!t) throw new GatelaneError('VALIDATION', '需求标题不能为空');
    req.title = t;
  }
  if (input.content !== undefined) req.content = String(input.content).replace(/\r\n/g, '\n');
  req.updatedAt = isoNow(new Date());
  await store.writeRequirement(root, req);
  return buildDetail(root, ws, req);
}

async function completeOptimize(root: string, id: string, wsInput?: WorkspaceDescriptor): Promise<void> {
  const ws = wsInput ?? (await loadWorkspace(root));
  const req = await store.loadRequirement(root, id);
  if (!req) return;
  const startedIso = req.updatedAt;
  const result = await runRequirementOptimizer({
    workspaceRoot: root,
    ai: ws.config.ai,
    requirementId: id,
    title: req.title,
    project: req.project,
    content: req.content,
  });
  const now = new Date();
  const nowIso = isoNow(now);
  const fresh = await store.loadRequirement(root, id);
  if (!fresh) return;
  if (result.ok && result.content !== undefined) {
    fresh.content = result.content;
    fresh.status = 'ai_review';
    fresh.aiState = 'done';
    fresh.aiOptimizer = result.optimizer;
    fresh.aiOptimizedAt = nowIso;
    fresh.aiError = null;
    fresh.updatedAt = nowIso;
    await store.writeRequirement(root, fresh);
    await store.writeAiRuntime(root, id, { state: 'done', startedAt: startedIso, finishedAt: nowIso, optimizer: result.optimizer });
    await appendWorkspaceEvent(root, 'requirement_ai_done', { optimizer: result.optimizer, project: fresh.project }, id, now);
  } else {
    fresh.status = fresh.status === 'draft' ? 'ai_review' : fresh.status;
    fresh.aiState = 'failed';
    fresh.aiOptimizer = result.optimizer;
    fresh.aiError = result.error ?? 'AI 优化失败';
    fresh.updatedAt = nowIso;
    await store.writeRequirement(root, fresh);
    await store.writeAiRuntime(root, id, { state: 'failed', startedAt: startedIso, finishedAt: nowIso, optimizer: result.optimizer, error: fresh.aiError ?? undefined });
    await appendWorkspaceEvent(root, 'requirement_ai_failed', { optimizer: result.optimizer, error: fresh.aiError }, id, now);
  }
}

export async function svcAiOptimizeRequirement(
  root: string,
  id: string,
  input: SaveRequirementInput = {},
  opts: { wait?: boolean } = {},
): Promise<RequirementDetailView> {
  const ws = await loadWorkspace(root);
  const req = await store.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  const perm = canPerform(req, 'ai-optimize');
  if (!perm.ok) throw new GatelaneError('VALIDATION', perm.reason ?? '当前状态不可发起 AI 优化');
  if (input.title !== undefined && input.title.trim()) req.title = input.title.trim();
  if (input.content !== undefined) req.content = String(input.content).replace(/\r\n/g, '\n');
  const now = new Date();
  const nowIso = isoNow(now);
  req.status = 'ai_review';
  req.aiState = 'running';
  req.aiError = null;
  req.aiOptimizer = null;
  req.aiOptimizedAt = null;
  req.updatedAt = nowIso;
  await store.writeRequirement(root, req);
  await store.writeAiRuntime(root, id, { state: 'running', startedAt: nowIso });
  if (opts.wait === false) {
    void completeOptimize(root, id, ws).catch(() => {});
    return buildDetail(root, ws, req);
  }
  await completeOptimize(root, id, ws);
  return (await svcGetRequirement(root, id))!;
}

export async function svcConfirmRequirement(
  root: string,
  id: string,
  input: { title?: string; content?: string; by?: string } = {},
): Promise<RequirementDetailView> {
  const ws = await loadWorkspace(root);
  const req = await store.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  const perm = canPerform(req, 'confirm');
  if (!perm.ok) throw new GatelaneError('VALIDATION', perm.reason ?? '当前状态不可确认');
  if (input.title !== undefined && input.title.trim()) req.title = input.title.trim();
  if (input.content !== undefined) req.content = String(input.content).replace(/\r\n/g, '\n');
  if (!req.content.trim()) throw new GatelaneError('VALIDATION', '需求内容为空，不能确认', '补充需求文档后再确认');
  const nowIso = isoNow(new Date());
  req.status = 'confirmed';
  req.confirmedAt = nowIso;
  req.updatedAt = nowIso;
  await store.writeRequirement(root, req);
  await appendWorkspaceEvent(root, 'requirement_confirmed', { project: req.project, by: input.by?.trim() || req.owner }, id);
  return buildDetail(root, ws, req);
}

/** Manually set or clear the requirement's DDL (deadline); allowed in any status. */
export async function svcSetRequirementDdl(
  root: string,
  id: string,
  ddlInput: unknown,
): Promise<{ detail: RequirementDetailView; ddl: string | null; previous: string | null }> {
  const req = await store.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  const next = normalizeRequirementDdl(ddlInput);
  const previous = req.ddl ?? null;
  if (next !== previous) {
    req.ddl = next;
    req.updatedAt = isoNow();
    await store.writeRequirement(root, req);
    await appendWorkspaceEvent(root, 'requirement_ddl_set', { project: req.project, ddl: next, previous }, req.id);
  }
  return { detail: (await svcGetRequirement(root, id))!, ddl: next, previous };
}

export async function svcSplitRequirement(root: string, id: string): Promise<RequirementDetailView> {
  const ws = await loadWorkspace(root);
  const req = await store.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  const perm = canPerform(req, 'split');
  // In the splitting stage the action regenerates the split packet with the latest
  // requirement-specific instructions (idempotent, keeps existing split-result.md untouched).
  const regenerate = !perm.ok && req.status === 'splitting';
  if (!perm.ok && !regenerate) throw new GatelaneError('VALIDATION', perm.reason ?? '当前状态不可提交拆卡');
  const project = findProject(ws, req.project);
  if (!project) throw new GatelaneError('VALIDATION', `目标项目不存在：${req.project}`);
  let promptTemplate: string | null = null;
  try {
    promptTemplate = await readTemplate('prompts/requirement-split-cards.md');
  } catch {
    promptTemplate = null;
  }
  const existingCardIds = (await readProjectCards(project.dir).catch(() => [])).map((e) => e.card.id).sort();
  const packet = buildSplitPacket({
    meta: { id: req.id, title: req.title, project: req.project },
    content: req.content,
    projectFolder: projectDisplayFolder(project),
    projectName: project.name,
    promptTemplate,
    existingCardIds,
  });
  await store.writeSplitPacket(root, id, packet);
  const nowIso = isoNow(new Date());
  if (!regenerate) {
    req.status = 'splitting';
    req.splitAt = nowIso;
  }
  req.updatedAt = nowIso;
  await store.writeRequirement(root, req);
  await appendWorkspaceEvent(root, 'requirement_split', { project: req.project, ...(regenerate ? { regenerate: true } : {}) }, id);
  return buildDetail(root, ws, req);
}

export interface RequirementCardResultView {
  id: string;
  title: string;
  type: string;
  ok: boolean;
  isUpdate: boolean;
  fileName: string;
  issues: RuleFinding[];
}

export interface ImportRequirementCardsResultView {
  ok: boolean;
  count: number;
  results: RequirementCardResultView[];
  issues: RuleFinding[];
  detail: RequirementDetailView;
}

/**
 * Store the Agent's split result (multi-card markdown) under the requirement folder so the board
 * can list candidate cards for selection — no copy/paste needed.
 */
export async function svcSubmitSplitResult(root: string, id: string, markdown: unknown): Promise<RequirementDetailView> {
  const ws = await loadWorkspace(root);
  const req = await store.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  const perm = canPerform(req, 'submit-split');
  if (!perm.ok) throw new GatelaneError('VALIDATION', perm.reason ?? '当前状态不可写入拆卡结果');
  if (typeof markdown !== 'string' || !markdown.trim()) {
    throw new GatelaneError('VALIDATION', '拆卡结果内容为空', '让 Agent 按拆卡指令包输出多卡 Markdown 后重新提交');
  }
  const blocks = extractCardBlocks(markdown);
  if (!blocks.length) {
    throw new GatelaneError('VALIDATION', '拆卡结果中没有可解析的卡片块（需要以 --- frontmatter 开头且包含 id 的卡片）', '检查拆卡结果格式，或让 Agent 重新输出');
  }
  const normalized = markdown.replace(/\r\n/g, '\n').trimEnd() + '\n';
  await store.writeSplitResult(root, id, normalized);
  req.updatedAt = isoNow(new Date());
  await store.writeRequirement(root, req);
  await appendWorkspaceEvent(root, 'requirement_split', { project: req.project, split_result: true, candidates: blocks.length }, id);
  return buildDetail(root, ws, req);
}

export interface ImportRequirementCardsInput {
  /** Direct multi-card markdown (manual paste / file import / selected blocks rendered by UI). */
  markdown?: string;
  /** Card ids selected from the stored split result (split-result.md). */
  selected?: string[];
}

export async function svcImportRequirementCards(
  root: string,
  id: string,
  input: string | ImportRequirementCardsInput,
): Promise<ImportRequirementCardsResultView> {
  const ws = await loadWorkspace(root);
  const req = await store.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  const perm = canPerform(req, 'import-cards');
  if (!perm.ok) throw new GatelaneError('VALIDATION', perm.reason ?? '当前状态不可导入拆卡结果');
  let markdown = '';
  if (typeof input === 'string') {
    markdown = input;
  } else if (typeof input?.markdown === 'string') {
    markdown = input.markdown;
  } else if (Array.isArray(input?.selected)) {
    const raw = await store.readSplitResult(root, id);
    if (!raw || !raw.trim()) {
      throw new GatelaneError('VALIDATION', '尚未有拆卡结果（split-result.md），请先让 Agent 提交拆卡结果', '把拆卡指令包交给 Agent 后候选任务卡会自动出现在需求页面');
    }
    const blocks = extractCardBlocks(raw);
    const wanted = new Set(input.selected.map((s) => String(s)));
    const chosen = blocks.filter((b) => wanted.has(parseCard(b, 'x.md').card.id));
    if (!chosen.length) {
      throw new GatelaneError('VALIDATION', '所选任务卡不在拆卡结果中', '刷新页面后重新勾选需要导入的任务卡');
    }
    markdown = chosen.join('\n');
  }
  if (!markdown || !markdown.trim()) throw new GatelaneError('VALIDATION', '拆卡结果内容为空', '勾选拆卡结果中的候选任务卡，或粘贴多卡 Markdown');
  const project = findProject(ws, req.project);
  if (!project) throw new GatelaneError('VALIDATION', `目标项目不存在：${req.project}`);
  const entries = await readProjectCards(project.dir);
  const { map: specs } = await readSpecs(project.dir);
  const { config } = await loadProjectConfig(project.dir);
  const prepared = prepareRequirementCards({
    raw: markdown,
    requirementId: id,
    projectCards: entries.map((e) => e.card),
    config,
    specs,
    planText: planTextReader(project.dir),
    bugIds: await listBugIds(root).catch(() => [] as string[]),
  });
  const results: RequirementCardResultView[] = prepared.cards.map((p) => ({
    id: p.card.id,
    title: p.card.title,
    type: p.card.type,
    ok: p.ok,
    isUpdate: p.isUpdate,
    fileName: p.fileName,
    issues: p.issues,
  }));
  if (!prepared.cards.length || prepared.errors > 0) {
    return { ok: false, count: 0, results, issues: prepared.issues, detail: await buildDetail(root, ws, req) };
  }
  const cardsDir = projectPaths(project.dir).cards;
  await ensureDir(cardsDir);
  let written = 0;
  for (const p of prepared.cards) {
    const dest = p.existingFilePath ?? path.join(cardsDir, p.fileName);
    await writeFileAtomic(dest, p.raw);
    written++;
  }
  await appendWorkspaceEvent(root, 'requirement_cards_imported', { project: req.project, count: written, cards: prepared.cards.map((p) => p.card.id) }, id);
  return { ok: true, count: written, results, issues: prepared.issues, detail: await buildDetail(root, ws, req) };
}

export interface StartRequirementResultView {
  ok: boolean;
  issues: RuleFinding[];
  detail?: RequirementDetailView;
  next?: { id: string; title: string; wave: number; critical: boolean }[];
  promoted?: string[];
}

export async function svcStartRequirement(root: string, id: string): Promise<StartRequirementResultView> {
  const ws = await loadWorkspace(root);
  const req = await store.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  const perm = canPerform(req, 'start');
  if (!perm.ok) {
    return { ok: false, issues: [finding('REQUIREMENT', 'error', perm.reason ?? '当前状态不可开始执行')], detail: await buildDetail(root, ws, req) };
  }
  const project = findProject(ws, req.project);
  if (!project) {
    return { ok: false, issues: [finding('REQUIREMENT', 'error', `目标项目不存在：${req.project}`)], detail: await buildDetail(root, ws, req) };
  }
  const entries = await readProjectCards(project.dir);
  const linked = linkedEntries(entries, id);
  if (!linked.length) {
    return {
      ok: false,
      issues: [finding('REQUIREMENT', 'error', '还没有导入任务卡，无法开始执行', { hint: '先在「任务拆分」中导入拆卡结果并审核任务卡' })],
      detail: await buildDetail(root, ws, req),
    };
  }
  // Every requirement needs a git branch (created or selected) before execution can start.
  if (!req.branch) {
    return {
      ok: false,
      issues: [finding('BRANCH', 'error', '请先为需求新建并关联 Git 分支后再开始执行', { hint: '在需求详情页「分支管理」中新建分支或选择已有分支' })],
      detail: await buildDetail(root, ws, req),
    };
  }
  const startRepoRoot = await resolveRepoRoot(project.dir);
  if (!startRepoRoot) {
    return {
      ok: false,
      issues: [
        finding('BRANCH', 'error', '项目所在目录不是 Git 仓库，无法使用需求分支，暂不可开始执行', {
          hint: '在项目目录执行 git init 并完成首次提交，然后在「分支管理」中新建分支',
        }),
      ],
      detail: await buildDetail(root, ws, req),
    };
  }
  if (!(await branchExists(startRepoRoot, req.branch))) {
    return {
      ok: false,
      issues: [finding('BRANCH', 'error', `需求关联的分支不存在：${req.branch}`, { hint: '在「分支管理」中重新选择或新建分支后再开始执行' })],
      detail: await buildDetail(root, ws, req),
    };
  }
  const { config } = await loadProjectConfig(project.dir);
  const { specs, map: specMap } = await readSpecs(project.dir);
  const planText = planTextReader(project.dir);
  const allIds = entries.map((e) => e.card.id);
  const cardErrors: RuleFinding[] = [];
  const startBugIds = await listBugIds(root).catch(() => [] as string[]);
  for (const e of linked) {
    const res = checkCard(e.card, { config, allCardIds: allIds, specs: specMap, planText, bugIds: startBugIds }, e.parseIssues);
    cardErrors.push(...res.issues.filter((i) => i.level === 'error'));
  }
  if (cardErrors.length) {
    return { ok: false, issues: cardErrors, detail: await buildDetail(root, ws, req) };
  }
  const dag = buildDag(toDagCards(entries.map((e) => e.card)), config, { contractRegistry: registryFromSpecs(specs) });
  const dagErrors = dag.issues.filter((i) => i.level === 'error');
  if (dagErrors.length) {
    return { ok: false, issues: dagErrors, detail: await buildDetail(root, ws, req) };
  }
  // If a requirement-specific DAG exists, it must parse and pass validation before execution starts.
  const reqDagRaw = await store.readRequirementDagYaml(root, id).catch(() => null);
  if (reqDagRaw !== null) {
    const parsedReqDag = parseRequirementDag(reqDagRaw);
    if (!parsedReqDag.ok) {
      return {
        ok: false,
        issues: [
          finding('REQ_DAG', 'error', `需求 DAG 解析失败：${parsedReqDag.error}`, {
            hint: '打开需求 DAG 编辑器重新保存，或删除 .gatelane/requirements/' + id + '/dag.yaml 恢复默认链',
          }),
        ],
        detail: await buildDetail(root, ws, req),
      };
    }
    const linkedIds = new Set(linked.map((e) => e.card.id));
    const dagCards = parsedReqDag.dag.cards.filter((c) => linkedIds.has(c));
    const nodeSet = new Set<string>([...dagCards, REQ_DAG_START, REQ_DAG_END]);
    const dagEdges = parsedReqDag.dag.edges.filter(
      (e) => nodeSet.has(e.from) && nodeSet.has(e.to) && e.from !== e.to && e.to !== REQ_DAG_START && e.from !== REQ_DAG_END,
    );
    const reqDagCtx: ReqDagContext = { root, req, project, folder: projectDisplayFolder(project), linkedEntries: linked, config };
    const reqDagErrors = validateReqDag(reqDagCtx, dagCards, dagEdges).issues.filter((i) => i.level === 'error');
    if (reqDagErrors.length) {
      return {
        ok: false,
        issues: reqDagErrors.map((i) => ({ ...i, message: `需求 DAG：${i.message}` })),
        detail: await buildDetail(root, ws, req),
      };
    }
  }
  const now = new Date();
  const nowIso = isoNow(now);
  const promoted: string[] = [];
  for (const e of linked) {
    if (e.card.status !== 'backlog') continue;
    const rawOut = updateFrontmatterFields(e.raw, { status: 'ready' });
    await writeFileAtomic(e.filePath, rawOut);
    await appendEvent(projectPaths(project.dir).events, makeEvent('card_status', { from: 'backlog', to: 'ready', by: 'requirement-start' }, e.card.id, now));
    e.raw = rawOut;
    e.card = { ...e.card, status: 'ready' };
    promoted.push(e.card.id);
  }
  req.status = 'developing';
  req.startedAt = nowIso;
  req.updatedAt = nowIso;
  await store.writeRequirement(root, req);
  await appendWorkspaceEvent(root, 'requirement_started', { project: req.project, cards: linked.map((e) => e.card.id), promoted }, id, now);
  const nextRes = nextCandidates(entries.map((e) => e.card), config);
  return {
    ok: true,
    issues: [],
    promoted,
    next: nextRes.candidates.slice(0, 5).map((c) => ({ id: c.card.id, title: c.card.title, wave: c.wave, critical: c.critical })),
    detail: await buildDetail(root, ws, req),
  };
}

export interface CompleteRequirementResultView {
  ok: boolean;
  issues: RuleFinding[];
  detail: RequirementDetailView;
}

/**
 * Human confirmation of 开发完毕: only allowed when the requirement is developing and every
 * linked card is 验收完毕 (status=done) with a human verification record.
 */
export async function svcCompleteRequirement(root: string, id: string): Promise<CompleteRequirementResultView> {
  const ws = await loadWorkspace(root);
  const req = await store.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  const perm = canPerform(req, 'complete');
  if (!perm.ok) {
    return {
      ok: false,
      issues: [finding('REQUIREMENT', 'error', perm.reason ?? '当前状态不可确认开发完毕')],
      detail: await buildDetail(root, ws, req),
    };
  }
  const detail = await buildDetail(root, ws, req);
  if (!detail.allowed.complete) {
    return {
      ok: false,
      issues: detail.completeBlockers.map((b) => finding('REQUIREMENT', 'error', b, { hint: '每张任务卡必须验收完毕（done）且经过人工验证，需求才能确认开发完毕' })),
      detail,
    };
  }
  const now = new Date();
  const nowIso = isoNow(now);
  req.status = 'completed';
  req.completedAt = nowIso;
  req.updatedAt = nowIso;
  await store.writeRequirement(root, req);
  await appendWorkspaceEvent(root, 'requirement_completed', { project: req.project, cards: detail.linkedCards.map((c) => c.id) }, id, now);
  return { ok: true, issues: [], detail: await buildDetail(root, ws, req) };
}

// ---------------------------------------------------------------------------
// project card editing (human review of split cards, before execution)
// ---------------------------------------------------------------------------

export async function svcUpdateProjectCard(
  projectDir: string,
  cardId: string,
  markdown: unknown,
): Promise<{ status: number; json: any }> {
  if (typeof markdown !== 'string' || !markdown.trim()) {
    return { status: 400, json: { ok: false, error: '需要 { markdown: string } 请求体' } };
  }
  const entries = await readProjectCards(projectDir);
  const entry = entries.find((e) => e.card.id === cardId) ?? entries.find((e) => e.card.id.toLowerCase() === cardId.toLowerCase());
  if (!entry) return { status: 404, json: { ok: false, error: `卡片不存在：${cardId}` } };
  if (!EDITABLE_DEP_STATUSES.includes(entry.card.status)) {
    return { status: 403, json: { ok: false, error: `卡片 ${entry.card.id} 已锁定（状态 ${entry.card.status}），不可编辑` } };
  }
  const normalized = markdown.replace(/\r\n/g, '\n');
  const parsed = parseCard(normalized, entry.filePath);
  if (parsed.card.id !== entry.card.id) {
    return {
      status: 422,
      json: {
        ok: false,
        error: `卡片 ID 不允许修改（${entry.card.id} → ${parsed.card.id || '空'}）`,
        issues: [finding('IMPORT', 'error', '卡片 ID 不允许修改', { target: entry.card.id, hint: '保留原 id 字段后重试' })],
      },
    };
  }
  const { config } = await loadProjectConfig(projectDir);
  const { specs, map: specMap } = await readSpecs(projectDir);
  const res = checkCard(
    parsed.card,
    { config, allCardIds: entries.map((e) => e.card.id), specs: specMap, planText: planTextReader(projectDir) },
    parsed.parseIssues,
  );
  const errors = res.issues.filter((i) => i.level === 'error');
  if (errors.length) {
    return { status: 422, json: { ok: false, error: `卡片校验未通过（${errors.length} 个 error），未保存`, issues: res.issues } };
  }
  await writeFileAtomic(entry.filePath, normalized.endsWith('\n') ? normalized : normalized + '\n');
  await appendEvent(projectPaths(projectDir).events, makeEvent('card_edited', { by: 'board' }, entry.card.id));
  return {
    status: 200,
    json: {
      ok: true,
      card: {
        id: parsed.card.id,
        title: parsed.card.title,
        status: parsed.card.status,
        raw: normalized.endsWith('\n') ? normalized : normalized + '\n',
        issues: res.issues,
      },
    },
  };
}

// ---------------------------------------------------------------------------
// workspace overview (tab 1)
// ---------------------------------------------------------------------------

export async function svcWorkspaceOverview(root: string): Promise<WorkspaceOverviewView> {
  const ws = await loadWorkspace(root);
  const now = new Date();
  const reqs = await store.listRequirements(root);
  const allBugs = await listWorkspaceBugs(root).catch(() => []);
  const projects: ProjectSummaryView[] = [];
  const requirementsByStatus = Object.fromEntries(REQUIREMENT_STATUSES.map((s) => [s, 0])) as Record<RequirementStatus, number>;
  const bugsByStatus = Object.fromEntries(BUG_WORKFLOW_STATUSES.map((s) => [s, 0])) as Record<BugStatus, number>;
  for (const b of allBugs) bugsByStatus[b.status] = (bugsByStatus[b.status] ?? 0) + 1;

  for (const p of ws.projects) {
    let config: Config;
    try {
      config = (await loadProjectConfig(p.dir)).config;
    } catch {
      config = defaultConfig({ projectName: path.basename(p.dir) });
    }
    const entries = await readProjectCards(p.dir).catch(() => []);
    const cards = entries.map((e) => e.card);
    const byStatus: Record<string, number> = {
      backlog: 0,
      ready: 0,
      planned: 0,
      in_progress: 0,
      verified: 0,
      reviewed: 0,
      merged: 0,
      done: 0,
      blocked: 0,
      rejected: 0,
    };
    for (const c of cards) byStatus[c.status] = (byStatus[c.status] ?? 0) + 1;
    const cardsTotal = cards.length;
    // 已完成 = 验收完毕 (done) only; merged still awaits human acceptance.
    const finished = byStatus.done ?? 0;
    const inProgress = (byStatus.in_progress ?? 0) + (byStatus.verified ?? 0) + (byStatus.reviewed ?? 0) + (byStatus.merged ?? 0);
    const blocked = byStatus.blocked ?? 0;
    const todo = (byStatus.backlog ?? 0) + (byStatus.ready ?? 0) + (byStatus.planned ?? 0);
    const percent = cardsTotal ? Math.round((finished / cardsTotal) * 100) : 0;

    let agentSummary: { slots: { working: number; stale: number; waitingApproval: number; blocked: number; exited: number; used: number; total: number }; agents: any[] } = {
      slots: { working: 0, stale: 0, waitingApproval: 0, blocked: 0, exited: 0, used: 0, total: config?.agents?.max_total ?? 3 },
      agents: [],
    };
    try {
      const files = await loadAgents(p.dir);
      agentSummary = summarizeAgents(files, config, now);
    } catch {
      // ignore
    }
    const activeAgents = (agentSummary.agents ?? [])
      .filter((a: any) => a.category !== 'exited')
      .slice(0, 6)
      .map((a: any) => ({
        card: a.card,
        agent: a.agent,
        state: a.state,
        ...(a.step ? { step: a.step } : {}),
        category: a.category,
        heartbeatAgeMs: a.heartbeatAgeMs,
      }));

    let dagErrors = 0;
    try {
      const dag = buildDag(toDagCards(cards), config);
      dagErrors = dag.issues.filter((i) => i.level === 'error').length;
    } catch {
      dagErrors = 0;
    }
    const wipCountsRes = wipCounts(cards);
    const events = await readEvents(projectPaths(p.dir).events).catch(() => []);
    const lastEventAt = events.length ? events[events.length - 1].ts : null;

    const linkedReqEntries = new Map<string, { status: string }[]>();
    for (const c of cards) {
      const rid = c.requirement ?? '';
      if (!rid) continue;
      if (!linkedReqEntries.has(rid)) linkedReqEntries.set(rid, []);
      linkedReqEntries.get(rid)!.push({ status: c.status });
    }
    let requirementsTotal = 0;
    let requirementsActive = 0;
    for (const req of reqs) {
      if (req.project !== p.id) continue;
      requirementsTotal++;
      const st = effectiveStatus(req, linkedReqEntries.get(req.id) ?? []);
      requirementsByStatus[st]++;
      if (st !== 'completed') requirementsActive++;
    }
    const projectBugs = allBugs.filter((b) => b.project === p.id);
    const projectBugCounts: Record<string, number> = {};
    for (const b of projectBugs) projectBugCounts[b.status] = (projectBugCounts[b.status] ?? 0) + 1;

    projects.push({
      id: p.id,
      name: p.name,
      folder: projectDisplayFolder(p),
      cardsFolder: `${projectDisplayFolder(p)}/.gatelane/cards`,
      cardsTotal,
      byStatus,
      finished,
      inProgress,
      todo,
      blocked,
      percent,
      agents: {
        working: agentSummary.slots.working,
        stale: agentSummary.slots.stale,
        blocked: agentSummary.slots.blocked,
        waitingApproval: agentSummary.slots.waitingApproval,
        exited: agentSummary.slots.exited,
        slotsUsed: agentSummary.slots.used,
        slotsTotal: agentSummary.slots.total,
      },
      activeAgents,
      wip: {
        inProgress: wipCountsRes.inProgress,
        inReview: wipCountsRes.inReview,
        limitInProgress: config?.wip?.in_progress ?? 3,
        limitInReview: config?.wip?.in_review ?? 3,
      },
      dagErrors,
      requirementsTotal,
      requirementsActive,
      bugsTotal: projectBugs.length,
      bugsOpen: projectBugs.filter((b) => isBugOpen(b.status)).length,
      bugsByStatus: projectBugCounts,
      lastEventAt,
    });
  }

  const totals = {
    projects: projects.length,
    cards: projects.reduce((n, p) => n + p.cardsTotal, 0),
    finished: projects.reduce((n, p) => n + p.finished, 0),
    inProgress: projects.reduce((n, p) => n + p.inProgress, 0),
    todo: projects.reduce((n, p) => n + p.todo, 0),
    blocked: projects.reduce((n, p) => n + p.blocked, 0),
    workingAgents: projects.reduce((n, p) => n + p.agents.working, 0),
    slotsUsed: projects.reduce((n, p) => n + p.agents.slotsUsed, 0),
    slotsTotal: projects.reduce((n, p) => n + p.agents.slotsTotal, 0),
    requirements: reqs.length,
    requirementsActive: projects.reduce((n, p) => n + p.requirementsActive, 0),
    bugs: allBugs.length,
    bugsOpen: allBugs.filter((b) => isBugOpen(b.status)).length,
  };

  return {
    name: ws.name,
    rootFolder: path.basename(ws.root),
    generatedAt: isoNow(now),
    ai: {
      configured: !!ws.config.ai.command,
      label: ws.config.ai.command ? '外部 AI 命令' : '内置模板增强（可在 workspace.yaml 配置 ai.command 接入外部 AI）',
    },
    totals,
    requirementsByStatus,
    bugsByStatus,
    projects,
    issues: ws.issues,
  };
}

// ---------------------------------------------------------------------------
// requirement-scoped DAG (start/end nodes, canvas cards, edge failure policies)
// ---------------------------------------------------------------------------

export interface RequirementDagCardOption {
  id: string;
  title: string;
  type: string;
  status: string;
  risk: string;
  size: string;
  dependsOn: string[];
  onCanvas: boolean;
}

export interface RequirementDagEdgeView {
  id: string;
  from: string;
  to: string;
  onFailure: EdgeFailurePolicy;
}

export interface RequirementDagValidationView {
  ok: boolean;
  issues: RuleFinding[];
  waves: { level: number; cards: string[] }[];
  levels: Record<string, number>;
  criticalPath: string[];
}

export interface RequirementDagDetailView {
  requirementId: string;
  requirementTitle: string;
  project: string;
  projectFolder: string;
  dag: {
    version: number;
    requirement: string;
    project: string;
    cards: string[];
    edges: RequirementDagEdgeView[];
    startMode: 'manual' | 'scheduled';
    schedule: string;
    tokenQuota: number;
    createdAt: string;
    updatedAt: string;
  };
  cards: RequirementDagCardOption[];
  validation: RequirementDagValidationView;
  initialized: boolean;
  dagPath: string;
  startId: string;
  endId: string;
  /** Scheduled-start runtime state (null when no state has been recorded yet). */
  scheduleState: DagScheduleState | null;
  /** Whole-DAG token usage across the requirement's linked task cards vs the DAG quota (quota 0 = unlimited). */
  tokenUsage: { used: number; quota: number; remaining: number | null };
}

interface ReqDagContext {
  root: string;
  req: Requirement;
  project: ProjectDescriptor;
  folder: string;
  linkedEntries: CardFileEntry[];
  config: Config;
}

async function loadReqDagContext(root: string, id: string): Promise<ReqDagContext> {
  const ws = await loadWorkspace(root);
  const req = await store.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  const project = findProject(ws, req.project);
  if (!project) throw new GatelaneError('VALIDATION', `目标项目不存在：${req.project}`);
  const entries = await readProjectCards(project.dir);
  const linkedEntries = entries.filter((e) => e.card.requirement === id);
  const config = (await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: path.basename(project.dir) }) }))).config;
  return { root, req, project, folder: projectDisplayFolder(project), linkedEntries, config };
}

function validateReqDag(
  ctx: ReqDagContext,
  cards: string[],
  edges: RequirementDagEdge[],
  extraIssues: RuleFinding[] = [],
): RequirementDagValidationView {
  const memberSet = new Set(cards);
  const memberCards = ctx.linkedEntries.filter((e) => memberSet.has(e.card.id)).map((e) => e.card);
  const deps = taskDepsFromEdges(cards, edges);
  const synthetic = memberCards.map((c) => ({ ...c, dependsOn: deps[c.id] ?? [] }));
  const model = buildDag(toDagCards(synthetic), ctx.config);
  const issues = [...extraIssues, ...model.issues];
  return {
    ok: !issues.some((i) => i.level === 'error'),
    issues,
    waves: model.waves,
    levels: model.levels,
    criticalPath: model.criticalPath,
  };
}

async function buildReqDagView(ctx: ReqDagContext, dag: RequirementDag, initialized: boolean): Promise<RequirementDagDetailView> {
  const linkedIds = new Set(ctx.linkedEntries.map((e) => e.card.id));
  const cards = dag.cards.filter((c) => linkedIds.has(c));
  const nodeSet = new Set<string>([...cards, REQ_DAG_START, REQ_DAG_END]);
  const edges = dag.edges.filter((e) => nodeSet.has(e.from) && nodeSet.has(e.to) && e.from !== e.to && e.to !== REQ_DAG_START && e.from !== REQ_DAG_END);
  const validation = validateReqDag(ctx, cards, edges);
  const runtimeDir = projectPaths(ctx.project.dir).runtimeAgents;
  let usedTokens = 0;
  for (const e of ctx.linkedEntries) {
    const rtRaw = await readTextFile(path.join(runtimeDir, `${e.card.id}.json`)).catch(() => null);
    if (!rtRaw) continue;
    const rt = parseAgentRuntime(rtRaw);
    usedTokens += Number(rt?.tokens_used ?? 0) || 0;
  }
  const quota = dag.tokenQuota > 0 ? dag.tokenQuota : 0;
  const scheduleState = await readDagScheduleState(ctx.root, ctx.req.id).catch(() => null);
  return {
    requirementId: ctx.req.id,
    requirementTitle: ctx.req.title,
    project: ctx.project.id,
    projectFolder: ctx.folder,
    dag: {
      version: 1,
      requirement: ctx.req.id,
      project: ctx.project.id,
      cards,
      edges: edges.map((e) => ({ id: reqEdgeId(e.from, e.to), from: e.from, to: e.to, onFailure: e.onFailure })),
      startMode: dag.startMode,
      schedule: dag.schedule,
      tokenQuota: dag.tokenQuota,
      createdAt: dag.createdAt,
      updatedAt: dag.updatedAt,
    },
    cards: [...ctx.linkedEntries]
      .sort((a, b) => a.card.id.localeCompare(b.card.id))
      .map((e) => ({
        id: e.card.id,
        title: e.card.title,
        type: e.card.type,
        status: e.card.status,
        risk: e.card.risk,
        size: e.card.size,
        dependsOn: [...e.card.dependsOn],
        onCanvas: cards.includes(e.card.id),
      })),
    validation,
    initialized,
    dagPath: `.gatelane/requirements/${ctx.req.id}/dag.yaml`,
    startId: REQ_DAG_START,
    endId: REQ_DAG_END,
    scheduleState,
    tokenUsage: {
      used: usedTokens,
      quota,
      remaining: quota > 0 ? Math.max(0, quota - usedTokens) : null,
    },
  };
}

/** Get the requirement's DAG; first open auto-initializes a default chain START → cards → END. */
export async function svcGetRequirementDag(root: string, id: string): Promise<RequirementDagDetailView> {
  const ctx = await loadReqDagContext(root, id);
  const raw = await store.readRequirementDagYaml(root, id);
  if (raw === null) {
    const ordered = orderRequirementCards(ctx.linkedEntries.map((e) => ({ id: e.card.id, dependsOn: e.card.dependsOn })));
    const now = isoNow(new Date());
    const dag = defaultRequirementDag({ requirementId: id, project: ctx.project.id, cardIds: ordered, now });
    await store.writeRequirementDagYaml(root, id, serializeRequirementDag(dag));
    return buildReqDagView(ctx, dag, true);
  }
  const parsed = parseRequirementDag(raw);
  if (!parsed.ok) {
    throw new GatelaneError('VALIDATION', `需求 DAG 文件解析失败：${parsed.error}`, `修复或删除 .gatelane/requirements/${id}/dag.yaml 后重新打开可恢复默认链`);
  }
  return buildReqDagView(ctx, parsed.dag, false);
}

/** Non-persisting validation of a requirement DAG draft (for live feedback while editing). */
export async function svcValidateRequirementDagDraft(root: string, id: string, body: any): Promise<RequirementDagValidationView> {
  const ctx = await loadReqDagContext(root, id);
  const allowedIds = ctx.linkedEntries.map((e) => e.card.id);
  const norm = normalizeRequirementDagDraft({ cards: body?.cards, edges: body?.edges }, allowedIds);
  return validateReqDag(ctx, norm.cards, norm.edges, norm.issues);
}

/** Save a requirement DAG draft after structural + DAG (cycle/conflict) validation, plus start mode / schedule / whole-DAG token quota. */
export async function svcSaveRequirementDag(root: string, id: string, body: any): Promise<RequirementDagDetailView> {
  const ctx = await loadReqDagContext(root, id);
  const allowedIds = ctx.linkedEntries.map((e) => e.card.id);
  const norm = normalizeRequirementDagDraft({ cards: body?.cards, edges: body?.edges }, allowedIds);
  const validation = validateReqDag(ctx, norm.cards, norm.edges, norm.issues);
  if (!validation.ok) {
    throw new GatelaneError('VALIDATION', '需求 DAG 校验未通过，无法保存（存在非法连线或成环）', '修复连线后再保存', validation.issues);
  }
  let existingDag: RequirementDag | null = null;
  const existingRaw = await store.readRequirementDagYaml(root, id);
  if (existingRaw) {
    const parsed = parseRequirementDag(existingRaw);
    if (parsed.ok) existingDag = parsed.dag;
  }
  const startModeRaw = body?.startMode !== undefined ? body.startMode : existingDag?.startMode ?? 'manual';
  const scheduleRaw = body?.schedule !== undefined ? body.schedule : existingDag?.schedule ?? '';
  const tokenQuotaRaw = body?.tokenQuota !== undefined ? body.tokenQuota : existingDag?.tokenQuota ?? 0;
  const settings = validateDagSettings(startModeRaw, scheduleRaw, tokenQuotaRaw);
  const nowDate = new Date();
  if (settings.ok && settings.startMode === 'scheduled' && settings.parsedSchedule?.kind === 'once' && settings.parsedSchedule.at) {
    if (settings.parsedSchedule.at.getTime() <= nowDate.getTime()) {
      settings.issues.push(finding('SCHEDULE', 'error', `定时启动时间必须晚于当前时间：${settings.schedule}`, { hint: '把 once 时间改为未来时刻，或改用 manual 手动启动' }));
      settings.ok = false;
    }
  }
  if (!settings.ok) {
    throw new GatelaneError('VALIDATION', '需求 DAG 设置校验未通过，无法保存', '检查启动方式、定时表达式与整条 Token 限额', [...validation.issues, ...settings.issues]);
  }
  const createdAt = existingDag?.createdAt || isoNow(nowDate);
  const now = isoNow(nowDate);
  const dag: RequirementDag = {
    version: 1,
    requirement: id,
    project: ctx.project.id,
    cards: norm.cards,
    edges: norm.edges,
    startMode: settings.startMode,
    schedule: settings.schedule,
    tokenQuota: settings.tokenQuota,
    createdAt,
    updatedAt: now,
  };
  await store.writeRequirementDagYaml(root, id, serializeRequirementDag(dag));

  // Keep scheduled-start state in sync: reset when start mode / schedule changes, keep timer on quota-only edits.
  const existingState = await readDagScheduleState(root, id).catch(() => null);
  const scheduleChanged = !existingDag || !existingState || existingDag.startMode !== dag.startMode || existingDag.schedule !== dag.schedule;
  if (scheduleChanged) {
    const nextDue = dag.startMode === 'scheduled' && settings.parsedSchedule ? nextScheduleRunAt(settings.parsedSchedule, nowDate) : null;
    await writeDagScheduleState(root, id, {
      requirementId: id,
      anchorAt: now,
      nextRunAt: nextDue ? isoNow(nextDue) : null,
      lastRunAt: null,
      lastStatus: null,
      lastError: null,
      updatedAt: now,
    });
  }
  return buildReqDagView(ctx, dag, false);
}

export async function svcGetRequirementDagLayout(root: string, id: string): Promise<unknown> {
  const req = await store.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  const raw = await store.readRequirementDagLayout(root, id).catch(() => null);
  return parseLayout(raw);
}

export async function svcSaveRequirementDagLayout(root: string, id: string, body: unknown): Promise<{ ok: true }> {
  const req = await store.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  if (!isValidLayoutPayload(body)) throw new GatelaneError('VALIDATION', '需要 { positions: Record<id,{x,y}>, viewport?: {x,y,zoom} }');
  const existingRaw = await store.readRequirementDagLayout(root, id).catch(() => null);
  const existing = parseLayout(existingRaw);
  const merged = {
    version: 1,
    viewport: (body as any).viewport ?? existing.viewport,
    positions: { ...existing.positions, ...(body as any).positions },
  };
  await store.writeRequirementDagLayout(root, id, serializeLayout(merged));
  return { ok: true };
}

export { REQUIREMENT_STEPS };
