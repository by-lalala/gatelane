import { loadRawCards } from '../fs/project';
import { parseCard } from '../../core/card/parse';
import { findProject, loadWorkspace, projectDisplayFolder } from '../workspace';
import * as reqStore from '../requirement/store';
import { REQUIREMENT_STATUS_LABELS } from '../../core/requirement/model';
import {
  SKILL_ID_RE,
  defaultSkillBody,
  normalizeSkillSources,
  normalizeSkillTags,
  parseSkillMarkdown,
  serializeSkillMarkdown,
  skillPreview,
  slugifySkillId,
  toSkillSummary,
  validateSkillDraft,
  type Skill,
  type SkillOrigin,
  type SkillSummary,
} from '../../core/skills/model';
import type { SkillAiContext, SkillSourceExcerpt } from '../../core/skills/ai';
import { runSkillAi, type SkillAiDraftResult } from './ai';
import * as store from './store';
import { GatelaneError } from '../../shared/errors';
import { isoNow } from '../../shared/time';

export interface SkillView extends SkillSummary {
  body: string;
  filePath: string;
}

function toSkillView(skill: Skill): SkillView {
  return {
    ...toSkillSummary(skill),
    body: skill.body,
    filePath: `.gatelane/skills/${skill.id}/SKILL.md`,
  };
}

async function loadExistingSkill(root: string, id: string): Promise<Skill> {
  const cleanId = String(id ?? '').trim();
  if (!SKILL_ID_RE.test(cleanId)) throw new GatelaneError('NOT_FOUND', `Skill 不存在：${cleanId || '(空)'}`);
  const raw = await store.readSkillRaw(root, cleanId);
  if (raw === null) throw new GatelaneError('NOT_FOUND', `Skill 不存在：${cleanId}`);
  const parsed = parseSkillMarkdown(raw, { fallbackId: cleanId });
  if (!parsed.ok) {
    throw new GatelaneError('VALIDATION', `Skill 文件解析失败：${parsed.error}`, `修复或删除 .gatelane/skills/${cleanId}/SKILL.md 后重试`);
  }
  return parsed.skill;
}

/** Unique auto-derived id: append -2, -3 … when colliding (capped at 48 chars). */
function uniqueAutoId(base: string, existing: Set<string>): string {
  if (!existing.has(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const suffix = `-${n}`;
    const cand = `${base.slice(0, 48 - suffix.length).replace(/-+$/g, '')}${suffix}`;
    if (!existing.has(cand)) return cand;
  }
  return `${base.slice(0, 40)}-${Date.now()}`;
}

/** List all workspace skills (summaries sorted by updatedAt desc, then id). */
export async function svcListSkills(root: string): Promise<{ skills: SkillSummary[]; total: number }> {
  const ids = await store.listSkillIds(root);
  const skills: SkillSummary[] = [];
  for (const id of ids) {
    const raw = await store.readSkillRaw(root, id);
    if (raw === null) continue;
    const parsed = parseSkillMarkdown(raw, { fallbackId: id });
    if (!parsed.ok) continue;
    skills.push(toSkillSummary(parsed.skill));
  }
  skills.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.id.localeCompare(b.id));
  return { skills, total: skills.length };
}

export async function svcGetSkill(root: string, id: string): Promise<SkillView> {
  return toSkillView(await loadExistingSkill(root, id));
}

export interface CreateSkillInput {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  tags?: unknown;
  body?: unknown;
  source?: unknown;
  sources?: unknown;
}

export async function svcCreateSkill(root: string, body: CreateSkillInput): Promise<SkillView> {
  const name = String(body?.name ?? '').trim();
  const description = String(body?.description ?? '').trim();
  const explicitId = typeof body?.id === 'string' ? body.id.trim() : '';
  const existingIds = new Set(await store.listSkillIds(root));
  let id: string;
  if (explicitId) {
    if (!SKILL_ID_RE.test(explicitId)) {
      throw new GatelaneError(
        'VALIDATION',
        `Skill ID 非法：${explicitId}（需小写字母开头，仅含小写字母、数字与 -，最长 48 字符）`,
        '例如 order-export-flow',
      );
    }
    if (existingIds.has(explicitId)) {
      throw new GatelaneError('VALIDATION', `Skill 已存在：${explicitId}`, '换一个 Skill ID，或先在左侧选中它进行编辑');
    }
    id = explicitId;
  } else {
    id = uniqueAutoId(slugifySkillId(name), existingIds);
  }
  const rawBody = typeof body?.body === 'string' && body.body.trim() ? body.body : defaultSkillBody(name, description);
  const v = validateSkillDraft({ id, name, description, tags: body?.tags, body: rawBody });
  if (!v.ok) {
    throw new GatelaneError('VALIDATION', `Skill 校验未通过：${v.issues.map((i) => i.message).join('；')}`, '检查 Skill 名称、ID 与正文', v.issues);
  }
  const now = isoNow();
  const source: SkillOrigin = body?.source === 'ai' || body?.source === 'distilled' ? body.source : 'manual';
  const skill: Skill = {
    ...v.normalized,
    source,
    sources: normalizeSkillSources(body?.sources),
    createdAt: now,
    updatedAt: now,
  };
  await store.writeSkillRaw(root, id, serializeSkillMarkdown(skill));
  return toSkillView(skill);
}

export interface UpdateSkillInput {
  name?: unknown;
  description?: unknown;
  tags?: unknown;
  body?: unknown;
}

export async function svcUpdateSkill(root: string, id: string, body: UpdateSkillInput): Promise<SkillView> {
  const existing = await loadExistingSkill(root, id);
  const v = validateSkillDraft({
    id: existing.id,
    name: body?.name !== undefined ? body.name : existing.name,
    description: body?.description !== undefined ? body.description : existing.description,
    tags: body?.tags !== undefined ? body.tags : existing.tags,
    body: body?.body !== undefined ? body.body : existing.body,
  });
  if (!v.ok) {
    throw new GatelaneError('VALIDATION', `Skill 校验未通过：${v.issues.map((i) => i.message).join('；')}`, '检查 Skill 名称与正文', v.issues);
  }
  const updated: Skill = {
    ...existing,
    ...v.normalized,
    id: existing.id,
    source: existing.source,
    sources: existing.sources,
    createdAt: existing.createdAt || isoNow(),
    updatedAt: isoNow(),
  };
  await store.writeSkillRaw(root, existing.id, serializeSkillMarkdown(updated));
  return toSkillView(updated);
}

export async function svcDeleteSkill(root: string, id: string): Promise<{ ok: true; id: string }> {
  const existing = await loadExistingSkill(root, id);
  await store.removeSkillDir(root, existing.id);
  return { ok: true, id: existing.id };
}

export interface SkillAiResultView {
  optimizer: 'builtin' | 'command';
  note: string;
  draft: Required<SkillAiDraftResult>;
}

export interface AiSkillInput {
  skillId?: unknown;
  name?: unknown;
  description?: unknown;
  tags?: unknown;
  body?: unknown;
  instruction?: unknown;
}

/** AI edit/supplement/optimize a skill draft (does NOT save; returns a reviewable draft). */
export async function svcAiSkill(root: string, body: AiSkillInput): Promise<SkillAiResultView> {
  const skillId = typeof body?.skillId === 'string' ? body.skillId.trim() : '';
  const base = skillId ? await loadExistingSkill(root, skillId) : null;
  const name = body?.name !== undefined ? String(body.name ?? '') : base?.name ?? '';
  const description = body?.description !== undefined ? String(body.description ?? '') : base?.description ?? '';
  const tags = body?.tags !== undefined ? normalizeSkillTags(body.tags) : [...(base?.tags ?? [])];
  const bodyText = body?.body !== undefined ? String(body.body ?? '') : base?.body ?? '';
  const instruction = typeof body?.instruction === 'string' ? body.instruction.trim() : '';
  if (!name.trim() && !bodyText.trim() && !instruction) {
    throw new GatelaneError('VALIDATION', '请先填写 Skill 名称/正文，或输入 AI 补充优化要求', '例如：补充失败处理步骤与验收检查清单');
  }
  const ws = await loadWorkspace(root);
  const ctx: SkillAiContext = {
    mode: 'optimize',
    ...(base ? { id: base.id } : {}),
    name,
    description,
    tags,
    body: bodyText,
    instruction,
    workspaceName: ws.name,
  };
  const result = await runSkillAi({ workspaceRoot: root, ai: ws.config.ai, context: ctx });
  if (!result.ok || !result.draft) {
    throw new GatelaneError('VALIDATION', result.error ?? 'AI 编辑补充优化失败', '检查 workspace.yaml 的 ai.command 配置，或稍后重试');
  }
  const draftName = String(result.draft.name ?? '').trim() || name.trim() || 'AI 优化 Skill';
  const draft: Required<SkillAiDraftResult> = {
    id: base?.id ?? (result.draft.id && SKILL_ID_RE.test(result.draft.id) ? result.draft.id : slugifySkillId(draftName)),
    name: draftName,
    description: String(result.draft.description ?? description ?? '').trim(),
    tags: normalizeSkillTags(result.draft.tags),
    body: String(result.draft.body ?? '').trim() ? String(result.draft.body) : defaultSkillBody(draftName, description),
  };
  return { optimizer: result.optimizer, note: result.note, draft };
}

export interface DistillSkillInput {
  projectId?: unknown;
  requirementIds?: unknown;
  cardIds?: unknown;
  instruction?: unknown;
  name?: unknown;
  description?: unknown;
  tags?: unknown;
}

export interface DistillSkillResultView extends SkillAiResultView {
  sources: { kind: 'requirement' | 'card'; id: string; title: string }[];
}

/** Distill a new skill draft from selected requirements and/or project task cards (does NOT save). */
export async function svcDistillSkill(root: string, body: DistillSkillInput): Promise<DistillSkillResultView> {
  const ws = await loadWorkspace(root);
  const projectId = String(body?.projectId ?? '').trim();
  const project = findProject(ws, projectId);
  if (!project) throw new GatelaneError('NOT_FOUND', `项目不存在：${projectId || '(未指定)'}`);
  const reqIds = Array.isArray(body?.requirementIds) ? body.requirementIds.map((x) => String(x)) : [];
  const cardIds = Array.isArray(body?.cardIds) ? body.cardIds.map((x) => String(x)) : [];
  if (!reqIds.length && !cardIds.length) {
    throw new GatelaneError('VALIDATION', '请至少选择一个需求或任务卡作为蒸馏来源', '在弹窗中勾选需求文档或任务卡');
  }
  const sources: SkillSourceExcerpt[] = [];
  const seen = new Set<string>();
  for (const rid of reqIds) {
    const key = `req:${rid}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const req = await reqStore.loadRequirement(root, rid);
    if (!req) throw new GatelaneError('VALIDATION', `需求不存在：${rid}`, '刷新来源列表后重新勾选');
    sources.push({ kind: 'requirement', id: req.id, title: req.title, markdown: req.content });
  }
  if (cardIds.length) {
    const raws = await loadRawCards(project.dir);
    const byId = new Map<string, { card: ReturnType<typeof parseCard>['card']; raw: string }>();
    for (const r of raws) {
      const p = parseCard(r.raw, r.filePath);
      byId.set(p.card.id, { card: p.card, raw: r.raw });
    }
    for (const cid of cardIds) {
      const key = `card:${cid}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = byId.get(cid) ?? byId.get(cid.toUpperCase());
      if (!entry) throw new GatelaneError('VALIDATION', `任务卡不存在或不属于当前项目：${cid}`, '刷新来源列表后重新勾选');
      sources.push({ kind: 'card', id: entry.card.id, title: entry.card.title, markdown: entry.raw });
    }
  }
  const ctx: SkillAiContext = {
    mode: 'distill',
    ...(String(body?.name ?? '').trim() ? { name: String(body.name).trim() } : {}),
    ...(String(body?.description ?? '').trim() ? { description: String(body.description).trim() } : {}),
    tags: normalizeSkillTags(body?.tags),
    instruction: typeof body?.instruction === 'string' ? body.instruction.trim() : '',
    sources,
    projectName: project.name,
    workspaceName: ws.name,
  };
  const result = await runSkillAi({ workspaceRoot: root, ai: ws.config.ai, context: ctx });
  if (!result.ok || !result.draft) {
    throw new GatelaneError('VALIDATION', result.error ?? 'AI 蒸馏失败', '检查 workspace.yaml 的 ai.command 配置，或稍后重试');
  }
  const draftName = String(result.draft.name ?? '').trim() || ctx.name || '蒸馏 Skill';
  const existingIds = new Set(await store.listSkillIds(root));
  const aiId = result.draft.id && SKILL_ID_RE.test(result.draft.id) ? result.draft.id : slugifySkillId(draftName);
  const suggestedId = uniqueAutoId(aiId, existingIds);
  const draft: Required<SkillAiDraftResult> = {
    id: suggestedId,
    name: draftName,
    description: String(result.draft.description ?? ctx.description ?? '').trim(),
    tags: normalizeSkillTags(result.draft.tags),
    body: String(result.draft.body ?? '').trim() ? String(result.draft.body) : defaultSkillBody(draftName, ctx.description),
  };
  return {
    optimizer: result.optimizer,
    note: result.note,
    draft,
    sources: sources.map((s) => ({ kind: s.kind, id: s.id, title: s.title })),
  };
}

export interface SkillSourceRequirementView {
  id: string;
  title: string;
  status: string;
  statusLabel: string;
  updatedAt: string;
  preview: string;
  cards: { id: string; title: string; type: string; status: string }[];
}

export interface SkillSourceCardView {
  id: string;
  title: string;
  type: string;
  status: string;
  risk: string;
  size: string;
  requirement: string | null;
}

export interface SkillSourcesView {
  projectId: string;
  projectName: string;
  projectFolder: string;
  requirements: SkillSourceRequirementView[];
  cards: SkillSourceCardView[];
}

/** Requirements + task cards of a project usable as distillation sources. */
export async function svcListSkillSources(root: string, projectIdInput: string): Promise<SkillSourcesView> {
  const ws = await loadWorkspace(root);
  const projectId = String(projectIdInput ?? '').trim();
  const project = findProject(ws, projectId);
  if (!project) throw new GatelaneError('NOT_FOUND', `项目不存在：${projectId || '(未指定)'}`);
  const reqs = (await reqStore.listRequirements(root)).filter((r) => r.project === project.id);
  const raws = await loadRawCards(project.dir);
  const cards: SkillSourceCardView[] = raws
    .map((r) => parseCard(r.raw, r.filePath).card)
    .map((c) => ({
      id: c.id,
      title: c.title,
      type: c.type,
      status: c.status,
      risk: c.risk,
      size: c.size,
      requirement: c.requirement ?? null,
    }))
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const requirements: SkillSourceRequirementView[] = reqs
    .map((r) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      statusLabel: REQUIREMENT_STATUS_LABELS[r.status] ?? r.status,
      updatedAt: r.updatedAt,
      preview: skillPreview(r.content),
      cards: cards.filter((c) => c.requirement === r.id).map((c) => ({ id: c.id, title: c.title, type: c.type, status: c.status })),
    }))
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.id.localeCompare(b.id));
  return {
    projectId: project.id,
    projectName: project.name,
    projectFolder: projectDisplayFolder(project),
    requirements,
    cards,
  };
}
