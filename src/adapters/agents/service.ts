import path from 'node:path';
import fsSync from 'node:fs';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { ensureDir, readTextFile, writeFileAtomic, writeJsonAtomic } from '../fs/atomic';
import { updateFrontmatterFields } from '../fs/frontmatter';
import { loadRawAgents, loadRawCards, projectPaths } from '../fs/project';
import { appendEvent, makeEvent } from '../fs/events';
import { findProject, loadWorkspace, projectDisplayFolder } from '../workspace';
import { parseCard } from '../../core/card/parse';
import { parseAgentRuntime, upsertAgentRuntime, isValidAgentState } from '../../core/agents/runtime';
import { AGENT_STATES, type AgentRuntimeFile } from '../../core/model/agent';
import {
  AGENT_ROLE_KIND_LABELS,
  cloneDefaultAgentRoles,
  resolveAgentRole,
  validateAgentRolesInput,
  type AgentRole,
  type AgentRoleKind,
} from '../../core/agents/roles';
import { GatelaneError } from '../../shared/errors';
import { parseRequirementDag } from '../../core/requirement/dag';

/** Roles live at workspace root `.gatelane/agents/roles.yaml`; CLI may run inside a project subfolder. */
export function rolesFile(root: string): string {
  return path.join(root, '.gatelane', 'agents', 'roles.yaml');
}

export async function resolveRoleWorkspaceRoot(startDir: string): Promise<string> {
  let cur = path.resolve(startDir);
  for (let i = 0; i < 8; i++) {
    if (fsSync.existsSync(path.join(cur, '.gatelane', 'workspace.yaml'))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return path.resolve(startDir);
}

interface ParsedRoles {
  roles: AgentRole[];
  isDefault: boolean;
}

function parseRolesYaml(raw: string): { ok: true; roles: AgentRole[] } | { ok: false; error: string } {
  let data: any;
  try {
    data = parseYaml(raw);
  } catch (e: any) {
    return { ok: false, error: `YAML 解析失败：${e?.message ?? String(e)}` };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, error: '文件内容必须是 YAML 对象 { version, roles }' };
  if (data.roles === undefined) return { ok: false, error: '缺少 roles 列表' };
  return validateAgentRolesInput(data.roles);
}

export async function loadRolesForProject(projectDir: string): Promise<ParsedRoles & { rolesRoot: string }> {
  const rolesRoot = await resolveRoleWorkspaceRoot(projectDir);
  const raw = await readTextFile(rolesFile(rolesRoot)).catch(() => null);
  if (raw === null) return { roles: cloneDefaultAgentRoles(), isDefault: true, rolesRoot };
  const parsed = parseRolesYaml(raw);
  if (!parsed.ok) {
    throw new GatelaneError('VALIDATION', `Agent 角色配置无效：${parsed.error}`, '修复或删除 .gatelane/agents/roles.yaml 后重试');
  }
  return { roles: parsed.roles, isDefault: false, rolesRoot };
}

export interface AgentRoleUsageView {
  usedTokens: number;
  activeAgents: number;
  assignedCards: number;
  manualCards: number;
}

export interface AgentRoleView extends AgentRole {
  kindLabel: string;
  usage: AgentRoleUsageView;
}

export interface AgentRolesView {
  roles: AgentRoleView[];
  defaults: AgentRole[];
  isDefault: boolean;
  filePath: string;
}

async function collectRoleUsage(wsRoot: string, roles: AgentRole[]): Promise<Map<string, AgentRoleUsageView>> {
  const ws = await loadWorkspace(wsRoot);
  const stats = new Map<string, AgentRoleUsageView>();
  for (const r of roles) stats.set(r.id, { usedTokens: 0, activeAgents: 0, assignedCards: 0, manualCards: 0 });
  for (const p of ws.projects) {
    const rawAgents = await loadRawAgents(p.dir).catch(() => []);
    for (const r of rawAgents) {
      const rt = parseAgentRuntime(r.raw);
      if (!rt || !rt.role_id) continue;
      const st = stats.get(rt.role_id);
      if (!st) continue;
      st.usedTokens += Number(rt.tokens_used ?? 0) || 0;
      if (rt.state !== 'exited') st.activeAgents += 1;
    }
    const rawCards = await loadRawCards(p.dir).catch(() => []);
    for (const rc of rawCards) {
      try {
        const card = parseCard(rc.raw, rc.filePath).card;
        const res = resolveAgentRole(card, roles);
        if (!res) continue;
        const st = stats.get(res.role.id);
        if (!st) continue;
        st.assignedCards += 1;
        if (res.source === 'manual') st.manualCards += 1;
      } catch {
        continue;
      }
    }
  }
  return stats;
}

/** List roles with kind labels + usage/card counts (workspace-wide). */
export async function svcListAgentRoles(root: string): Promise<AgentRolesView> {
  const loaded = await loadRolesForProject(root);
  const usage = await collectRoleUsage(loaded.rolesRoot, loaded.roles);
  return {
    roles: loaded.roles.map((r) => ({
      ...r,
      kindLabel: AGENT_ROLE_KIND_LABELS[r.kind],
      usage: usage.get(r.id) ?? { usedTokens: 0, activeAgents: 0, assignedCards: 0, manualCards: 0 },
    })),
    defaults: cloneDefaultAgentRoles(),
    isDefault: loaded.isDefault,
    filePath: '.gatelane/agents/roles.yaml',
  };
}

/** Persist the whole roles list to `.gatelane/agents/roles.yaml`. */
export async function svcSaveAgentRoles(root: string, body: any): Promise<AgentRolesView> {
  const rawRoles = body && typeof body === 'object' && !Array.isArray(body) && body.roles !== undefined ? body.roles : body;
  const v = validateAgentRolesInput(rawRoles);
  if (!v.ok) throw new GatelaneError('VALIDATION', `Agent 角色配置无效：${v.error}`, '检查角色 ID / 名称 / 类型 / 大模型 / Token 额度');
  const rolesRoot = await resolveRoleWorkspaceRoot(root);
  const file = rolesFile(rolesRoot);
  await ensureDir(path.dirname(file));
  const yaml = stringifyYaml(
    {
      version: 1,
      roles: v.roles.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        description: r.description,
        skills: r.skills,
        model: r.model,
        token_quota: r.tokenQuota,
        enabled: r.enabled,
      })),
    },
    { lineWidth: 0 },
  );
  await writeFileAtomic(file, yaml);
  return svcListAgentRoles(root);
}

export interface AgentAssignmentView {
  id: string;
  title: string;
  type: string;
  size: string;
  requirement: string | null;
  /** Raw agent_role frontmatter value (null / 'auto' = automatic). */
  agentRoleRaw: string | null;
  /** Selected manual role id if frontmatter points at an existing role (even if disabled). */
  manualRoleId: string | null;
  resolvedRoleId: string | null;
  resolvedRoleName: string | null;
  resolvedKind: AgentRoleKind | null;
  resolvedKindLabel: string | null;
  model: string | null;
  skills: string[];
  tokenQuota: number | null;
  source: 'manual' | 'auto' | 'none';
}

function buildAssignmentView(card: ReturnType<typeof parseCard>['card'], roles: AgentRole[]): AgentAssignmentView {
  const rawAssigned = card.agentRole && card.agentRole !== 'auto' ? card.agentRole.trim() : null;
  const manualExists = rawAssigned && roles.some((r) => r.id === rawAssigned) ? rawAssigned : null;
  const resolved = resolveAgentRole(card, roles);
  return {
    id: card.id,
    title: card.title,
    type: card.type,
    size: card.size,
    requirement: card.requirement ?? null,
    agentRoleRaw: card.agentRole ?? null,
    manualRoleId: manualExists,
    resolvedRoleId: resolved?.role.id ?? null,
    resolvedRoleName: resolved?.role.name ?? null,
    resolvedKind: resolved?.kind ?? null,
    resolvedKindLabel: resolved ? AGENT_ROLE_KIND_LABELS[resolved.kind] : null,
    model: resolved?.role.model ?? null,
    skills: resolved?.role.skills ?? [],
    tokenQuota: resolved?.role.tokenQuota ?? null,
    source: resolved?.source ?? 'none',
  };
}

export interface AgentAssignmentsView {
  projectId: string;
  projectName: string;
  projectFolder: string;
  roles: AgentRole[];
  cards: AgentAssignmentView[];
}

/** Per-card role assignment + resolved role (used by Agents view and requirement DAG editor). */
export async function svcGetProjectAssignments(root: string, projectId: string): Promise<AgentAssignmentsView> {
  const ws = await loadWorkspace(root);
  const project = findProject(ws, projectId);
  if (!project) throw new GatelaneError('NOT_FOUND', `项目不存在：${projectId}`);
  const { roles } = await loadRolesForProject(root);
  const rawCards = await loadRawCards(project.dir);
  const cards = rawCards
    .map((rc) => parseCard(rc.raw, rc.filePath).card)
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  return {
    projectId: project.id,
    projectName: project.name,
    projectFolder: projectDisplayFolder(project),
    roles,
    cards: cards.map((c) => buildAssignmentView(c, roles)),
  };
}

/** Manually assign a role to a card (`agent_role` frontmatter), or reset to automatic with null/'auto'. */
export async function svcSetCardAgentRole(
  root: string,
  projectId: string,
  cardId: string,
  roleIdInput: unknown,
): Promise<AgentAssignmentView> {
  const ws = await loadWorkspace(root);
  const project = findProject(ws, projectId);
  if (!project) throw new GatelaneError('NOT_FOUND', `项目不存在：${projectId}`);
  const { roles } = await loadRolesForProject(root);
  let roleId: string | null = null;
  if (roleIdInput !== null && roleIdInput !== undefined) {
    const s = String(roleIdInput).trim();
    if (s && s !== 'auto') roleId = s;
  }
  if (roleId) {
    const role = roles.find((r) => r.id === roleId);
    if (!role) throw new GatelaneError('VALIDATION', `Agent 角色不存在：${roleId}`, '先在「Agents → Agent 角色」中创建该角色');
    if (!role.enabled) throw new GatelaneError('VALIDATION', `Agent 角色「${role.name}」已禁用，不能分配`, '先启用该角色或选择其他角色');
  }
  const rawCards = await loadRawCards(project.dir);
  let target: { raw: string; filePath: string; card: ReturnType<typeof parseCard>['card'] } | null = null;
  for (const rc of rawCards) {
    const parsed = parseCard(rc.raw, rc.filePath).card;
    if (parsed.id === cardId || parsed.id.toLowerCase() === cardId.toLowerCase()) {
      target = { raw: rc.raw, filePath: rc.filePath, card: parsed };
      break;
    }
  }
  if (!target) throw new GatelaneError('NOT_FOUND', `卡片不存在：${cardId}`);
  const before = target.card.agentRole ?? null;
  const updatedRaw = updateFrontmatterFields(target.raw, { agent_role: roleId ?? undefined });
  await writeFileAtomic(target.filePath, updatedRaw);
  await appendEvent(
    projectPaths(project.dir).events,
    makeEvent('card_role_set', { from: before ?? 'auto', to: roleId ?? 'auto' }, target.card.id),
  );
  const afterCard = parseCard(updatedRaw, target.filePath).card;
  return buildAssignmentView(afterCard, roles);
}

export interface CardAgentRoleInfo {
  assignedRoleId: string | null;
  manualRoleId: string | null;
  roleId: string | null;
  roleName: string | null;
  kind: AgentRoleKind | null;
  kindLabel: string | null;
  model: string | null;
  skills: string[];
  tokenQuota: number | null;
  source: 'manual' | 'auto' | 'none';
}

/** Resolved role info for one card (embedded in card detail API). */
export async function svcGetCardRoleInfo(
  root: string,
  _projectId: string,
  card: ReturnType<typeof parseCard>['card'],
): Promise<CardAgentRoleInfo> {
  const { roles } = await loadRolesForProject(root);
  const a = buildAssignmentView(card, roles);
  return {
    assignedRoleId: a.agentRoleRaw && a.agentRoleRaw !== 'auto' ? a.agentRoleRaw : null,
    manualRoleId: a.manualRoleId,
    roleId: a.resolvedRoleId,
    roleName: a.resolvedRoleName,
    kind: a.resolvedKind,
    kindLabel: a.resolvedKindLabel,
    model: a.model,
    skills: a.skills,
    tokenQuota: a.tokenQuota,
    source: a.source,
  };
}

export interface ReportAgentInput {
  cardId: string;
  state: string;
  step?: string;
  note?: string;
  agent?: string;
  /** Explicit role override; null/'auto' uses card assignment/auto rules. */
  roleId?: string | null;
  model?: string;
  /** Token usage increment for this report (accumulated into runtime file). */
  tokensDelta?: number;
  now?: Date;
}

export interface ReportAgentResult {
  file: AgentRuntimeFile;
  stateChanged: boolean;
  firstReport: boolean;
  role: AgentRole | null;
  roleSource: 'manual' | 'auto' | 'override' | 'none';
  tokensDelta: number;
  tokensUsed: number;
}

/**
 * Shared agent report (CLI `agent report`): resolves role (override > manual card > auto),
 * enforces the role's token quota, accumulates usage and records events on state change.
 */
export async function svcReportAgent(projectDir: string, input: ReportAgentInput): Promise<ReportAgentResult> {
  if (!isValidAgentState(input.state)) {
    throw new GatelaneError('USAGE', `非法 state：${input.state}`, `可选：${AGENT_STATES.join(' / ')}`);
  }
  const rawCards = await loadRawCards(projectDir);
  let target: { raw: string; filePath: string; card: ReturnType<typeof parseCard>['card'] } | null = null;
  for (const rc of rawCards) {
    const parsed = parseCard(rc.raw, rc.filePath).card;
    if (parsed.id === input.cardId || parsed.id.toLowerCase() === input.cardId.toLowerCase()) {
      target = { raw: rc.raw, filePath: rc.filePath, card: parsed };
      break;
    }
  }
  if (!target) throw new GatelaneError('NOT_FOUND', `未找到卡片：${input.cardId}`, '运行 gatelane card list 查看可用卡');
  const { roles, rolesRoot } = await loadRolesForProject(projectDir);
  let role: AgentRole | null = null;
  let roleSource: ReportAgentResult['roleSource'] = 'none';
  const override = input.roleId !== undefined && input.roleId !== null ? String(input.roleId).trim() : '';
  if (override && override !== 'auto') {
    const found = roles.find((r) => r.id === override);
    if (!found) throw new GatelaneError('VALIDATION', `Agent 角色不存在：${override}`, `可选角色：${roles.map((r) => r.id).join(' / ') || '（无）'}`);
    if (!found.enabled) throw new GatelaneError('VALIDATION', `Agent 角色「${found.name}」已禁用`, '先启用该角色或更换 --role');
    role = found;
    roleSource = 'override';
  } else {
    const resolved = resolveAgentRole(target.card, roles);
    role = resolved?.role ?? null;
    roleSource = resolved ? resolved.source : 'none';
  }
  const delta = input.tokensDelta === undefined ? 0 : Number(input.tokensDelta);
  if (!Number.isFinite(delta) || delta < 0 || Math.floor(delta) !== delta) {
    throw new GatelaneError('USAGE', '--tokens 必须是非负整数（本次新增 token 用量）');
  }
  const runtimeFile = path.join(projectPaths(projectDir).runtimeAgents, `${target.card.id}.json`);
  const existing = parseAgentRuntime((await readTextFile(runtimeFile)) ?? '');
  const usedBefore = Number(existing?.tokens_used ?? 0) || 0;
  const usedAfter = usedBefore + delta;
  const quota = role?.tokenQuota ?? 0;
  if (quota > 0 && usedAfter > quota) {
    throw new GatelaneError(
      'VALIDATION',
      `Agent 角色「${role!.name}」Token 额度不足：已用 ${usedBefore} + 本次 ${delta} > 额度 ${quota}`,
      '在「Agents → Agent 角色」调高 tokenQuota，或减少本次调用后重试',
    );
  }
  // Whole-DAG token quota: sum runtime token usage of every card linked to the same requirement.
  const reqId = target.card.requirement ?? '';
  if (reqId && delta > 0) {
    const dagRaw = await readTextFile(path.join(rolesRoot, '.gatelane', 'requirements', reqId, 'dag.yaml')).catch(() => null);
    if (dagRaw) {
      const parsedDag = parseRequirementDag(dagRaw);
      if (parsedDag.ok && parsedDag.dag.tokenQuota > 0) {
        const reqCardIds = new Set<string>();
        for (const rc of rawCards) {
          const c = parseCard(rc.raw, rc.filePath).card;
          if (c.requirement === reqId) reqCardIds.add(c.id);
        }
        let dagUsedBefore = 0;
        for (const r of await loadRawAgents(projectDir).catch(() => [])) {
          const rt = parseAgentRuntime(r.raw);
          if (!rt || !reqCardIds.has(rt.card)) continue;
          dagUsedBefore += Number(rt.tokens_used ?? 0) || 0;
        }
        const dagUsedAfter = dagUsedBefore + delta;
        if (dagUsedAfter > parsedDag.dag.tokenQuota) {
          throw new GatelaneError(
            'VALIDATION',
            `需求「${reqId}」整条 DAG Token 限额不足：已用 ${dagUsedBefore} + 本次 ${delta} > 限额 ${parsedDag.dag.tokenQuota}`,
            '在需求 DAG 的「启动与限额」中调高整条 Token 限额，或减少本次调用后重试',
          );
        }
      }
    }
  }
  const model = input.model?.trim() || role?.model || existing?.model;
  const up = upsertAgentRuntime({
    existing,
    card: target.card.id,
    agent: input.agent || existing?.agent || 'agent',
    state: input.state,
    step: input.step,
    note: input.note,
    roleId: role?.id ?? existing?.role_id,
    model: model ?? undefined,
    tokensUsed: usedAfter,
    now: input.now,
  });
  await writeJsonAtomic(runtimeFile, up.file);
  if (up.stateChanged) {
    await appendEvent(
      projectPaths(projectDir).events,
      makeEvent(
        'agent_activity',
        {
          agent: up.file.agent,
          state: up.file.state,
          ...(up.file.step ? { step: up.file.step } : {}),
          ...(up.file.note ? { note: up.file.note } : {}),
          ...(up.file.role_id ? { role_id: up.file.role_id } : {}),
          ...(up.file.model ? { model: up.file.model } : {}),
          ...(delta > 0 ? { tokens_delta: delta, tokens_used: usedAfter } : {}),
        },
        target.card.id,
        input.now,
      ),
    );
  }
  return {
    file: up.file,
    stateChanged: up.stateChanged,
    firstReport: up.firstReport,
    role,
    roleSource,
    tokensDelta: delta,
    tokensUsed: usedAfter,
  };
}
