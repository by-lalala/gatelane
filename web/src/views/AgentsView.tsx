import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AgentAssignmentsResponse,
  AgentRole,
  AgentRoleAssignment,
  AgentRolesResponse,
  BoardSnapshot,
} from '../api/types';

type EventItem = BoardSnapshot['events'][number];
import { fetchAgentAssignments, fetchAgentRoles, saveAgentRoles } from '../api/client';
import { Pagination, usePagination } from '../components/Pagination';

interface Props {
  snapshot: BoardSnapshot;
  projectId: string;
}

const KIND_OPTIONS: { value: string; label: string }[] = [
  { value: 'doc-parse', label: '文档解析' },
  { value: 'frontend', label: '前端开发' },
  { value: 'backend', label: '后端开发' },
  { value: 'test', label: '测试' },
  { value: 'custom', label: '自定义' },
];

const KIND_LABELS: Record<string, string> = Object.fromEntries(KIND_OPTIONS.map((k) => [k.value, k.label]));
const MODEL_SUGGESTIONS = ['claude-sonnet-4.5', 'gpt-5-codex', 'deepseek-v4', 'qwen3-coder', 'gemini-2.5-pro'];

interface RoleDraft {
  id: string;
  name: string;
  kind: string;
  description: string;
  skillsText: string;
  model: string;
  tokenQuota: string;
  enabled: boolean;
}

interface EditorState {
  mode: 'new' | 'edit';
  originalId?: string;
  draft: RoleDraft;
  busy: boolean;
  error: string | null;
}

function ageText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s 前`;
  return `${Math.round(s / 60)}m 前`;
}

function fmtNum(n: number | null | undefined): string {
  return Number(n ?? 0).toLocaleString();
}

function draftFromRole(r: AgentRole): RoleDraft {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    description: r.description ?? '',
    skillsText: (r.skills ?? []).join(', '),
    model: r.model ?? '',
    tokenQuota: String(r.tokenQuota ?? 0),
    enabled: r.enabled !== false,
  };
}

function EventDetail({ e }: { e: EventItem }) {
  if (e.event === 'verified') return <span>{e.data?.passed ? ' ✓' : ' ✗'}</span>;
  if (e.event === 'gate_run') {
    return (
      <span>
        {' '}
        {e.data?.passed ? '✓' : '✗'} {Array.isArray(e.data?.violations) ? (e.data.violations as string[]).join(' ') : ''}
      </span>
    );
  }
  if (e.event === 'agent_activity') {
    return (
      <span>
        {' '}
        {String(e.data?.agent ?? '')} {String(e.data?.state ?? '')} {e.data?.step ? `· ${String(e.data.step)}` : ''}
        {e.data?.role_id ? ` · 角色 ${String(e.data.role_id)}` : ''}
        {e.data?.model ? ` · ${String(e.data.model)}` : ''}
        {e.data?.tokens_delta ? ` · +${String(e.data.tokens_delta)} tokens` : ''}
      </span>
    );
  }
  if (e.event === 'card_role_set') {
    return (
      <span>
        {' '}
        角色 {String(e.data?.from ?? 'auto')} → {String(e.data?.to ?? 'auto')}
      </span>
    );
  }
  return null;
}

export function AgentsView({ snapshot, projectId }: Props) {
  const [rolesData, setRolesData] = useState<AgentRolesResponse | null>(null);
  const [assignments, setAssignments] = useState<AgentAssignmentsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [roleQuery, setRoleQuery] = useState('');
  const [runQuery, setRunQuery] = useState('');
  const [eventQuery, setEventQuery] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const r = await fetchAgentRoles();
      setRolesData(r);
      setLoadError(null);
    } catch (e: any) {
      setLoadError(e?.message ?? String(e));
    }
    try {
      const a = await fetchAgentAssignments(projectId);
      setAssignments(a);
    } catch {
      // assignments only enrich role detail; role config still works without it
    }
  }, [projectId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Refresh role usage / assignments when the board snapshot changes (e.g. agent reports).
  useEffect(() => {
    void loadAll();
  }, [snapshot?.seq, loadAll]);

  const roles: AgentRole[] = rolesData?.roles ?? [];
  const roleById = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);

  useEffect(() => {
    if (!roles.length) {
      if (selectedRoleId) setSelectedRoleId(null);
      return;
    }
    if (!selectedRoleId || !roles.some((r) => r.id === selectedRoleId)) {
      setSelectedRoleId(roles[0].id);
    }
  }, [roles, selectedRoleId]);

  const agents = snapshot.agents;
  const working = agents.filter((a) => a.category === 'working').length;
  const waiting = agents.filter((a) => a.category === 'waiting_approval').length;
  const blocked = agents.filter((a) => a.category === 'blocked').length;
  const stale = agents.filter((a) => a.category === 'stale').length;
  const cardById = new Map(snapshot.cards.map((c) => [c.id, c]));
  const eventsNewestFirst = [...snapshot.events].reverse();

  const totalTokens = roles.reduce((n, r) => n + (r.usage?.usedTokens ?? 0), 0);
  const totalQuota = roles.reduce((n, r) => n + Math.max(0, r.tokenQuota ?? 0), 0);

  // card → resolved role + cards grouped by resolved role (for detail & activity filtering)
  const cardRoleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of assignments?.cards ?? []) {
      if (c.resolvedRoleId) map.set(c.id, c.resolvedRoleId);
    }
    for (const c of snapshot.cards) {
      if (c.agentRole && c.agentRole !== 'auto' && roleById.has(c.agentRole)) map.set(c.id, c.agentRole);
    }
    return map;
  }, [assignments, snapshot.cards, roleById]);

  const cardsByRole = useMemo(() => {
    const map = new Map<string, AgentRoleAssignment[]>();
    for (const c of assignments?.cards ?? []) {
      if (!c.resolvedRoleId) continue;
      const arr = map.get(c.resolvedRoleId) ?? [];
      arr.push(c);
      map.set(c.resolvedRoleId, arr);
    }
    return map;
  }, [assignments]);

  const selectedRole = selectedRoleId ? roleById.get(selectedRoleId) ?? null : null;

  const roleAgents = useMemo(() => {
    if (!selectedRole) return [];
    return agents.filter((a) => {
      if (a.roleId) return a.roleId === selectedRole.id;
      return cardRoleMap.get(a.card) === selectedRole.id;
    });
  }, [agents, selectedRole, cardRoleMap]);

  const roleEvents = useMemo(() => {
    if (!selectedRole) return [];
    return eventsNewestFirst
      .filter((e) => {
        const data = e.data as any;
        if (data?.role_id && data.role_id === selectedRole.id) return true;
        if (e.event === 'card_role_set' && (data?.to === selectedRole.id || data?.from === selectedRole.id)) return true;
        if (e.card && cardRoleMap.get(e.card) === selectedRole.id) return true;
        return false;
      })
      .slice(0, 40);
  }, [eventsNewestFirst, selectedRole, cardRoleMap]);

  const roleCards = selectedRole ? cardsByRole.get(selectedRole.id) ?? [] : [];

  const filteredRoles = (() => {
    const q = roleQuery.trim().toLowerCase();
    if (!q) return roles;
    return roles.filter((r) =>
      [r.id, r.name, r.kind, r.kindLabel ?? '', r.description ?? '', r.model ?? '', ...(r.skills ?? [])].join('\n').toLowerCase().includes(q),
    );
  })();
  const rolePager = usePagination(filteredRoles.length, roleQuery.trim(), 10);
  const pagedRoles = filteredRoles.slice(rolePager.start, rolePager.end);

  const filteredRoleAgents = useMemo(() => {
    const q = runQuery.trim().toLowerCase();
    if (!q) return roleAgents;
    return roleAgents.filter((a) => {
      const card = cardById.get(a.card);
      const r = a.roleId ? roleById.get(a.roleId) : selectedRole;
      return [a.card, card?.title ?? '', a.agent, a.roleId ?? '', r?.name ?? '', a.model ?? '', a.state, a.category, a.step ?? '', a.branch ?? '', a.worktree ?? '']
        .join('\n')
        .toLowerCase()
        .includes(q);
    });
  }, [roleAgents, runQuery, cardById, roleById, selectedRole]);
  const runPager = usePagination(filteredRoleAgents.length, `${selectedRoleId ?? ''}|${runQuery.trim()}`, 10);
  const pagedRoleAgents = filteredRoleAgents.slice(runPager.start, runPager.end);

  const filteredRoleEvents = useMemo(() => {
    const q = eventQuery.trim().toLowerCase();
    if (!q) return roleEvents;
    return roleEvents.filter((e) =>
      [e.ts, e.event, e.card ?? '', JSON.stringify(e.data ?? {})].join('\n').toLowerCase().includes(q),
    );
  }, [roleEvents, eventQuery]);
  const eventPager = usePagination(filteredRoleEvents.length, `${selectedRoleId ?? ''}|${eventQuery.trim()}`, 10);
  const pagedRoleEvents = filteredRoleEvents.slice(eventPager.start, eventPager.end);

  const openNewRole = () => {
    setEditor({
      mode: 'new',
      draft: { id: '', name: '', kind: 'backend', description: '', skillsText: '', model: '', tokenQuota: '300000', enabled: true },
      busy: false,
      error: null,
    });
  };

  const openEditRole = (r: AgentRole) => {
    setEditor({ mode: 'edit', originalId: r.id, draft: draftFromRole(r), busy: false, error: null });
  };

  const patchDraft = (patch: Partial<RoleDraft>) => {
    setEditor((prev) => (prev ? { ...prev, draft: { ...prev.draft, ...patch }, error: null } : prev));
  };

  const saveEditor = async () => {
    if (!editor || !rolesData) return;
    const d = editor.draft;
    const quotaNum = Number(d.tokenQuota === '' ? 0 : d.tokenQuota);
    if (!d.id.trim() || !d.name.trim() || !d.model.trim()) {
      setEditor({ ...editor, error: '请填写角色 ID、角色名称与大模型' });
      return;
    }
    if (!Number.isFinite(quotaNum) || quotaNum < 0 || Math.floor(quotaNum) !== quotaNum) {
      setEditor({ ...editor, error: 'Token 额度必须是非负整数（0 表示不限额）' });
      return;
    }
    const nextRole: AgentRole = {
      id: d.id.trim(),
      name: d.name.trim(),
      kind: d.kind,
      description: d.description.trim(),
      skills: d.skillsText
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean),
      model: d.model.trim(),
      tokenQuota: quotaNum,
      enabled: d.enabled,
    };
    if (editor.mode === 'new' && rolesData.roles.some((r) => r.id === nextRole.id)) {
      setEditor({ ...editor, error: `角色 ID 已存在：${nextRole.id}` });
      return;
    }
    const nextRoles =
      editor.mode === 'new'
        ? [...rolesData.roles, nextRole]
        : rolesData.roles.map((r) => (r.id === editor.originalId ? nextRole : r));
    setEditor({ ...editor, busy: true, error: null });
    try {
      const res = await saveAgentRoles(nextRoles);
      if (res.status === 200 && res.body?.ok) {
        setEditor(null);
        setRolesData(res.body as AgentRolesResponse);
        setSelectedRoleId(nextRole.id);
        await loadAll();
        setMsg({ kind: 'ok', text: `已保存 Agent 角色「${nextRole.name}」` });
      } else {
        setEditor({ ...editor, busy: false, error: res.body?.error ?? `保存失败（HTTP ${res.status}）` });
      }
    } catch (e: any) {
      setEditor({ ...editor, busy: false, error: `保存失败：${e?.message ?? e}` });
    }
  };

  const deleteRole = async (role: AgentRole) => {
    if (!rolesData) return;
    if (!window.confirm(`删除 Agent 角色「${role.name}」？已手动分配该角色的任务卡会自动回退到自动解析。`)) return;
    try {
      const res = await saveAgentRoles(rolesData.roles.filter((r) => r.id !== role.id));
      if (res.status === 200 && res.body?.ok) {
        setRolesData(res.body as AgentRolesResponse);
        setSelectedRoleId(null);
        await loadAll();
        setMsg({ kind: 'ok', text: `已删除 Agent 角色「${role.name}」` });
      } else {
        setMsg({ kind: 'err', text: res.body?.error ?? `删除失败（HTTP ${res.status}）` });
      }
    } catch (e: any) {
      setMsg({ kind: 'err', text: `删除失败：${e?.message ?? e}` });
    }
  };

  const resetDefaults = async () => {
    if (!rolesData) return;
    if (!window.confirm('恢复为内置默认角色（文档解析 / 前端开发 / 后端开发 / 测试）？将覆盖当前角色配置。')) return;
    try {
      const res = await saveAgentRoles(rolesData.defaults ?? []);
      if (res.status === 200 && res.body?.ok) {
        setRolesData(res.body as AgentRolesResponse);
        setSelectedRoleId(null);
        await loadAll();
        setMsg({ kind: 'ok', text: '已恢复内置默认 Agent 角色配置' });
      } else {
        setMsg({ kind: 'err', text: res.body?.error ?? '恢复默认失败' });
      }
    } catch (e: any) {
      setMsg({ kind: 'err', text: `恢复默认失败：${e?.message ?? e}` });
    }
  };

  const used = selectedRole?.usage?.usedTokens ?? 0;
  const quota = selectedRole?.tokenQuota ?? 0;
  const pct = quota > 0 ? Math.min(100, Math.round((used / quota) * 100)) : 0;
  const over = quota > 0 && used > quota;

  return (
    <div className="agents-view">
      <div className="agents-summary">
        <span className="chip chip-working">工作中 {working}</span>
        <span className="chip">待确认 {waiting}</span>
        <span className="chip chip-blocked">阻塞 {blocked}</span>
        <span className="chip chip-stale">失联 {stale}</span>
        <span className="chip">
          槽位 {snapshot.counts.slots.used}/{snapshot.counts.slots.total}
        </span>
        <span className="chip">Agent 角色 {roles.length}</span>
        <span className="chip">
          Token 已用 {fmtNum(totalTokens)}
          {totalQuota > 0 ? ` / ${fmtNum(totalQuota)}` : ''}
        </span>
      </div>

      {loadError ? <div className="req-msg req-msg-err">读取 Agent 角色配置失败：{loadError}</div> : null}
      {msg ? <div className={`req-msg req-msg-${msg.kind}`}>{msg.text}</div> : null}

      {!rolesData ? (
        <div className="loading">正在读取 Agent 角色配置…</div>
      ) : roles.length === 0 ? (
        <div className="empty-state">
          <div>还没有 Agent 角色。点击「＋ 新增角色」创建，或恢复内置的 文档解析 / 前端开发 / 后端开发 / 测试 四个默认角色。</div>
          <div className="agents-section-actions">
            <button className="btn btn-primary btn-sm" onClick={openNewRole}>
              ＋ 新增角色
            </button>
            <button className="btn btn-sm" onClick={() => void resetDefaults()}>
              恢复默认角色
            </button>
          </div>
        </div>
      ) : (
        <div className="agents-roster-layout">
          <aside className="agents-roster">
            <div className="agents-roster-head">
              <div>
                <b>Agent 角色</b> <span className="muted">（{roles.length}）</span>
              </div>
              <div className="agents-roster-actions">
                <button className="btn btn-sm" onClick={() => void loadAll()} title="刷新角色配置与用量">
                  刷新
                </button>
                {!rolesData.isDefault ? (
                  <button className="btn btn-sm" onClick={() => void resetDefaults()} title="恢复内置默认角色">
                    恢复默认
                  </button>
                ) : null}
                <button className="btn btn-primary btn-sm" onClick={openNewRole}>
                  ＋ 新增
                </button>
              </div>
            </div>
            <div className="roster-search">
              <input
                className="search-input"
                placeholder="搜索角色名称 / ID / 模型 / 类型…"
                aria-label="搜索 Agent 角色"
                value={roleQuery}
                onChange={(e) => setRoleQuery(e.target.value)}
              />
            </div>
            <div className="role-roster-list">
              {pagedRoles.map((r) => {
                const rUsed = r.usage?.usedTokens ?? 0;
                const rQuota = r.tokenQuota ?? 0;
                const rPct = rQuota > 0 ? Math.min(100, Math.round((rUsed / rQuota) * 100)) : 0;
                const rOver = rQuota > 0 && rUsed > rQuota;
                return (
                  <button
                    key={r.id}
                    className={`role-roster-item ${selectedRole?.id === r.id ? 'active' : ''} ${r.enabled ? '' : 'role-disabled'}`}
                    onClick={() => setSelectedRoleId(r.id)}
                  >
                    <div className="role-roster-top">
                      <b>{r.name}</b>
                      <span className={`role-kind role-kind-${r.kind}`}>{r.kindLabel ?? KIND_LABELS[r.kind] ?? r.kind}</span>
                      {!r.enabled ? <span className="badge">已禁用</span> : null}
                    </div>
                    <div className="role-roster-id muted">
                      <span className="folder-chip">{r.id}</span> · {r.model}
                    </div>
                    <div className="role-roster-usage">
                      <div className="progress-track progress-track-xs">
                        <div className={`progress-fill ${rOver ? 'fill-over' : ''}`} style={{ width: `${rQuota > 0 ? rPct : 0}%` }} />
                      </div>
                      <span className="muted">
                        {rQuota > 0 ? `${rPct}% · ${fmtNum(rUsed)} / ${fmtNum(rQuota)}` : `${fmtNum(rUsed)} · 不限额`}
                      </span>
                    </div>
                    <div className="role-roster-foot muted">
                      分配卡 {r.usage?.assignedCards ?? 0}（手动 {r.usage?.manualCards ?? 0}）· 活跃 Agent {r.usage?.activeAgents ?? 0}
                    </div>
                  </button>
                );
              })}
              {roles.length > 0 && filteredRoles.length === 0 ? <div className="muted skills-roster-empty">当前搜索条件下没有 Agent 角色。</div> : null}
            </div>
            {filteredRoles.length > 0 ? <Pagination state={rolePager} unit="个角色" className="list-pager roster-pager" /> : null}
            <div className="agents-roster-note muted">
              配置文件：<code>{rolesData.filePath}</code>
              {rolesData.isDefault ? '（当前为内置默认角色，保存后写入配置文件）' : ''}
            </div>
          </aside>

          <section className="agents-role-detail">
            {!selectedRole ? (
              <div className="card-detail-empty">从左侧角色列表选择一个 Agent 角色查看详情。</div>
            ) : (
              <>
                <div className="role-detail-head">
                  <div>
                    <div className="role-detail-title">
                      <h3>{selectedRole.name}</h3>
                      <span className="folder-chip">{selectedRole.id}</span>
                      <span className={`role-kind role-kind-${selectedRole.kind}`}>{selectedRole.kindLabel ?? KIND_LABELS[selectedRole.kind] ?? selectedRole.kind}</span>
                      {!selectedRole.enabled ? <span className="badge">已禁用</span> : null}
                    </div>
                    {selectedRole.description ? <div className="muted role-detail-desc">{selectedRole.description}</div> : null}
                  </div>
                  <div className="role-card-actions">
                    <button className="btn btn-sm" onClick={() => openEditRole(selectedRole)}>
                      编辑
                    </button>
                    <button className="btn btn-sm" onClick={() => void deleteRole(selectedRole)}>
                      删除
                    </button>
                  </div>
                </div>

                <div className="role-detail-grid">
                  <div className="role-detail-box">
                    <span className="muted">大模型</span>
                    <div>
                      <code>{selectedRole.model}</code>
                    </div>
                  </div>
                  <div className="role-detail-box">
                    <span className="muted">Token 用量 / 额度</span>
                    <div>
                      <b className={over ? 'token-over' : ''}>{fmtNum(used)}</b>
                      {quota > 0 ? ` / ${fmtNum(quota)}（${pct}%）` : ' / 不限额'}
                    </div>
                    <div className="progress-track progress-track-xs">
                      <div className={`progress-fill ${over ? 'fill-over' : ''}`} style={{ width: `${quota > 0 ? pct : 0}%` }} />
                    </div>
                  </div>
                  <div className="role-detail-box">
                    <span className="muted">分配任务卡</span>
                    <div>
                      <b>{selectedRole.usage?.assignedCards ?? roleCards.length}</b> 张{' '}
                      <span className="muted">（手动 {selectedRole.usage?.manualCards ?? roleCards.filter((c) => c.source === 'manual').length}）</span>
                    </div>
                  </div>
                  <div className="role-detail-box">
                    <span className="muted">运行 / 调用</span>
                    <div>
                      <b>{roleAgents.length}</b> 个运行中 Agent <span className="muted">· 相关活动 {roleEvents.length} 条</span>
                    </div>
                  </div>
                </div>

                <div className="role-detail-block">
                  <div className="muted role-detail-label">Skills</div>
                  <div className="role-skills">
                    {selectedRole.skills?.length ? (
                      selectedRole.skills.map((s) => (
                        <span key={s} className="skill-chip">
                          {s}
                        </span>
                      ))
                    ) : (
                      <span className="muted">未配置</span>
                    )}
                  </div>
                </div>

                {roleCards.length > 0 ? (
                  <div className="role-detail-block">
                    <div className="muted role-detail-label">该角色负责的任务卡（{roleCards.length}）</div>
                    <div className="role-assigned-cards">
                      {roleCards.map((c) => (
                        <span key={c.id} className="role-assigned-card" title={`${c.title}${c.source === 'manual' ? ' · 手动指定' : ' · 自动解析'}`}>
                          <b>{c.id}</b>
                          <span className="muted">{c.type}</span>
                          <span className="role-source-mini">{c.source === 'manual' ? '手动' : '自动'}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="role-detail-section">
                  <div className="role-detail-section-head">
                    <h4>Agent 运行（{roleAgents.length}）</h4>
                    <span className="muted">
                      该角色下的 Agent 上报与实时状态；上报命令 <code>gatelane agent report --card &lt;id&gt; --state working --role {selectedRole.id} --tokens &lt;n&gt;</code>
                    </span>
                  </div>
                  {roleAgents.length > 0 ? (
                    <div className="list-toolbar">
                      <input
                        className="search-input"
                        placeholder="搜索任务卡 / Agent / 状态 / step / 分支…"
                        aria-label="搜索 Agent 运行"
                        value={runQuery}
                        onChange={(e) => setRunQuery(e.target.value)}
                      />
                      <span className="muted list-toolbar-count">
                        共 {roleAgents.length} 个运行{runQuery.trim() ? `，匹配 ${filteredRoleAgents.length} 个` : ''}
                      </span>
                    </div>
                  ) : null}
                  <div className="table-scroll">
                    <table className="agents-table">
                      <thead>
                        <tr>
                          <th>卡</th>
                          <th>Agent</th>
                          <th>角色 / 模型</th>
                          <th>state</th>
                          <th>step</th>
                          <th>Token 用量</th>
                          <th>心跳</th>
                          <th>分支 / worktree</th>
                          <th>Flow</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pagedRoleAgents.map((a) => {
                          const card = cardById.get(a.card);
                          const r = a.roleId ? roleById.get(a.roleId) : selectedRole;
                          const rQuota = r?.tokenQuota ?? 0;
                          const aUsed = a.tokensUsed ?? 0;
                          const aOver = rQuota > 0 && aUsed > rQuota;
                          const rowCls =
                            a.category === 'stale'
                              ? 'row-stale'
                              : a.category === 'working'
                                ? 'row-working'
                                : a.category === 'blocked'
                                  ? 'row-blocked'
                                  : '';
                          return (
                            <tr key={`${a.card}-${a.agent}`} className={rowCls}>
                              <td>
                                <b>{a.card}</b>
                                {card ? <div className="cell-sub">{card.title}</div> : null}
                              </td>
                              <td>{a.agent}</td>
                              <td>
                                <div>
                                  {r ? <b>{r.name}</b> : a.roleId ? <b>{a.roleId}</b> : '—'} {a.roleId ? <span className="folder-chip">{a.roleId}</span> : null}
                                </div>
                                <div className="cell-sub">模型 {a.model ?? r?.model ?? '—'}</div>
                              </td>
                              <td>
                                <span className={`state-pill state-${a.category}`}>{a.category === 'working' ? `${a.state} ●` : a.category}</span>
                              </td>
                              <td>{a.step ?? '—'}</td>
                              <td>
                                <span className={aOver ? 'token-over' : ''}>{fmtNum(aUsed)}</span>
                                {rQuota > 0 ? <span className="muted"> / {fmtNum(rQuota)}</span> : <span className="muted"> / 不限额</span>}
                              </td>
                              <td>{a.category === 'stale' ? <span className="stale-text">失联 {ageText(a.heartbeatAgeMs)}</span> : ageText(a.heartbeatAgeMs)}</td>
                              <td>
                                <div>{a.branch ?? '—'}</div>
                                <div className="cell-sub">{a.worktree ?? ''}</div>
                              </td>
                              <td>{card?.flow ? <div className="cell-flow">{card.flow.id} · {card.flow.step} · {card.flow.attempt}/{card.flow.max} · {card.flow.status}</div> : '—'}</td>
                            </tr>
                          );
                        })}
                        {!roleAgents.length ? (
                          <tr>
                            <td colSpan={9} className="agents-empty">
                              该角色当前没有 Agent 运行或上报记录。
                            </td>
                          </tr>
                        ) : filteredRoleAgents.length === 0 ? (
                          <tr>
                            <td colSpan={9} className="agents-empty">
                              当前搜索条件下没有 Agent 运行记录。
                            </td>
                          </tr>
                        ) : null}
                      </tbody>
                    </table>
                  </div>
                  {filteredRoleAgents.length > 0 ? <Pagination state={runPager} unit="个运行" className="list-pager" /> : null}
                </div>

                <div className="role-detail-section">
                  <div className="role-detail-section-head">
                    <h4>调用情况与最近活动（{roleEvents.length}）</h4>
                    <span className="muted">该角色 Agent 上报、任务卡状态流转、人工验证及角色分配等相关事件（最新在前，最多 40 条）。</span>
                  </div>
                  {roleEvents.length > 0 ? (
                    <div className="list-toolbar">
                      <input
                        className="search-input"
                        placeholder="搜索事件名称 / 任务卡 / 详情…"
                        aria-label="搜索活动记录"
                        value={eventQuery}
                        onChange={(e) => setEventQuery(e.target.value)}
                      />
                      <span className="muted list-toolbar-count">
                        共 {roleEvents.length} 条{eventQuery.trim() ? `，匹配 ${filteredRoleEvents.length} 条` : ''}
                      </span>
                    </div>
                  ) : null}
                  <ul className="events-list role-events-list">
                    {pagedRoleEvents.map((e, i) => (
                      <li key={i}>
                        <span className="event-ts">{e.ts}</span>
                        <span className="event-name">{e.event}</span>
                        {e.card ? <span className="event-card">{e.card}</span> : null}
                        <EventDetail e={e} />
                      </li>
                    ))}
                    {!roleEvents.length ? <li className="agents-empty">该角色暂无调用或相关活动记录。</li> : null}
                    {roleEvents.length > 0 && filteredRoleEvents.length === 0 ? (
                      <li className="agents-empty">当前搜索条件下没有活动记录。</li>
                    ) : null}
                  </ul>
                  {filteredRoleEvents.length > 0 ? <Pagination state={eventPager} unit="条活动" className="list-pager" /> : null}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {editor ? (
        <div className="modal-mask" onClick={() => !editor.busy && setEditor(null)}>
          <div className="modal-card role-editor-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <b>{editor.mode === 'new' ? '新增 Agent 角色' : `编辑 Agent 角色 ${editor.originalId}`}</b>
                <span className="muted"> · 配置角色类型、Skills、大模型与 Token 额度</span>
              </div>
              <button className="btn-ghost" onClick={() => !editor.busy && setEditor(null)} aria-label="关闭">
                ✕
              </button>
            </div>
            {editor.error ? <div className="modal-error">✗ {editor.error}</div> : null}
            <div className="role-form-grid">
              <label>
                角色 ID
                <input
                  className="text-input"
                  value={editor.draft.id}
                  disabled={editor.mode === 'edit'}
                  placeholder="如 ui-dev（小写字母开头，可含数字与 -）"
                  onChange={(e) => patchDraft({ id: e.target.value })}
                />
              </label>
              <label>
                角色名称
                <input className="text-input" value={editor.draft.name} placeholder="如 UI 开发" onChange={(e) => patchDraft({ name: e.target.value })} />
              </label>
              <label>
                角色类型
                <select className="text-input" value={editor.draft.kind} onChange={(e) => patchDraft({ kind: e.target.value })}>
                  {KIND_OPTIONS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                大模型
                <input
                  className="text-input"
                  list="agent-model-options"
                  value={editor.draft.model}
                  placeholder="如 claude-sonnet-4.5"
                  onChange={(e) => patchDraft({ model: e.target.value })}
                />
                <datalist id="agent-model-options">
                  {MODEL_SUGGESTIONS.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </label>
              <label className="role-form-full">
                角色描述
                <input className="text-input" value={editor.draft.description} placeholder="该角色负责什么工作" onChange={(e) => patchDraft({ description: e.target.value })} />
              </label>
              <label className="role-form-full">
                Skills（逗号分隔）
                <input
                  className="text-input"
                  value={editor.draft.skillsText}
                  placeholder="如 react, typescript, css, accessibility"
                  onChange={(e) => patchDraft({ skillsText: e.target.value })}
                />
              </label>
              <label>
                Token 额度
                <input
                  className="text-input"
                  type="number"
                  min={0}
                  step={1000}
                  value={editor.draft.tokenQuota}
                  onChange={(e) => patchDraft({ tokenQuota: e.target.value })}
                />
                <span className="muted">累计上限；0 表示不限额；超限时 Agent 上报会被拒绝</span>
              </label>
              <label className="role-form-checkbox">
                <input type="checkbox" checked={editor.draft.enabled} onChange={(e) => patchDraft({ enabled: e.target.checked })} /> 启用该角色
              </label>
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={() => setEditor(null)} disabled={editor.busy}>
                取消
              </button>
              <button className="btn btn-primary" onClick={() => void saveEditor()} disabled={editor.busy}>
                {editor.busy ? '保存中…' : '保存角色'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
