import type { Card } from '../model/card';

export type AgentRoleKind = 'doc-parse' | 'frontend' | 'backend' | 'test' | 'custom';

export const AGENT_ROLE_KINDS: AgentRoleKind[] = ['doc-parse', 'frontend', 'backend', 'test', 'custom'];

export const AGENT_ROLE_KIND_LABELS: Record<AgentRoleKind, string> = {
  'doc-parse': '文档解析',
  frontend: '前端开发',
  backend: '后端开发',
  test: '测试',
  custom: '自定义',
};

export const AGENT_ROLE_ID_RE = /^[a-z][a-z0-9-]{0,31}$/;

export interface AgentRole {
  id: string;
  name: string;
  kind: AgentRoleKind;
  description: string;
  skills: string[];
  model: string;
  /** 0 = 不限额；>0 为累计 token 上限。 */
  tokenQuota: number;
  enabled: boolean;
}

/** Built-in roles used when `.gatelane/agents/roles.yaml` does not exist yet. */
export const DEFAULT_AGENT_ROLES: AgentRole[] = [
  {
    id: 'doc-analyst',
    name: '文档解析',
    kind: 'doc-parse',
    description: '需求文档解析、规格整理、拆卡与文档同步',
    skills: ['requirement-analysis', 'spec-writing', 'split-cards', 'docs-sync'],
    model: 'claude-sonnet-4.5',
    tokenQuota: 200000,
    enabled: true,
  },
  {
    id: 'frontend-dev',
    name: '前端开发',
    kind: 'frontend',
    description: '前端页面、交互、样式与可访问性实现',
    skills: ['react', 'typescript', 'css', 'vite', 'accessibility'],
    model: 'gpt-5-codex',
    tokenQuota: 500000,
    enabled: true,
  },
  {
    id: 'backend-dev',
    name: '后端开发',
    kind: 'backend',
    description: '接口、服务端逻辑、数据模型与 CLI/适配层实现',
    skills: ['nodejs', 'typescript', 'api', 'database', 'cli'],
    model: 'deepseek-v4',
    tokenQuota: 600000,
    enabled: true,
  },
  {
    id: 'qa-engineer',
    name: '测试',
    kind: 'test',
    description: '测试用例、端到端验证、回归与质量门禁检查',
    skills: ['testing', 'e2e', 'verification', 'regression', 'gate-check'],
    model: 'qwen3-coder',
    tokenQuota: 300000,
    enabled: true,
  },
];

export function cloneDefaultAgentRoles(): AgentRole[] {
  return DEFAULT_AGENT_ROLES.map((r) => ({ ...r, skills: [...r.skills] }));
}

/**
 * Resolve the role kind automatically from a card's type, title/body keywords and write_scope.
 * Pure & deterministic — shared by report/dispatch/UI read models via the adapter service.
 */
export function autoRoleKindForCard(card: Pick<Card, 'title' | 'type' | 'writeScope'> & { body?: string }): AgentRoleKind {
  // Resolve from type + title + write_scope only (card body often mentions unrelated words like "规格").
  const text = (card.title ?? '').toLowerCase();
  const scopes = (card.writeScope ?? []).map((s) => s.toLowerCase());
  const textHit = (re: RegExp) => re.test(text);
  const scopeHit = (re: RegExp) => scopes.some((s) => re.test(s));

  // 1) docs / requirement analysis
  if (
    card.type === 'docs' ||
    textHit(/文档|需求|readme|changelog|设计文档|\bdocs?\b|documentation/) ||
    scopeHit(/(^|\/)docs?\/|readme\.md|changelog\.md/)
  ) {
    return 'doc-parse';
  }
  // 2) testing / verification (dedicated test cards; a feature card with one *.test.* file stays backend/frontend)
  const testScopeRe = /(^|\/)(e2e|tests?|__tests__)\/|\.test\.|\.spec\./;
  if (
    card.type === 'integration' ||
    textHit(/测试|回归|验收|\bverify\b|\be2e\b|\btests?\b/) ||
    (scopes.length > 0 && scopes.every((s) => testScopeRe.test(s)))
  ) {
    return 'test';
  }
  // 3) frontend
  if (
    textHit(/前端|页面|主题|样式|布局|组件|按钮|主题色|界面|看板|\breact\b|\bvue\b|\bcss\b|\bhtml\b|\bfrontend\b|\bweb ui\b/) ||
    scopeHit(/^web\/|(^|\/)(components|views|styles)\/|\.tsx$|\.jsx$|\.css$|frontend\//)
  ) {
    return 'frontend';
  }
  // 4) backend hints (explicit) or default backend for contract/feature/etc.
  if (
    textHit(/后端|接口|服务端|数据库|适配|核心|\bapi\b|\bcli\b|\bbackend\b|\bserver\b/) ||
    scopeHit(/^src\/(server|adapters|core|cli)|(^|\/)(api|db|database|server)\/|\.sql$/)
  ) {
    return 'backend';
  }
  return 'backend';
}

export interface ResolvedAgentRole {
  role: AgentRole;
  source: 'manual' | 'auto';
  /** The kind used to pick the role (manual role's own kind, or auto-derived kind). */
  kind: AgentRoleKind;
}

/**
 * Resolve which role's Agent should execute a card:
 * manual `agent_role` frontmatter (if it points at an enabled role) > auto rule (first enabled role of that kind) > first enabled role.
 */
export function resolveAgentRole(
  card: Pick<Card, 'agentRole' | 'title' | 'type' | 'writeScope' | 'body'>,
  roles: AgentRole[],
): ResolvedAgentRole | null {
  const enabled = roles.filter((r) => r.enabled);
  const assigned = card.agentRole && card.agentRole !== 'auto' ? card.agentRole.trim() : '';
  if (assigned) {
    const manual = roles.find((r) => r.id === assigned && r.enabled);
    if (manual) return { role: manual, source: 'manual', kind: manual.kind };
  }
  const kind = autoRoleKindForCard(card);
  const byKind = enabled.find((r) => r.kind === kind);
  if (byKind) return { role: byKind, source: 'auto', kind };
  const fallback = enabled[0];
  if (fallback) return { role: fallback, source: 'auto', kind: fallback.kind };
  return null;
}

export interface AgentRoleValidationError {
  ok: false;
  error: string;
}

export function validateAgentRolesInput(raw: unknown): { ok: true; roles: AgentRole[] } | AgentRoleValidationError {
  if (!Array.isArray(raw)) return { ok: false, error: 'roles 必须是数组' };
  const out: AgentRole[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as any;
    const label = `roles[${i}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { ok: false, error: `${label} 必须是对象` };
    const id = String(item.id ?? '').trim();
    if (!AGENT_ROLE_ID_RE.test(id)) return { ok: false, error: `${label}.id 非法：${id || '(空)'}（需小写字母开头，仅含 a-z0-9-，最长 32）` };
    if (seen.has(id)) return { ok: false, error: `角色 ID 重复：${id}` };
    seen.add(id);
    const name = String(item.name ?? '').trim();
    if (!name) return { ok: false, error: `${label}.name 不能为空` };
    if (name.length > 60) return { ok: false, error: `${label}.name 不能超过 60 个字符` };
    const kind = String(item.kind ?? '').trim() as AgentRoleKind;
    if (!(AGENT_ROLE_KINDS as string[]).includes(kind)) {
      return { ok: false, error: `${label}.kind 非法：${String(item.kind ?? '')}（可选：${AGENT_ROLE_KINDS.join(' / ')}）` };
    }
    const model = String(item.model ?? '').trim();
    if (!model) return { ok: false, error: `${label}.model 不能为空（请填写该角色使用的大模型）` };
    if (model.length > 80) return { ok: false, error: `${label}.model 不能超过 80 个字符` };
    const rawQuota = item.tokenQuota !== undefined ? item.tokenQuota : item.token_quota;
    const tokenQuota = rawQuota === undefined || rawQuota === null || rawQuota === '' ? 0 : Number(rawQuota);
    if (!Number.isFinite(tokenQuota) || tokenQuota < 0 || Math.floor(tokenQuota) !== tokenQuota) {
      return { ok: false, error: `${label}.tokenQuota 必须是非负整数（0 表示不限额）` };
    }
    const rawSkills = Array.isArray(item.skills) ? item.skills : [];
    const skills: string[] = [];
    for (const s of rawSkills) {
      const v = typeof s === 'string' ? s.trim() : '';
      if (v && !skills.includes(v)) skills.push(v);
    }
    out.push({
      id,
      name,
      kind,
      description: String(item.description ?? '').trim(),
      skills,
      model,
      tokenQuota,
      enabled: item.enabled === undefined ? true : !!item.enabled,
    });
  }
  return { ok: true, roles: out };
}
