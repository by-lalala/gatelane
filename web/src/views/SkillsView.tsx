import { useCallback, useEffect, useState } from 'react';
import type {
  SkillDetail,
  SkillDraftPayload,
  SkillSourcesResponse,
  SkillSummary,
} from '../api/types';
import {
  aiOptimizeSkill,
  createSkill,
  deleteSkill,
  distillSkill,
  fetchSkill,
  fetchSkillSources,
  fetchSkills,
  updateSkill,
} from '../api/client';
import { Pagination, usePagination } from '../components/Pagination';

interface Props {
  projectId: string;
  folder: string;
}

const ORIGIN_LABELS: Record<string, string> = {
  manual: '手动创建',
  ai: 'AI 生成',
  distilled: '需求/任务卡蒸馏',
};

const SKILL_ID_RE = /^[a-z][a-z0-9-]{0,47}$/;

function fmtTime(iso: string): string {
  if (!iso) return '—';
  return iso.replace('T', ' ').slice(0, 16);
}

function splitTags(text: string): string[] {
  return text
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function templateBody(): string {
  return ['## 何时使用', '- ', '', '## 步骤', '1. ', '', '## 检查清单', '- [ ] ', '', '## 注意事项', '- ', ''].join('\n');
}

interface EditorState {
  mode: 'new' | 'edit';
  /** Existing skill id when editing; omitted for new drafts. */
  skillId?: string;
  id: string;
  name: string;
  description: string;
  tagsText: string;
  body: string;
  source?: string;
  sources?: string[];
  busy: boolean;
  error: string | null;
  aiNote?: string | null;
}

function toggleId(setter: (updater: (prev: Set<string>) => Set<string>) => void, id: string): void {
  setter((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
}

export function SkillsView({ projectId, folder }: Props) {
  const [skills, setSkills] = useState<SkillSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SkillDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTick, setDetailTick] = useState(0);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [rosterQuery, setRosterQuery] = useState('');

  // AI optimize modal
  const [aiOpen, setAiOpen] = useState(false);
  const [aiInstruction, setAiInstruction] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Distill modal
  const [distillOpen, setDistillOpen] = useState(false);
  const [distillSources, setDistillSources] = useState<SkillSourcesResponse | null>(null);
  const [distillLoading, setDistillLoading] = useState(false);
  const [distillSelReqs, setDistillSelReqs] = useState<Set<string>>(new Set());
  const [distillSelCards, setDistillSelCards] = useState<Set<string>>(new Set());
  const [distillName, setDistillName] = useState('');
  const [distillInstruction, setDistillInstruction] = useState('');
  const [distillBusy, setDistillBusy] = useState(false);
  const [distillError, setDistillError] = useState<string | null>(null);
  const [distillReqQuery, setDistillReqQuery] = useState('');
  const [distillCardQuery, setDistillCardQuery] = useState('');

  const refreshList = useCallback(async (preferId?: string | null) => {
    try {
      const res = await fetchSkills();
      setSkills(res.skills);
      setLoadError(null);
      setSelectedId((prev) => {
        const want = preferId !== undefined ? preferId : prev;
        if (want && res.skills.some((s) => s.id === want)) return want;
        return res.skills[0]?.id ?? null;
      });
    } catch (e: any) {
      setLoadError(e?.message ?? String(e));
    }
  }, []);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let alive = true;
    setDetailLoading(true);
    fetchSkill(selectedId)
      .then((d) => {
        if (alive) setDetail(d);
      })
      .catch((e: any) => {
        if (alive) setMsg({ kind: 'err', text: `读取 Skill 详情失败：${e?.message ?? e}` });
      })
      .finally(() => {
        if (alive) setDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedId, detailTick]);

  const selectSkill = (id: string) => {
    if (id === selectedId && !editor) return;
    setEditor(null);
    setSelectedId(id);
    setMsg(null);
  };

  const startNew = () => {
    setEditor({
      mode: 'new',
      id: '',
      name: '',
      description: '',
      tagsText: '',
      body: templateBody(),
      source: 'manual',
      sources: [],
      busy: false,
      error: null,
      aiNote: null,
    });
    setMsg(null);
  };

  const startEdit = () => {
    if (!detail) return;
    setEditor({
      mode: 'edit',
      skillId: detail.id,
      id: detail.id,
      name: detail.name,
      description: detail.description,
      tagsText: detail.tags.join(', '),
      body: detail.body,
      source: detail.source,
      sources: detail.sources,
      busy: false,
      error: null,
      aiNote: null,
    });
    setMsg(null);
  };

  const cancelEdit = () => {
    if (editor?.busy) return;
    setEditor(null);
  };

  const saveEditor = async () => {
    if (!editor || editor.busy) return;
    const name = editor.name.trim();
    if (!name) {
      setEditor({ ...editor, error: '请填写 Skill 名称' });
      return;
    }
    const explicitId = editor.id.trim();
    if (editor.mode === 'new' && explicitId && !SKILL_ID_RE.test(explicitId)) {
      setEditor({ ...editor, error: 'Skill ID 需小写字母开头，仅含小写字母、数字与 -，最长 48 字符' });
      return;
    }
    setEditor({ ...editor, busy: true, error: null, aiNote: editor.aiNote });
    try {
      const payload = {
        name,
        description: editor.description.trim(),
        tags: splitTags(editor.tagsText),
        body: editor.body,
      };
      const res =
        editor.mode === 'new'
          ? await createSkill({
              ...(explicitId ? { id: explicitId } : {}),
              ...payload,
              source: editor.source ?? 'manual',
              sources: editor.sources ?? [],
            })
          : await updateSkill(editor.skillId!, payload);
      if (res.status === 200 && res.body?.ok && res.body.skill) {
        const saved = res.body.skill as SkillDetail;
        setEditor(null);
        setMsg({ kind: 'ok', text: editor.mode === 'new' ? `已创建 Skill「${saved.name}」（${saved.id}）` : `已保存 Skill「${saved.name}」` });
        await refreshList(saved.id);
        setSelectedId(saved.id);
        setDetail(saved);
      } else {
        setEditor({ ...editor, busy: false, error: res.body?.error ?? `保存失败（HTTP ${res.status}）` });
      }
    } catch (e: any) {
      setEditor({ ...editor, busy: false, error: `保存失败：${e?.message ?? e}` });
    }
  };

  const deleteCurrent = async () => {
    if (!detail) return;
    if (!window.confirm(`删除 Skill「${detail.name}」（${detail.id}）？会删除 .gatelane/skills/${detail.id}/SKILL.md，不可恢复。`)) return;
    try {
      const res = await deleteSkill(detail.id);
      if (res.status === 200 && res.body?.ok) {
        setMsg({ kind: 'ok', text: `已删除 Skill「${detail.name}」` });
        setEditor(null);
        setDetail(null);
        await refreshList(null);
      } else {
        setMsg({ kind: 'err', text: res.body?.error ?? `删除失败（HTTP ${res.status}）` });
      }
    } catch (e: any) {
      setMsg({ kind: 'err', text: `删除失败：${e?.message ?? e}` });
    }
  };

  // ---------------- AI optimize ----------------

  const openAiModal = () => {
    if (!editor && !detail) return;
    setAiInstruction('');
    setAiError(null);
    setAiOpen(true);
  };

  const runAiOptimize = async () => {
    if (!editor && !detail) return;
    setAiBusy(true);
    setAiError(null);
    try {
      const baseName = editor ? editor.name : detail!.name;
      const baseDesc = editor ? editor.description : detail!.description;
      const baseTags = editor ? splitTags(editor.tagsText) : detail!.tags;
      const baseBody = editor ? editor.body : detail!.body;
      const baseId = editor?.skillId ?? detail?.id;
      const res = await aiOptimizeSkill({
        ...(baseId ? { skillId: baseId } : {}),
        name: baseName,
        description: baseDesc,
        tags: baseTags,
        body: baseBody,
        instruction: aiInstruction.trim(),
      });
      if (res.status === 200 && res.body?.ok && res.body.draft) {
        const d = res.body.draft as SkillDraftPayload;
        const isNewDraft = editor?.mode === 'new' || (!editor && !detail);
        setEditor({
          mode: editor?.mode ?? 'edit',
          ...(baseId ? { skillId: baseId } : {}),
          id: isNewDraft ? editor?.id || d.id || '' : baseId || d.id || '',
          name: d.name || baseName,
          description: d.description ?? baseDesc,
          tagsText: (d.tags ?? []).join(', '),
          body: d.body || baseBody,
          source: isNewDraft ? 'ai' : editor?.source ?? detail?.source ?? 'manual',
          sources: editor?.sources ?? detail?.sources ?? [],
          busy: false,
          error: null,
          aiNote: `${res.body.note ?? 'AI 已生成草稿'}（尚未保存，请审阅、修改后点击「保存」）`,
        });
        setAiOpen(false);
        setMsg({ kind: 'info', text: 'AI 已生成 Skill 草稿，请审阅后保存' });
      } else {
        setAiError(res.body?.error ?? `AI 优化失败（HTTP ${res.status}）`);
      }
    } catch (e: any) {
      setAiError(`AI 优化失败：${e?.message ?? e}`);
    } finally {
      setAiBusy(false);
    }
  };

  // ---------------- distill from requirements / cards ----------------

  const openDistill = async () => {
    setDistillOpen(true);
    setDistillError(null);
    setDistillName('');
    setDistillInstruction('');
    setDistillSelReqs(new Set());
    setDistillSelCards(new Set());
    setDistillSources(null);
    setDistillLoading(true);
    try {
      const s = await fetchSkillSources(projectId);
      setDistillSources(s);
    } catch (e: any) {
      setDistillError(`读取蒸馏来源失败：${e?.message ?? e}`);
    } finally {
      setDistillLoading(false);
    }
  };

  const runDistill = async () => {
    if (distillBusy) return;
    const reqIds = [...distillSelReqs];
    const cardIds = [...distillSelCards];
    if (!reqIds.length && !cardIds.length) {
      setDistillError('请至少勾选一个需求或任务卡作为蒸馏来源');
      return;
    }
    setDistillBusy(true);
    setDistillError(null);
    try {
      const res = await distillSkill({
        projectId,
        requirementIds: reqIds,
        cardIds,
        instruction: distillInstruction.trim(),
        ...(distillName.trim() ? { name: distillName.trim() } : {}),
      });
      if (res.status === 200 && res.body?.ok && res.body.draft) {
        const d = res.body.draft as SkillDraftPayload;
        const srcIds: string[] = Array.isArray(res.body.sources)
          ? res.body.sources.map((s: any) => String(s.id))
          : [...reqIds, ...cardIds];
        setEditor({
          mode: 'new',
          id: d.id || '',
          name: d.name || '',
          description: d.description || '',
          tagsText: (d.tags ?? []).join(', '),
          body: d.body || '',
          source: 'distilled',
          sources: srcIds,
          busy: false,
          error: null,
          aiNote: `${res.body.note ?? '已生成蒸馏草稿'}（来源：${srcIds.join('、')}；尚未保存，请审阅后保存）`,
        });
        setDistillOpen(false);
        setMsg({ kind: 'info', text: `已从 ${srcIds.length} 个来源蒸馏出 Skill 草稿，请审阅后保存` });
      } else {
        setDistillError(res.body?.error ?? `蒸馏失败（HTTP ${res.status}）`);
      }
    } catch (e: any) {
      setDistillError(`蒸馏失败：${e?.message ?? e}`);
    } finally {
      setDistillBusy(false);
    }
  };

  // ---------------- render ----------------

  const list = skills ?? [];
  const skillQuery = rosterQuery;
  const filteredSkills = (() => {
    const q = skillQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((s) =>
      [s.id, s.name, s.description ?? '', ...(s.tags ?? []), ...(s.sources ?? []), s.source].join('\n').toLowerCase().includes(q),
    );
  })();
  const skillPager = usePagination(filteredSkills.length, skillQuery.trim(), 10);
  const pagedSkills = filteredSkills.slice(skillPager.start, skillPager.end);
  const distillReqs = distillSources?.requirements ?? [];
  const filteredDistillReqs = (() => {
    const q = distillReqQuery.trim().toLowerCase();
    if (!q) return distillReqs;
    return distillReqs.filter((r) =>
      [r.id, r.title, r.statusLabel, r.preview ?? '', ...(r.cards ?? [])].join('\n').toLowerCase().includes(q),
    );
  })();
  const distillReqPager = usePagination(filteredDistillReqs.length, distillReqQuery.trim(), 10);
  const pagedDistillReqs = filteredDistillReqs.slice(distillReqPager.start, distillReqPager.end);
  const distillCards = distillSources?.cards ?? [];
  const filteredDistillCards = (() => {
    const q = distillCardQuery.trim().toLowerCase();
    if (!q) return distillCards;
    return distillCards.filter((c) =>
      [c.id, c.title, c.type, c.size, c.status, c.requirement ?? ''].join('\n').toLowerCase().includes(q),
    );
  })();
  const distillCardPager = usePagination(filteredDistillCards.length, distillCardQuery.trim(), 10);
  const pagedDistillCards = filteredDistillCards.slice(distillCardPager.start, distillCardPager.end);

  return (
    <div className="skills-view">
      <div className="agents-summary">
        <span className="chip">Skill 总数 {list.length}</span>
        <span className="chip">项目来源 {folder}</span>
        <span className="chip">手动编辑 · AI 编辑补充优化 · 需求/任务卡蒸馏</span>
      </div>

      {loadError ? <div className="req-msg req-msg-err">读取 Skill 列表失败：{loadError}</div> : null}
      {msg ? <div className={`req-msg req-msg-${msg.kind}`}>{msg.text}</div> : null}

      {!skills ? (
        <div className="loading">正在读取 Skill 列表…</div>
      ) : list.length === 0 && !editor ? (
        <div className="empty-state">
          <div>
            还没有 Skill。可以手动新建，或从当前项目（{folder}）的<b>需求</b>与<b>任务卡</b>中蒸馏出可复用的 Skill。
          </div>
          <div className="agents-section-actions">
            <button className="btn btn-primary btn-sm" onClick={startNew}>
              ＋ 新建 Skill
            </button>
            <button className="btn btn-sm" onClick={() => void openDistill()}>
              ✨ 从需求/任务卡蒸馏
            </button>
          </div>
        </div>
      ) : (
        <div className="skills-layout">
          <aside className="skills-roster">
            <div className="agents-roster-head">
              <div>
                <b>Skills</b> <span className="muted">（{list.length}）</span>
              </div>
              <div className="agents-roster-actions">
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    void refreshList();
                    setDetailTick((n) => n + 1);
                  }}
                  title="刷新 Skill 列表与详情"
                >
                  刷新
                </button>
                <button className="btn btn-primary btn-sm" onClick={startNew}>
                  ＋ 新建 Skill
                </button>
              </div>
              <button className="btn btn-sm skill-distill-btn" onClick={() => void openDistill()} title="从当前项目的需求与任务卡蒸馏 Skill 草稿">
                ✨ 从需求/任务卡蒸馏
              </button>
            </div>
            <div className="roster-search">
              <input
                className="search-input"
                placeholder="搜索 Skill 名称 / ID / 标签 / 描述…"
                aria-label="搜索 Skill"
                value={skillQuery}
                onChange={(e) => setRosterQuery(e.target.value)}
              />
            </div>
            <div className="skill-roster-list">
              {pagedSkills.map((s) => (
                <button
                  key={s.id}
                  className={`skill-roster-item ${selectedId === s.id && !editor ? 'active' : ''}`}
                  onClick={() => selectSkill(s.id)}
                >
                  <div className="skill-roster-top">
                    <b>{s.name}</b>
                    <span className={`skill-origin skill-origin-${s.source}`}>{ORIGIN_LABELS[s.source] ?? s.source}</span>
                  </div>
                  <div className="skill-roster-id muted">
                    <span className="folder-chip">{s.id}</span>
                  </div>
                  {s.description ? <div className="skill-roster-desc muted">{s.description}</div> : null}
                  {s.tags.length ? (
                    <div className="skill-roster-tags">
                      {s.tags.slice(0, 5).map((t) => (
                        <span key={t} className="skill-tag">
                          {t}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <div className="skill-roster-foot muted">
                    {s.sources.length ? `来源 ${s.sources.length} 个 · ` : ''}更新 {fmtTime(s.updatedAt)}
                  </div>
                </button>
              ))}
              {!list.length ? <div className="muted skills-roster-empty">还没有已保存的 Skill，点击「＋ 新建 Skill」或「✨ 从需求/任务卡蒸馏」开始。</div> : null}
              {list.length > 0 && filteredSkills.length === 0 ? <div className="muted skills-roster-empty">当前搜索条件下没有 Skill。</div> : null}
            </div>
            {filteredSkills.length > 0 ? <Pagination state={skillPager} unit="个 Skill" className="list-pager roster-pager" /> : null}
            <div className="agents-roster-note muted">
              Skill 保存在工作台 <code>.gatelane/skills/&lt;id&gt;/SKILL.md</code>，可被 Agent 角色与任务卡复用。
            </div>
          </aside>

          <section className="skills-detail">
            {editor ? (
              <>
                <div className="skill-detail-head">
                  <div>
                    <div className="skill-detail-title">
                      <h3>{editor.mode === 'new' ? (editor.source === 'distilled' ? '新 Skill 草稿（蒸馏）' : '新建 Skill') : '编辑 Skill'}</h3>
                      {editor.mode === 'edit' && editor.skillId ? <span className="folder-chip">{editor.skillId}</span> : null}
                      {editor.source ? <span className={`skill-origin skill-origin-${editor.source}`}>{ORIGIN_LABELS[editor.source] ?? editor.source}</span> : null}
                    </div>
                    {editor.aiNote ? <div className="skill-ai-note">✨ {editor.aiNote}</div> : null}
                  </div>
                  <div className="skill-detail-actions">
                    <button className="btn btn-sm" onClick={cancelEdit} disabled={editor.busy}>
                      取消
                    </button>
                    <button className="btn btn-primary btn-sm" onClick={() => void saveEditor()} disabled={editor.busy}>
                      {editor.busy ? '保存中…' : '保存 Skill'}
                    </button>
                  </div>
                </div>
                {editor.error ? <div className="modal-error">✗ {editor.error}</div> : null}
                <div className="skill-form-grid">
                  <label>
                    Skill ID
                    <input
                      className="text-input"
                      value={editor.id}
                      disabled={editor.mode === 'edit'}
                      placeholder="留空按名称自动生成，如 order-export-flow"
                      onChange={(e) => setEditor({ ...editor, id: e.target.value, error: null })}
                    />
                  </label>
                  <label>
                    名称
                    <input
                      className="text-input"
                      value={editor.name}
                      placeholder="如 订单导出自测流程"
                      onChange={(e) => setEditor({ ...editor, name: e.target.value, error: null })}
                    />
                  </label>
                  <label className="skill-form-full">
                    描述
                    <input
                      className="text-input"
                      value={editor.description}
                      placeholder="一句话说明适用场景与价值"
                      onChange={(e) => setEditor({ ...editor, description: e.target.value, error: null })}
                    />
                  </label>
                  <label className="skill-form-full">
                    标签（逗号分隔）
                    <input
                      className="text-input"
                      value={editor.tagsText}
                      placeholder="如 frontend, testing, export"
                      onChange={(e) => setEditor({ ...editor, tagsText: e.target.value, error: null })}
                    />
                  </label>
                  {editor.sources?.length ? (
                    <div className="skill-form-full muted skill-editor-sources">
                      蒸馏来源：
                      {editor.sources.map((id) => (
                        <span key={id} className="folder-chip">
                          {id}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <label className="skill-form-full">
                    正文（Markdown / SKILL.md 正文）
                    <textarea
                      className="text-input skill-body-input"
                      rows={20}
                      value={editor.body}
                      spellCheck={false}
                      onChange={(e) => setEditor({ ...editor, body: e.target.value, error: null })}
                    />
                  </label>
                </div>
                <div className="skill-editor-actions">
                  <button className="btn btn-sm" onClick={openAiModal} disabled={editor.busy}>
                    ✨ AI 编辑补充优化
                  </button>
                  <span className="muted">AI 仅生成草稿填入编辑器，不会直接覆盖；请审阅后保存。</span>
                </div>
              </>
            ) : detailLoading && !detail ? (
              <div className="loading">正在读取 Skill 详情…</div>
            ) : !detail ? (
              <div className="card-detail-empty">从左侧 Skill 列表选择一个查看详情，或点击「＋ 新建 Skill」。</div>
            ) : (
              <>
                <div className="skill-detail-head">
                  <div>
                    <div className="skill-detail-title">
                      <h3>{detail.name}</h3>
                      <span className="folder-chip">{detail.id}</span>
                      <span className={`skill-origin skill-origin-${detail.source}`}>{ORIGIN_LABELS[detail.source] ?? detail.source}</span>
                    </div>
                    {detail.description ? <div className="muted skill-detail-desc">{detail.description}</div> : null}
                  </div>
                  <div className="skill-detail-actions">
                    <button className="btn btn-sm" onClick={startEdit}>
                      ✎ 手动编辑
                    </button>
                    <button className="btn btn-sm" onClick={openAiModal}>
                      ✨ AI 编辑补充优化
                    </button>
                    <button className="btn btn-danger btn-sm" onClick={() => void deleteCurrent()}>
                      删除
                    </button>
                  </div>
                </div>
                <div className="skill-detail-meta">
                  {detail.tags.length ? (
                    <div className="skill-detail-line">
                      <span className="muted">标签</span>
                      <span className="skill-roster-tags">
                        {detail.tags.map((t) => (
                          <span key={t} className="skill-tag">
                            {t}
                          </span>
                        ))}
                      </span>
                    </div>
                  ) : null}
                  {detail.sources.length ? (
                    <div className="skill-detail-line">
                      <span className="muted">蒸馏来源</span>
                      {detail.sources.map((s) => (
                        <span key={s} className="folder-chip">
                          {s}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <div className="skill-detail-line muted">
                    文件 <code>{detail.filePath}</code> · 创建 {fmtTime(detail.createdAt)} · 更新 {fmtTime(detail.updatedAt)} · 正文 {detail.bodyLength} 字符
                  </div>
                </div>
                <pre className="skill-body-preview">{detail.body}</pre>
              </>
            )}
          </section>
        </div>
      )}

      {aiOpen ? (
        <div className="modal-mask" onClick={() => !aiBusy && setAiOpen(false)}>
          <div className="modal-card skill-ai-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <b>✨ AI 编辑补充优化</b>
                <span className="muted"> · {editor?.name || detail?.name || '新 Skill'}</span>
              </div>
              <button className="btn-ghost" onClick={() => !aiBusy && setAiOpen(false)} aria-label="关闭">
                ✕
              </button>
            </div>
            <div className="modal-sub">
              AI 会根据当前 Skill 内容与你的补充要求生成新草稿（未配置 <code>workspace.ai.command</code> 时使用内置离线模板补充；配置后调用外部 AI 命令）。结果只填入编辑器，
              <b>不会直接保存</b>，请人工审阅后点击「保存 Skill」。
            </div>
            <label className="skill-field">
              <span className="skill-field-label">补充 / 优化要求</span>
              <textarea
                className="text-input skill-ai-instruction"
                rows={4}
                value={aiInstruction}
                placeholder="例如：补充失败处理与回滚步骤，增加验收检查清单，把步骤改得更可执行…"
                onChange={(e) => {
                  setAiInstruction(e.target.value);
                  setAiError(null);
                }}
              />
            </label>
            {aiError ? <div className="modal-error">✗ {aiError}</div> : null}
            <div className="modal-actions">
              <button className="btn" onClick={() => setAiOpen(false)} disabled={aiBusy}>
                取消
              </button>
              <button className="btn btn-primary" onClick={() => void runAiOptimize()} disabled={aiBusy}>
                {aiBusy ? 'AI 生成中…' : '生成草稿'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {distillOpen ? (
        <div className="modal-mask" onClick={() => !distillBusy && setDistillOpen(false)}>
          <div className="modal-card skill-distill-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <b>📥 从需求 / 任务卡蒸馏 Skill</b>
                <span className="muted"> · 当前项目 {folder}</span>
              </div>
              <button className="btn-ghost" onClick={() => !distillBusy && setDistillOpen(false)} aria-label="关闭">
                ✕
              </button>
            </div>
            <div className="modal-sub">
              勾选要作为来源的<b>需求文档</b>与<b>任务卡</b>（可多选），AI 会提炼可复用的流程、约束、验收标准与检查清单，生成可编辑的 Skill 草稿；
              <b>生成后不会自动保存</b>。
            </div>
            {distillLoading ? (
              <div className="loading">正在读取当前项目的需求与任务卡…</div>
            ) : distillError && !distillSources ? (
              <div className="modal-error">
                ✗ {distillError}{' '}
                <button className="btn btn-sm" onClick={() => void openDistill()}>
                  重试
                </button>
              </div>
            ) : distillSources ? (
              <div className="skill-distill-body">
                <div className="skill-distill-cols">
                  <div className="skill-distill-col">
                    <div className="skill-distill-col-head">
                      <b>需求（{distillSources.requirements.length}）</b>
                      <div className="skill-distill-col-actions">
                        <button className="btn btn-sm" onClick={() => setDistillSelReqs(new Set(distillSources.requirements.map((r) => r.id)))}>
                          全选
                        </button>
                        <button className="btn btn-sm" onClick={() => setDistillSelReqs(new Set())}>
                          清空
                        </button>
                      </div>
                    </div>
                    <div className="roster-search">
                      <input
                        className="search-input"
                        placeholder="搜索需求标题 / ID / 任务卡…"
                        aria-label="搜索蒸馏来源需求"
                        value={distillReqQuery}
                        onChange={(e) => setDistillReqQuery(e.target.value)}
                      />
                    </div>
                    <div className="skill-source-list">
                      {pagedDistillReqs.map((r) => (
                        <label key={r.id} className={`skill-source-item ${distillSelReqs.has(r.id) ? 'checked' : ''}`}>
                          <input type="checkbox" checked={distillSelReqs.has(r.id)} onChange={() => toggleId(setDistillSelReqs, r.id)} />
                          <div className="skill-source-info">
                            <div className="skill-source-title">
                              <span className="folder-chip">{r.id}</span>
                              <b>{r.title}</b>
                              <span className={`status-chip st-${r.status}`}>{r.statusLabel}</span>
                            </div>
                            {r.preview ? <div className="muted skill-source-preview">{r.preview}</div> : null}
                            <div className="muted skill-source-sub">
                              关联任务卡 {r.cards.length} 张{r.cards.length ? `：${r.cards.map((c) => c.id).join('、')}` : ''}
                            </div>
                          </div>
                        </label>
                      ))}
                      {!distillSources.requirements.length ? <div className="muted skill-source-empty">当前项目还没有需求。</div> : null}
                      {distillSources.requirements.length > 0 && filteredDistillReqs.length === 0 ? (
                        <div className="muted skill-source-empty">当前搜索条件下没有需求。</div>
                      ) : null}
                    </div>
                    {filteredDistillReqs.length > 0 ? <Pagination state={distillReqPager} unit="条需求" className="list-pager" /> : null}
                  </div>
                  <div className="skill-distill-col">
                    <div className="skill-distill-col-head">
                      <b>任务卡（{distillSources.cards.length}）</b>
                      <div className="skill-distill-col-actions">
                        <button className="btn btn-sm" onClick={() => setDistillSelCards(new Set(distillSources.cards.map((c) => c.id)))}>
                          全选
                        </button>
                        <button className="btn btn-sm" onClick={() => setDistillSelCards(new Set())}>
                          清空
                        </button>
                      </div>
                    </div>
                    <div className="roster-search">
                      <input
                        className="search-input"
                        placeholder="搜索任务卡 ID / 标题 / 类型 / 状态…"
                        aria-label="搜索蒸馏来源任务卡"
                        value={distillCardQuery}
                        onChange={(e) => setDistillCardQuery(e.target.value)}
                      />
                    </div>
                    <div className="skill-source-list">
                      {pagedDistillCards.map((c) => (
                        <label key={c.id} className={`skill-source-item ${distillSelCards.has(c.id) ? 'checked' : ''}`}>
                          <input type="checkbox" checked={distillSelCards.has(c.id)} onChange={() => toggleId(setDistillSelCards, c.id)} />
                          <div className="skill-source-info">
                            <div className="skill-source-title">
                              <span className="folder-chip">{c.id}</span>
                              <b>{c.title}</b>
                            </div>
                            <div className="skill-source-sub muted">
                              <span className="badge">{c.type}</span> <span className="badge">{c.size}</span>{' '}
                              <span className={`badge badge-risk-${c.risk}`}>{c.risk}</span>{' '}
                              <span className={`status-chip st-${c.status}`}>{c.status}</span>{' '}
                              {c.requirement ? <span>需求 {c.requirement}</span> : <span>未归属需求</span>}
                            </div>
                          </div>
                        </label>
                      ))}
                      {!distillSources.cards.length ? <div className="muted skill-source-empty">当前项目还没有任务卡。</div> : null}
                      {distillSources.cards.length > 0 && filteredDistillCards.length === 0 ? (
                        <div className="muted skill-source-empty">当前搜索条件下没有任务卡。</div>
                      ) : null}
                    </div>
                    {filteredDistillCards.length > 0 ? <Pagination state={distillCardPager} unit="张任务卡" className="list-pager" /> : null}
                  </div>
                </div>
                <div className="skill-field">
                  <span className="skill-field-label">目标 Skill 名称（可选，留空由 AI 命名）</span>
                  <input
                    className="text-input"
                    value={distillName}
                    placeholder="如 订单导出自测流程"
                    onChange={(e) => {
                      setDistillName(e.target.value);
                      setDistillError(null);
                    }}
                  />
                </div>
                <label className="skill-field">
                  <span className="skill-field-label">补充要求（可选）</span>
                  <textarea
                    className="text-input"
                    rows={3}
                    value={distillInstruction}
                    placeholder="例如：侧重验收标准与失败回退策略，步骤要能直接照做…"
                    onChange={(e) => {
                      setDistillInstruction(e.target.value);
                      setDistillError(null);
                    }}
                  />
                </label>
                {distillError ? <div className="modal-error">✗ {distillError}</div> : null}
              </div>
            ) : null}
            <div className="modal-actions">
              <button className="btn" onClick={() => setDistillOpen(false)} disabled={distillBusy}>
                取消
              </button>
              <button className="btn btn-primary" onClick={() => void runDistill()} disabled={distillBusy || distillLoading || !distillSources}>
                {distillBusy ? '蒸馏中…' : '开始蒸馏'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
