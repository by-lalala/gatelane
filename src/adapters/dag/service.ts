import { loadProjectConfig, loadRawCards } from '../fs/project';
import { findProject, loadWorkspace, projectDisplayFolder, type ProjectDescriptor, type WorkspaceDescriptor } from '../workspace';
import * as dagStore from './store';
import { parseCard } from '../../core/card/parse';
import { buildDag } from '../../core/dag/build';
import { toDagCards } from '../../core/dispatch/ready';
import { defaultConfig, type Config } from '../../core/config/schema';
import type { Card } from '../../core/model/card';
import type { DagModel } from '../../core/model/dag';
import { finding, type RuleFinding } from '../../core/rules/registry';
import {
  buildEntityDagCards,
  deriveDagDeps,
  nextDagId,
  pruneDagDeps,
  type DagEntity,
} from '../../core/dag/entity';
import { GatelaneError } from '../../shared/errors';
import { isoNow } from '../../shared/time';

export interface DagCardOption {
  id: string;
  title: string;
  type: string;
  status: string;
  risk: string;
  size: string;
  requirement: string | null;
  dependsOn: string[];
}

export interface DagValidationView {
  ok: boolean;
  waves: { level: number; cards: string[] }[];
  levels: Record<string, number>;
  criticalPath: string[];
  conflicts: unknown[];
  issues: RuleFinding[];
}

export interface DagSummaryView {
  id: string;
  name: string;
  description: string;
  cards: string[];
  cardsCount: number;
  depsCount: number;
  waves: { level: number; cards: string[] }[];
  waveCount: number;
  errors: number;
  warnings: number;
  issues: RuleFinding[];
  valid: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DagListView {
  projectId: string;
  projectName: string;
  projectFolder: string;
  total: number;
  cardsTotal: number;
  cards: DagCardOption[];
  dags: DagSummaryView[];
  invalidFiles: { file: string; error: string }[];
}

export interface DagDetailView {
  projectId: string;
  projectFolder: string;
  dag: DagEntity;
  summary: DagSummaryView;
  cards: DagCardOption[];
  validation: DagValidationView;
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

interface ProjectCtx {
  ws: WorkspaceDescriptor;
  project: ProjectDescriptor;
  folder: string;
  cards: Card[];
  config: Config;
}

async function loadCtx(root: string, projectId: string): Promise<ProjectCtx> {
  const ws = await loadWorkspace(root);
  const project = findProject(ws, projectId);
  if (!project) throw new GatelaneError('NOT_FOUND', `项目不存在：${projectId}`);
  const folder = projectDisplayFolder(project);
  let cards: Card[] = [];
  try {
    const raws = await loadRawCards(project.dir);
    cards = raws.map((r) => parseCard(r.raw, r.filePath).card);
  } catch {
    cards = [];
  }
  const config = (await loadProjectConfig(project.dir).catch(() => ({ config: defaultConfig({ projectName: project.name }) }))).config;
  return { ws, project, folder, cards, config };
}

function toCardOptions(cards: Card[]): DagCardOption[] {
  return [...cards]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((c) => ({
      id: c.id,
      title: c.title,
      type: c.type,
      status: c.status,
      risk: c.risk,
      size: c.size,
      requirement: c.requirement ?? null,
      dependsOn: [...c.dependsOn],
    }));
}

function modelValidation(model: DagModel, issues?: RuleFinding[]): DagValidationView {
  const all = issues ?? model.issues;
  return {
    ok: !all.some((i) => i.level === 'error'),
    waves: model.waves,
    levels: model.levels,
    criticalPath: model.criticalPath,
    conflicts: model.conflicts,
    issues: all,
  };
}

function summarize(dag: DagEntity, model: DagModel): DagSummaryView {
  const issues = model.issues;
  const errors = issues.filter((i) => i.level === 'error').length;
  const warnings = issues.filter((i) => i.level !== 'error').length;
  let depsCount = 0;
  for (const list of Object.values(dag.deps)) depsCount += list.length;
  return {
    id: dag.id,
    name: dag.name,
    description: dag.description,
    cards: [...dag.cards],
    cardsCount: dag.cards.length,
    depsCount,
    waves: model.waves,
    waveCount: model.waves.length,
    errors,
    warnings,
    issues,
    valid: errors === 0,
    createdAt: dag.createdAt,
    updatedAt: dag.updatedAt,
  };
}

function buildDetail(ctx: ProjectCtx, dag: DagEntity): DagDetailView {
  const memberCards = buildEntityDagCards(ctx.cards, dag);
  const model = buildDag(toDagCards(memberCards), ctx.config);
  const validation = modelValidation(model);
  const summary = summarize(dag, model);
  return {
    projectId: ctx.project.id,
    projectFolder: ctx.folder,
    dag,
    summary,
    cards: toCardOptions(memberCards),
    validation,
  };
}

function normalizeMemberIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw) {
    const s = typeof x === 'string' ? x.trim() : '';
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

function validateMemberSelection(ctx: ProjectCtx, memberIds: string[]): void {
  if (!memberIds.length) {
    throw new GatelaneError('VALIDATION', '请至少选择一张任务卡编入 DAG', '在卡片列表里勾选要编排的任务卡');
  }
  const known = new Set(ctx.cards.map((c) => c.id));
  const missing = memberIds.filter((id) => !known.has(id));
  if (missing.length) {
    throw new GatelaneError('VALIDATION', `任务卡不存在：${missing.join('、')}`, '刷新任务卡列表后重新选择');
  }
}

/** Validate explicit deps map: keys and referenced ids must belong to the member set. */
function validateDepsShape(memberIds: string[], deps: Record<string, unknown>): RuleFinding[] {
  const set = new Set(memberIds);
  const issues: RuleFinding[] = [];
  for (const [id, list] of Object.entries(deps)) {
    if (!set.has(id)) {
      issues.push(finding('C006', 'error', `依赖归属卡片 ${id} 不在本 DAG 中`, { target: id, hint: '只能编排已编入本 DAG 的卡片' }));
      continue;
    }
    if (!Array.isArray(list)) {
      issues.push(finding('C006', 'error', `卡片 ${id} 的依赖必须是数组`, { target: id }));
      continue;
    }
    for (const d of list) {
      if (typeof d !== 'string') continue;
      if (d === id) {
        issues.push(finding('C006', 'error', `卡片 ${id} 依赖了自身`, { target: id, hint: '移除自依赖' }));
      } else if (!set.has(d)) {
        issues.push(finding('C006', 'error', `卡片 ${id} 依赖 ${d} 不存在于本 DAG`, { target: id, hint: '先把被依赖的卡片编入本 DAG，或移除该依赖' }));
      }
    }
  }
  return issues;
}

function toDepsRecord(v: unknown): Record<string, string[]> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out: Record<string, string[]> = {};
  for (const [k, list] of Object.entries(v as Record<string, unknown>)) {
    if (!Array.isArray(list) || !list.every((x) => typeof x === 'string')) return null;
    out[k] = list as string[];
  }
  return out;
}

function requiresModelOk(validation: DagValidationView, ctxMsg: string): void {
  if (validation.ok) return;
  throw new GatelaneError('VALIDATION', ctxMsg, '修复问题（如成环、依赖冲突）后再保存', validation.issues);
}

// ---------------------------------------------------------------------------
// public services
// ---------------------------------------------------------------------------

export async function svcListProjectDags(root: string, projectId: string): Promise<DagListView> {
  const ctx = await loadCtx(root, projectId);
  const { dags, errors } = await dagStore.loadDags(ctx.project.dir);
  const summaries: DagSummaryView[] = [];
  for (const dag of dags) {
    const memberCards = buildEntityDagCards(ctx.cards, dag);
    const model = buildDag(toDagCards(memberCards), ctx.config);
    summaries.push(summarize(dag, model));
  }
  return {
    projectId: ctx.project.id,
    projectName: ctx.project.name,
    projectFolder: ctx.folder,
    total: summaries.length,
    cardsTotal: ctx.cards.length,
    cards: toCardOptions(ctx.cards),
    dags: summaries,
    invalidFiles: errors,
  };
}

export async function svcGetProjectDag(root: string, projectId: string, dagId: string): Promise<DagDetailView> {
  const ctx = await loadCtx(root, projectId);
  const dag = await dagStore.loadDag(ctx.project.dir, dagId);
  if (!dag) throw new GatelaneError('NOT_FOUND', `DAG 不存在：${dagId}`);
  return buildDetail(ctx, dag);
}

export async function svcCreateProjectDag(root: string, projectId: string, body: any): Promise<DagDetailView> {
  const ctx = await loadCtx(root, projectId);
  const name = String(body?.name ?? '').trim();
  if (!name) throw new GatelaneError('VALIDATION', 'DAG 名称不能为空', '给新 DAG 起一个名称');
  if (name.length > 80) throw new GatelaneError('VALIDATION', 'DAG 名称不能超过 80 个字符');
  const description = String(body?.description ?? '').trim();
  const memberIds = normalizeMemberIds(body?.cards);
  validateMemberSelection(ctx, memberIds);
  const cardDeps: Record<string, string[]> = {};
  for (const c of ctx.cards) cardDeps[c.id] = c.dependsOn;
  const providedDeps = body?.deps !== undefined ? toDepsRecord(body.deps) : null;
  if (body?.deps !== undefined && providedDeps === null) {
    throw new GatelaneError('VALIDATION', 'deps 必须是 Record<cardId, string[]>');
  }
  let deps: Record<string, string[]>;
  let extraIssues: RuleFinding[] = [];
  if (providedDeps) {
    extraIssues = validateDepsShape(memberIds, providedDeps);
    deps = pruneDagDeps(memberIds, providedDeps);
  } else {
    deps = deriveDagDeps(memberIds, cardDeps);
  }
  const existing = (await dagStore.loadDags(ctx.project.dir)).dags.map((d) => d.id);
  const now = isoNow(new Date());
  const dag: DagEntity = {
    version: 1,
    id: nextDagId(existing),
    name,
    description,
    cards: memberIds,
    deps,
    createdAt: now,
    updatedAt: now,
  };
  const candidateDetail = buildDetail(ctx, dag);
  if (extraIssues.length) requiresModelOk({ ...candidateDetail.validation, ok: false, issues: [...extraIssues, ...candidateDetail.validation.issues] }, 'DAG 依赖非法');
  await dagStore.writeDag(ctx.project.dir, dag);
  return candidateDetail;
}

export async function svcUpdateProjectDag(root: string, projectId: string, dagId: string, body: any): Promise<DagDetailView> {
  const ctx = await loadCtx(root, projectId);
  const existing = await dagStore.loadDag(ctx.project.dir, dagId);
  if (!existing) throw new GatelaneError('NOT_FOUND', `DAG 不存在：${dagId}`);
  let name = existing.name;
  if (body?.name !== undefined) {
    name = String(body.name).trim();
    if (!name) throw new GatelaneError('VALIDATION', 'DAG 名称不能为空');
    if (name.length > 80) throw new GatelaneError('VALIDATION', 'DAG 名称不能超过 80 个字符');
  }
  let description = existing.description;
  if (body?.description !== undefined) description = String(body.description).trim();

  const cardDeps: Record<string, string[]> = {};
  for (const c of ctx.cards) cardDeps[c.id] = c.dependsOn;
  let memberIds = existing.cards;
  let deps = existing.deps;
  let extraIssues: RuleFinding[] = [];

  if (body?.cards !== undefined) {
    memberIds = normalizeMemberIds(body.cards);
    validateMemberSelection(ctx, memberIds);
    if (body?.deps !== undefined) {
      const provided = toDepsRecord(body.deps);
      if (!provided) throw new GatelaneError('VALIDATION', 'deps 必须是 Record<cardId, string[]>');
      extraIssues = validateDepsShape(memberIds, provided);
      deps = pruneDagDeps(memberIds, provided);
    } else {
      // keep customized edges among surviving members; initialize newly added members from card depends_on
      const kept = pruneDagDeps(memberIds, existing.deps);
      const previous = new Set(existing.cards);
      const added = memberIds.filter((id) => !previous.has(id));
      const derivedForAdded = deriveDagDeps(added, cardDeps);
      const merged: Record<string, string[]> = { ...kept, ...derivedForAdded };
      // also keep existing members' dependencies on newly added cards if their card declares them? Keep custom edges untouched.
      deps = pruneDagDeps(memberIds, merged);
    }
  } else if (body?.deps !== undefined) {
    const provided = toDepsRecord(body.deps);
    if (!provided) throw new GatelaneError('VALIDATION', 'deps 必须是 Record<cardId, string[]>');
    extraIssues = validateDepsShape(memberIds, provided);
    deps = pruneDagDeps(memberIds, { ...existing.deps, ...provided });
  } else {
    // name/description only update; still validate existing edges
  }

  const updated: DagEntity = {
    ...existing,
    name,
    description,
    cards: memberIds,
    deps,
    updatedAt: isoNow(new Date()),
  };
  const candidateDetail = buildDetail(ctx, updated);
  if (extraIssues.length) {
    requiresModelOk({ ...candidateDetail.validation, ok: false, issues: [...extraIssues, ...candidateDetail.validation.issues] }, 'DAG 依赖非法');
  }
  requiresModelOk(candidateDetail.validation, 'DAG 校验未通过，无法保存（存在成环或依赖冲突）');
  await dagStore.writeDag(ctx.project.dir, updated);
  return candidateDetail;
}

export async function svcDeleteProjectDag(root: string, projectId: string, dagId: string): Promise<{ ok: true; id: string }> {
  const ctx = await loadCtx(root, projectId);
  const removed = await dagStore.removeDag(ctx.project.dir, dagId);
  if (!removed) throw new GatelaneError('NOT_FOUND', `DAG 不存在：${dagId}`);
  await dagStore.removeDagLayout(ctx.project.dir, dagId);
  return { ok: true, id: dagId };
}

export async function svcValidateDagEntityDraft(root: string, projectId: string, dagId: string | null, body: any): Promise<DagValidationView> {
  const ctx = await loadCtx(root, projectId);
  let memberIds: string[];
  let baseDeps: Record<string, string[]> = {};
  if (dagId) {
    const dag = await dagStore.loadDag(ctx.project.dir, dagId);
    if (!dag) throw new GatelaneError('NOT_FOUND', `DAG 不存在：${dagId}`);
    memberIds = dag.cards;
    baseDeps = dag.deps;
  } else {
    memberIds = normalizeMemberIds(body?.cards ?? Object.keys(body?.deps ?? {}));
    validateMemberSelection(ctx, memberIds);
  }
  const provided = body?.deps !== undefined ? toDepsRecord(body.deps) : {};
  if (provided === null) throw new GatelaneError('VALIDATION', 'deps 必须是 Record<cardId, string[]>');
  const extraIssues = validateDepsShape(memberIds, provided);
  const effectiveDeps = pruneDagDeps(memberIds, { ...baseDeps, ...provided });
  const set = new Set(memberIds);
  const synthetic = ctx.cards
    .filter((c) => set.has(c.id))
    .map((c) => ({ ...c, dependsOn: [...(effectiveDeps[c.id] ?? [])] }));
  const model = buildDag(toDagCards(synthetic), ctx.config);
  const view = modelValidation(model, [...extraIssues, ...model.issues]);
  return view;
}

export async function svcGetDagLayout(root: string, projectId: string, dagId: string): Promise<unknown> {
  const ctx = await loadCtx(root, projectId);
  return dagStore.readDagLayout(ctx.project.dir, dagId);
}

export async function svcSaveDagLayout(root: string, projectId: string, dagId: string, body: unknown): Promise<{ ok: true }> {
  const ctx = await loadCtx(root, projectId);
  const res = await dagStore.writeDagLayout(ctx.project.dir, dagId, body);
  if (!res.ok) throw new GatelaneError('VALIDATION', res.error);
  return { ok: true };
}
