import { describe, expect, it } from 'vitest';
import {
  AGENT_ROLE_KIND_LABELS,
  DEFAULT_AGENT_ROLES,
  autoRoleKindForCard,
  cloneDefaultAgentRoles,
  resolveAgentRole,
  validateAgentRolesInput,
  type AgentRole,
} from '../../../src/core/agents/roles';
import type { Card } from '../../../src/core/model/card';

function card(over: Partial<Card> & { title?: string; type?: any; writeScope?: string[]; body?: string; agentRole?: string | null }): Card {
  return {
    id: 'X1',
    title: 'Card',
    type: 'feature',
    status: 'backlog',
    risk: 'low',
    size: 'M',
    dependsOn: [],
    writeScope: ['src/x/**'],
    readOnly: [],
    contractRefs: [],
    acceptance: [{ id: 'AC1', text: 'ok', verify: 'manual' }],
    verifyCommands: ['npm test'],
    outOfScope: ['x'],
    plan: { required: false },
    body: '',
    filePath: '',
    rawData: {},
    agentRole: null,
    ...over,
  };
}

describe('agent roles core: defaults, validation, auto resolution', () => {
  it('provides four built-in roles with kind labels, skills, models and token quotas', () => {
    expect(DEFAULT_AGENT_ROLES.map((r) => r.kind)).toEqual(['doc-parse', 'frontend', 'backend', 'test']);
    expect(DEFAULT_AGENT_ROLES.every((r) => r.id && r.name && r.model && r.tokenQuota > 0 && r.skills.length > 0)).toBe(true);
    expect(AGENT_ROLE_KIND_LABELS).toMatchObject({ 'doc-parse': '文档解析', frontend: '前端开发', backend: '后端开发', test: '测试', custom: '自定义' });
    const copy = cloneDefaultAgentRoles();
    copy[0].skills.push('mutated');
    expect(DEFAULT_AGENT_ROLES[0].skills).not.toContain('mutated');
  });

  it('validates role definitions (ids, kinds, model, skills, token quota)', () => {
    const ok = validateAgentRolesInput([
      { id: 'ui-dev', name: 'UI Dev', kind: 'frontend', description: 'd', skills: ['react', ' react ', ''], model: 'model-x', tokenQuota: 1000, enabled: true },
      { id: 'qa-2', name: 'QA', kind: 'test', model: 'model-y', token_quota: 0, enabled: false },
    ]);
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.roles[0]).toMatchObject({ id: 'ui-dev', kind: 'frontend', skills: ['react'], model: 'model-x', tokenQuota: 1000, enabled: true });
    expect(ok.roles[1]).toMatchObject({ id: 'qa-2', tokenQuota: 0, enabled: false, skills: [] });

    expect(validateAgentRolesInput('nope').ok).toBe(false);
    expect(validateAgentRolesInput([{ id: 'Bad_ID', name: 'x', kind: 'backend', model: 'm' }]).ok).toBe(false);
    expect(validateAgentRolesInput([{ id: 'dup', name: 'A', kind: 'backend', model: 'm' }, { id: 'dup', name: 'B', kind: 'test', model: 'm' }]).ok).toBe(false);
    expect(validateAgentRolesInput([{ id: 'a', name: '', kind: 'backend', model: 'm' }]).ok).toBe(false);
    expect(validateAgentRolesInput([{ id: 'a', name: 'A', kind: 'nope', model: 'm' }]).ok).toBe(false);
    expect(validateAgentRolesInput([{ id: 'a', name: 'A', kind: 'backend', model: '' }]).ok).toBe(false);
    expect(validateAgentRolesInput([{ id: 'a', name: 'A', kind: 'backend', model: 'm', tokenQuota: -1 }]).ok).toBe(false);
    expect(validateAgentRolesInput([{ id: 'a', name: 'A', kind: 'backend', model: 'm', tokenQuota: 1.5 }]).ok).toBe(false);
  });

  it('auto resolves role kind from card type, title/body keywords and write_scope', () => {
    expect(autoRoleKindForCard(card({ type: 'docs', title: 'Docs for export', writeScope: [] }))).toBe('doc-parse');
    expect(autoRoleKindForCard(card({ title: '需求文档整理', writeScope: ['README.md'] }))).toBe('doc-parse');
    expect(autoRoleKindForCard(card({ type: 'integration', title: 'Integration regression' }))).toBe('test');
    expect(autoRoleKindForCard(card({ title: '补充 e2e 测试', writeScope: ['tests/e2e/login.spec.ts'] }))).toBe('test');
    expect(autoRoleKindForCard(card({ title: 'Theme toggle', writeScope: ['web/src/App.tsx', 'web/src/styles.css'] }))).toBe('frontend');
    expect(autoRoleKindForCard(card({ title: '前端布局与主题切换', writeScope: ['web/src/styles.css'] }))).toBe('frontend');
    expect(autoRoleKindForCard(card({ title: '导出接口与数据库表', writeScope: ['src/server/api.ts'] }))).toBe('backend');
    expect(autoRoleKindForCard(card({ type: 'contract', title: 'Contract: types', writeScope: ['src/core/model.ts'] }))).toBe('backend');
  });

  it('resolveAgentRole prefers enabled manual role, otherwise auto, with fallback when a kind has no enabled role', () => {
    const roles = cloneDefaultAgentRoles();
    const manual = resolveAgentRole(card({ agentRole: 'frontend-dev', type: 'docs' }), roles);
    expect(manual).toMatchObject({ source: 'manual', kind: 'frontend' });
    expect(manual?.role.id).toBe('frontend-dev');

    // invalid or disabled manual role → auto rule (docs → doc-analyst)
    const invalidManual = resolveAgentRole(card({ agentRole: 'ghost-role', type: 'docs', writeScope: [] }), roles);
    expect(invalidManual).toMatchObject({ source: 'auto', kind: 'doc-parse' });
    expect(invalidManual?.role.id).toBe('doc-analyst');

    const disabledFrontend: AgentRole[] = roles.map((r) => (r.id === 'frontend-dev' ? { ...r, enabled: false } : r));
    const autoFrontend = resolveAgentRole(card({ title: '页面样式', writeScope: ['web/src/styles.css'] }), disabledFrontend);
    // no enabled frontend role → falls back to first enabled role
    expect(autoFrontend).toMatchObject({ source: 'auto' });
    expect(autoFrontend?.role.id).toBe('doc-analyst');
    const disabledManual = resolveAgentRole(card({ agentRole: 'frontend-dev', type: 'docs', writeScope: [] }), disabledFrontend);
    expect(disabledManual).toMatchObject({ source: 'auto', kind: 'doc-parse' });

    expect(resolveAgentRole(card({}), [])).toBeNull();
  });
});
