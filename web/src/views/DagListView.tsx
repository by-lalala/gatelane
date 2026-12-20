import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BoardCard, BoardSnapshot, DagCardOption, DagDetail, DagListView as DagListData } from '../api/types';
import {
  createProjectDag,
  deleteProjectDag,
  fetchDagLayout,
  fetchProjectDag,
  fetchProjectDags,
  saveDagLayout,
  updateProjectDag,
  validateProjectDag,
} from '../api/client';
import { DagEditor } from './DagEditor';
import { Pagination, usePagination } from '../components/Pagination';

interface Props {
  projectId: string;
  folder: string;
  snapshot: BoardSnapshot | null;
  refreshSnapshot: () => Promise<void>;
  onSelectCard: (c: BoardCard) => void;
  onOpenProjectDag: () => void;
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

/** Build a subset snapshot (only DAG member cards, edges from the DAG entity) for DagEditor. */
function buildEntitySnapshot(base: BoardSnapshot, detail: DagDetail): BoardSnapshot {
  const set = new Set(detail.dag.cards);
  const deps = detail.dag.deps ?? {};
  const waves = detail.validation?.waves ?? [];
  const waveOf = new Map<string, number>();
  for (const w of waves) for (const id of w.cards) waveOf.set(id, w.level);
  const cards: BoardCard[] = base.cards
    .filter((c) => set.has(c.id))
    .map((c) => ({
      ...c,
      dependsOn: [...(deps[c.id] ?? [])],
      wave: waveOf.get(c.id) ?? null,
    }));
  return {
    ...base,
    cards,
    dag: {
      waves,
      criticalPath: detail.validation?.criticalPath ?? [],
      conflicts: detail.validation?.conflicts ?? [],
      issues: detail.validation?.issues ?? [],
    },
  };
}

interface PickerProps {
  title: string;
  subtitle: string;
  cards: DagCardOption[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  onSetSelected: (next: Set<string>) => void;
  search: string;
  onSearch: (v: string) => void;
  busy: boolean;
  error: string | null;
  confirmLabel: string;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: React.ReactNode;
}

function CardPickerModal(props: PickerProps) {
  const { title, subtitle, cards, selected, onToggle, onSetSelected, search, onSearch, busy, error, confirmLabel, confirmDisabled, onConfirm, onClose, children } = props;
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cards;
    return cards.filter((c) => c.id.toLowerCase().includes(q) || c.title.toLowerCase().includes(q) || (c.requirement ?? '').toLowerCase().includes(q));
  }, [cards, search]);
  const pager = usePagination(filtered.length, search.trim(), 10);
  const pageRows = filtered.slice(pager.start, pager.end);
  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal-card modal-card-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <b>{title}</b>
            <span className="muted"> · {subtitle}</span>
          </div>
          <button className="btn-ghost" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>
        {children}
        {error ? <div className="modal-error">✗ {error}</div> : null}
        <div className="picker-toolbar">
          <input className="search-input" placeholder="搜索卡片 ID / 标题 / 需求…" value={search} onChange={(e) => onSearch(e.target.value)} />
          <span className="muted">
            已选 <b>{selected.size}</b> / {cards.length}
          </span>
          <button
            className="btn btn-sm"
            onClick={() => {
              const next = new Set(selected);
              for (const c of filtered) next.add(c.id);
              onSetSelected(next);
            }}
          >
            全选当前
          </button>
          <button className="btn btn-sm" onClick={() => onSetSelected(new Set())}>
            清空
          </button>
        </div>
        <div className="picker-list">
          {filtered.length === 0 ? (
            <div className="muted picker-empty">没有匹配的任务卡</div>
          ) : (
            pageRows.map((c) => {
              const checked = selected.has(c.id);
              return (
                <label key={c.id} className={`picker-row ${checked ? 'picker-row-active' : ''}`}>
                  <input type="checkbox" checked={checked} onChange={() => onToggle(c.id)} />
                  <span className="card-id">{c.id}</span>
                  <span className="picker-title">{c.title}</span>
                  <span className="badge">{c.type}</span>
                  <span className={`status-chip st-${c.status}`}>{c.status}</span>
                  {c.requirement ? <span className="badge">{c.requirement}</span> : null}
                </label>
              );
            })
          )}
        </div>
        {filtered.length > 0 ? <Pagination state={pager} unit="张卡片" className="list-pager" /> : null}
        <div className="modal-actions">
          <button className="btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button className="btn btn-primary" onClick={onConfirm} disabled={busy || !!confirmDisabled}>
            {busy ? '处理中…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function DagListView({ projectId, folder, snapshot, refreshSnapshot, onSelectCard, onOpenProjectDag }: Props) {
  const [list, setList] = useState<DagListData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DagDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [editorMsg, setEditorMsg] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [createQuery, setCreateQuery] = useState('');
  const [manageQuery, setManageQuery] = useState('');

  // create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [cName, setCName] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [cSelected, setCSelected] = useState<Set<string>>(new Set());
  const [cSearch, setCSearch] = useState('');
  const [cBusy, setCBusy] = useState(false);
  const [cError, setCError] = useState<string | null>(null);

  // manage cards modal
  const [manageOpen, setManageOpen] = useState(false);
  const [mSelected, setMSelected] = useState<Set<string>>(new Set());
  const [mSearch, setMSearch] = useState('');
  const [mBusy, setMBusy] = useState(false);
  const [mError, setMError] = useState<string | null>(null);

  const refreshList = useCallback(async (): Promise<DagListData | null> => {
    try {
      const data = await fetchProjectDags(projectId);
      setList(data);
      setError(null);
      return data;
    } catch (e: any) {
      setError(`读取 DAG 列表失败：${e?.message ?? e}`);
      return null;
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    setSelectedId(null);
    setDetail(null);
    setLoading(true);
    void refreshList();
  }, [refreshList]);

  const openDag = async (dagId: string) => {
    setSelectedId(dagId);
    setDetail(null);
    setDetailLoading(true);
    setEditorMsg(null);
    try {
      await refreshSnapshot().catch(() => {});
      const d = await fetchProjectDag(projectId, dagId);
      setDetail(d);
    } catch (e: any) {
      setError(`读取 DAG 失败：${e?.message ?? e}`);
      setSelectedId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const backToList = () => {
    setSelectedId(null);
    setDetail(null);
    setManageOpen(false);
    setEditorMsg(null);
    void refreshList();
  };

  const reloadDetail = async (dagId: string) => {
    const d = await fetchProjectDag(projectId, dagId);
    setDetail(d);
  };

  const openCreate = () => {
    setCName('');
    setCDesc('');
    setCSelected(new Set());
    setCSearch(createQuery);
    setCError(null);
    setCreateOpen(true);
    void refreshList();
  };

  const submitCreate = async () => {
    if (cBusy) return;
    const name = cName.trim();
    if (!name) {
      setCError('请填写 DAG 名称');
      return;
    }
    if (cSelected.size === 0) {
      setCError('请至少勾选一张要编入 DAG 的任务卡');
      return;
    }
    setCBusy(true);
    setCError(null);
    try {
      const res = await createProjectDag(projectId, { name, description: cDesc.trim(), cards: [...cSelected] });
      if (res.status === 200 && res.body?.ok && res.body.detail) {
        const d = res.body.detail as DagDetail;
        setCreateOpen(false);
        await refreshList();
        setSelectedId(d.dag.id);
        setDetail(d);
        setEditorMsg(`已创建 DAG「${d.dag.name}」：可拖拽/连线调整依赖后点「保存」`);
      } else {
        setCError(res.body?.error ?? `创建失败（HTTP ${res.status}）`);
      }
    } catch (e: any) {
      setCError(`创建失败：${e?.message ?? e}`);
    } finally {
      setCBusy(false);
    }
  };

  const openManage = () => {
    if (!detail) return;
    setMSelected(new Set(detail.dag.cards));
    setMSearch(manageQuery);
    setMError(null);
    setManageOpen(true);
    void refreshList();
  };

  const submitManage = async () => {
    if (!detail || mBusy) return;
    if (mSelected.size === 0) {
      setMError('请至少保留一张任务卡；如需清空可直接删除该 DAG');
      return;
    }
    setMBusy(true);
    setMError(null);
    try {
      const res = await updateProjectDag(projectId, detail.dag.id, { cards: [...mSelected] });
      if (res.status === 200 && res.body?.ok && res.body.detail) {
        setDetail(res.body.detail as DagDetail);
        setManageOpen(false);
        setEditorMsg('已更新 DAG 成员卡片');
        void refreshList();
      } else {
        setMError(res.body?.error ?? `保存失败（HTTP ${res.status}）`);
      }
    } catch (e: any) {
      setMError(`保存失败：${e?.message ?? e}`);
    } finally {
      setMBusy(false);
    }
  };

  const removeDag = async (dagId: string, name: string) => {
    if (!window.confirm(`删除 DAG「${name}」？只删除这份 DAG 编排，不会删除任何任务卡。`)) return;
    try {
      const res = await deleteProjectDag(projectId, dagId);
      if (res.status === 200) {
        if (selectedId === dagId) {
          setSelectedId(null);
          setDetail(null);
        }
        await refreshList();
      } else {
        setError(res.body?.error ?? `删除失败（HTTP ${res.status}）`);
      }
    } catch (e: any) {
      setError(`删除失败：${e?.message ?? e}`);
    }
  };

  const toggle = (set: Set<string>, id: string): Set<string> => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  const subSnapshot = useMemo(() => (snapshot && detail ? buildEntitySnapshot(snapshot, detail) : null), [snapshot, detail]);
  const allDags = list?.dags ?? [];
  const filteredDags = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allDags;
    return allDags.filter((d) => [d.id, d.name, d.description, ...(d.cards ?? [])].join('\n').toLowerCase().includes(q));
  }, [allDags, query]);
  const pager = usePagination(filteredDags.length, `${projectId}|${query.trim()}`, 10);
  const pageDags = filteredDags.slice(pager.start, pager.end);

  if (selectedId) {
    const dagId = selectedId;
    return (
      <div className="dag-list-view dag-entity-editor">
        <div className="dag-entity-bar">
          <button className="btn btn-sm" onClick={backToList}>
            ← 返回 DAG 列表
          </button>
          <span className="folder-chip">📁 {folder}</span>
          {detail ? (
            <>
              <b>{detail.dag.name}</b>
              <span className="muted">
                {detail.dag.id} · 卡片 {detail.dag.cards.length} 张 · 波次 {detail.summary.waveCount}
              </span>
              <span className={`status-chip ${detail.summary.valid ? 'st-done' : 'st-blocked'}`}>
                {detail.summary.valid ? '✓ 校验通过' : `${detail.summary.errors} 个问题`}
              </span>
              {detail.summary.warnings > 0 ? <span className="status-chip st-warn">警告 {detail.summary.warnings}</span> : null}
              <span className="dag-entity-bar-actions">
                <button className="btn btn-sm" onClick={openManage}>
                  管理卡片（{detail.dag.cards.length}）
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    void reloadDetail(dagId);
                    void refreshList();
                  }}
                >
                  刷新
                </button>
                <button className="btn btn-sm" onClick={() => void removeDag(dagId, detail.dag.name)}>
                  删除 DAG
                </button>
              </span>
            </>
          ) : (
            <span className="muted">正在读取 DAG…</span>
          )}
        </div>
        {detail?.dag.description ? <div className="dag-entity-desc muted">{detail.dag.description}</div> : null}
        {editorMsg ? <div className="dag-entity-msg">{editorMsg}</div> : null}
        {detailLoading ? (
          <div className="loading">正在读取 DAG 编排…</div>
        ) : detail && subSnapshot ? (
          <DagEditor
            snapshot={subSnapshot}
            refresh={async () => {
              await refreshSnapshot().catch(() => {});
              await reloadDetail(dagId).catch(() => {});
              await refreshList();
            }}
            onSelectCard={onSelectCard}
            fetchLayoutFn={() => fetchDagLayout(projectId, dagId)}
            saveLayoutFn={(positions) => saveDagLayout(projectId, dagId, positions)}
            validateFn={(deps) => validateProjectDag(projectId, dagId, deps)}
            saveFn={async (deps) => {
              const res = await updateProjectDag(projectId, dagId, { deps });
              if (res.status === 200 && res.body?.ok && res.body.detail) {
                const d = res.body.detail as DagDetail;
                setDetail(d);
                setEditorMsg(`已保存：「${d.dag.name}」的依赖编排已更新（卡片 frontmatter 不会被改写）`);
                void refreshList();
                return { status: 200, body: { ok: true, added: [], removed: [] } };
              }
              return { status: res.status, body: res.body };
            }}
            savedNote="已保存 DAG 编排"
            legendText="实线 = 已保存依赖 · 虚线 = 草稿新增 · 红色 = 冲突/成环 · 拖动节点只改布局 · 保存只更新本 DAG 的依赖边，不改任务卡 frontmatter · 点击节点查看卡片"
          />
        ) : (
          <div className="empty-state">
            <div>无法读取该 DAG 或项目任务卡尚未加载完成。</div>
            <button className="btn" onClick={backToList}>
              返回 DAG 列表
            </button>
          </div>
        )}
        {manageOpen && detail && list ? (
          <CardPickerModal
            title={`管理「${detail.dag.name}」的卡片`}
            subtitle="勾选/取消卡片以调整 DAG 成员"
            cards={list.cards}
            selected={mSelected}
            onToggle={(id) => setMSelected((prev) => toggle(prev, id))}
            onSetSelected={setMSelected}
            search={mSearch}
            onSearch={(v) => {
              setMSearch(v);
              setManageQuery(v);
            }}
            busy={mBusy}
            error={mError}
            confirmLabel="保存卡片成员"
            confirmDisabled={mSelected.size === 0}
            onConfirm={() => void submitManage()}
            onClose={() => setManageOpen(false)}
          >
            <div className="modal-sub">
              新增成员会按任务卡现有的 depends_on 初始化它与其他成员的依赖；保留成员的自定义依赖不变；被移除的卡片会自动从本 DAG 的依赖边中清除。
            </div>
          </CardPickerModal>
        ) : null}
      </div>
    );
  }

  return (
    <div className="dag-list-view">
      <div className="ws-title-row">
        <div>
          <h2>DAG 列表</h2>
          <div className="muted">
            📁 {folder} · 新建 DAG 并从中编排任务卡（选择成员 → 拖拽/连线调整依赖 → 保存）· 共 {list?.total ?? 0} 个 DAG · 项目任务卡 {list?.cardsTotal ?? 0} 张
          </div>
        </div>
        <div className="ws-title-actions">
          <button className="btn" onClick={() => void refreshList()}>
            刷新
          </button>
          <button className="btn" onClick={onOpenProjectDag}>
            全项目 DAG 编辑器
          </button>
          <button className="btn btn-primary" onClick={openCreate}>
            ＋ 新建 DAG
          </button>
        </div>
      </div>

      {error ? <div className="req-msg req-msg-err">✗ {error}</div> : null}
      {list && list.dags.length > 0 ? (
        <div className="list-toolbar">
          <input
            className="search-input"
            placeholder="搜索 DAG 名称 / ID / 描述 / 任务卡…"
            aria-label="搜索 DAG"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <span className="muted list-toolbar-count">
            共 {list.dags.length} 个 DAG{query.trim() ? `，匹配 ${filteredDags.length} 个` : ''}
          </span>
        </div>
      ) : null}
      {list?.invalidFiles?.length ? (
        <ul className="req-issue-list">
          {list.invalidFiles.map((f, i) => (
            <li key={i} className="issue-error">
              {f.file}：{f.error}
            </li>
          ))}
        </ul>
      ) : null}

      {loading && !list ? (
        <div className="loading">正在读取 DAG 列表…</div>
      ) : !list || list.dags.length === 0 ? (
        <div className="empty-state">
          <div>还没有 DAG。点击「新建 DAG」：勾选要编排的任务卡 → 进入 DAG 编辑器调整依赖与布局 → 保存。</div>
          <div className="muted">全项目默认 DAG 始终可用（「全项目 DAG 编辑器」）；这里的 DAG 是按需求/主题拆分的命名编排。</div>
          <button className="btn btn-primary" onClick={openCreate}>
            ＋ 新建 DAG
          </button>
        </div>
      ) : filteredDags.length === 0 ? (
        <div className="empty-state">当前搜索条件下没有 DAG。</div>
      ) : (
        <>
        <div className="dag-entity-list">
          {pageDags.map((d) => (
            <div key={d.id} className="dag-entity-card" onClick={() => void openDag(d.id)}>
              <div className="dag-entity-main">
                <div className="dag-entity-title-line">
                  <span className="req-id">{d.id}</span>
                  <span className="req-title">{d.name}</span>
                  <span className={`status-chip ${d.valid ? 'st-done' : 'st-blocked'}`}>{d.valid ? '✓ 校验通过' : `${d.errors} 个问题`}</span>
                  {d.warnings > 0 ? <span className="status-chip st-warn">警告 {d.warnings}</span> : null}
                </div>
                <div className="req-preview">{d.description || '（暂无描述）'}</div>
                <div className="req-meta-line">
                  <span className="folder-chip">📁 {list.projectFolder}</span>
                  <span className="muted">卡片 {d.cardsCount} 张</span>
                  <span className="muted">依赖 {d.depsCount} 条</span>
                  <span className="muted">波次 {d.waveCount}</span>
                  <span className="muted">更新于 {fmtTime(d.updatedAt)}</span>
                </div>
                <div className="dag-entity-card-ids">
                  {d.cards.slice(0, 12).map((id) => (
                    <span key={id} className="badge">
                      {id}
                    </span>
                  ))}
                  {d.cards.length > 12 ? <span className="muted">… 共 {d.cards.length} 张</span> : null}
                </div>
              </div>
              <div className="dag-entity-actions">
                <button
                  className="btn btn-primary btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    void openDag(d.id);
                  }}
                >
                  编排卡片 →
                </button>
                <button
                  className="btn btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    void removeDag(d.id, d.name);
                  }}
                >
                  删除
                </button>
              </div>
            </div>
          ))}
        </div>
        <Pagination state={pager} unit="个 DAG" className="list-pager" />
        </>
      )}

      {createOpen ? (
        <CardPickerModal
          title="新建 DAG"
          subtitle={`目标项目 ${folder}`}
          cards={list?.cards ?? []}
          selected={cSelected}
          onToggle={(id) => setCSelected((prev) => toggle(prev, id))}
          onSetSelected={setCSelected}
          search={cSearch}
          onSearch={(v) => {
            setCSearch(v);
            setCreateQuery(v);
          }}
          busy={cBusy}
          error={cError}
          confirmLabel="创建并开始编排"
          confirmDisabled={!cName.trim() || cSelected.size === 0}
          onConfirm={() => void submitCreate()}
          onClose={() => setCreateOpen(false)}
        >
          <div className="picker-form">
            <input className="text-input" placeholder="DAG 名称（必填），例如：订单导出主线" value={cName} onChange={(e) => setCName(e.target.value)} maxLength={80} />
            <input className="text-input" placeholder="描述（可选）：这个 DAG 编排哪批任务卡" value={cDesc} onChange={(e) => setCDesc(e.target.value)} />
          </div>
          <div className="modal-sub">勾选要编入本 DAG 的任务卡；创建后会进入 DAG 编辑器，可拖拽/连线调整依赖并保存（初始依赖由所选卡片现有 depends_on 推导）。</div>
        </CardPickerModal>
      ) : null}
    </div>
  );
}
