import { useEffect, useMemo, useState } from 'react';
import {
  CARD_STATUS_LABELS,
  type BoardCard,
  type BoardSnapshot,
  type BugSummary,
  type RequirementSummary,
  type RequirementsList,
} from '../api/types';
import { fetchBugs, fetchCardDetail, projectApiBase } from '../api/client';
import { CardDrawer } from '../components/CardDrawer';
import { CardEditor } from '../components/CardEditor';
import { Pagination, usePagination } from '../components/Pagination';
import { statusClass } from './RequirementsView';
import { bugStatusClass } from './BugListView';

interface Props {
  projectId: string;
  folder: string;
  snapshot: BoardSnapshot | null;
  requirements: RequirementsList | null;
  onOpenRequirement: (id: string) => void;
  onOpenBug?: (id: string) => void;
  onRefresh: () => void | Promise<void>;
}

interface CardGroup {
  key: string;
  req: RequirementSummary | null;
  /** Requirement id referenced by cards but missing from the requirement list. */
  fallbackReqId?: string;
  /** Bug-fix cards are grouped by their `bug` frontmatter link. */
  bug?: BugSummary | null;
  bugId?: string;
  cards: BoardCard[];
}

const STATUS_FILTER_ORDER = ['backlog', 'ready', 'planned', 'in_progress', 'verified', 'reviewed', 'merged', 'done', 'blocked', 'rejected'];

function sortCards(list: BoardCard[]): BoardCard[] {
  return [...list].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

export function TaskCardListView({ projectId, folder, snapshot, requirements, onOpenRequirement, onOpenBug, onRefresh }: Props) {
  const apiBase = projectApiBase(projectId);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'requirement' | 'bug'>('all');
  const [bugSummaries, setBugSummaries] = useState<BugSummary[]>([]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [editState, setEditState] = useState<{ id: string; raw: string; fileName: string } | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [detailRefreshKey, setDetailRefreshKey] = useState(0);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const cards = snapshot?.cards ?? [];

  const loadBugSummaries = () => {
    void fetchBugs({ project: projectId })
      .then((res) => setBugSummaries(res.bugs ?? []))
      .catch(() => {});
  };
  useEffect(() => {
    loadBugSummaries();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, cards.length]);

  const projectReqs = useMemo(
    () =>
      (requirements?.requirements ?? [])
        .filter((r) => r.project === projectId)
        .sort((a, b) => a.id.localeCompare(b.id)),
    [requirements, projectId],
  );

  // Group all project cards by requirement folder or bug (cards carry `requirement` / `bug` frontmatter).
  const groups = useMemo<CardGroup[]>(() => {
    const reqById = new Map(projectReqs.map((r) => [r.id, r]));
    const bugById = new Map(bugSummaries.map((b) => [b.id, b]));
    const byReq = new Map<string, BoardCard[]>();
    const byBug = new Map<string, BoardCard[]>();
    const orphanReqCards: BoardCard[] = [];
    const ungrouped: BoardCard[] = [];
    for (const c of cards) {
      const rid = c.requirement ?? '';
      const bid = c.bug ?? '';
      if (rid && reqById.has(rid)) {
        const arr = byReq.get(rid) ?? [];
        arr.push(c);
        byReq.set(rid, arr);
      } else if (rid) {
        orphanReqCards.push(c);
      } else if (bid) {
        const arr = byBug.get(bid) ?? [];
        arr.push(c);
        byBug.set(bid, arr);
      } else {
        ungrouped.push(c);
      }
    }
    const out: CardGroup[] = [];
    for (const r of projectReqs) out.push({ key: r.id, req: r, cards: sortCards(byReq.get(r.id) ?? []) });
    if (orphanReqCards.length) {
      const orphanIds = [...new Set(orphanReqCards.map((c) => c.requirement ?? ''))].sort();
      for (const rid of orphanIds) {
        out.push({
          key: rid,
          req: null,
          fallbackReqId: rid,
          cards: sortCards(orphanReqCards.filter((c) => (c.requirement ?? '') === rid)),
        });
      }
    }
    const bugIds = [...byBug.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const bid of bugIds) {
      out.push({ key: `bug:${bid}`, req: null, bugId: bid, bug: bugById.get(bid) ?? null, cards: sortCards(byBug.get(bid) ?? []) });
    }
    if (ungrouped.length) out.push({ key: '__none__', req: null, cards: sortCards(ungrouped) });
    return out;
  }, [cards, projectReqs, bugSummaries]);

  const filtering = !!query.trim() || statusFilter !== 'all' || scopeFilter !== 'all';
  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups
      .map((g) => {
        const isBugGroup = !!g.bugId;
        if (scopeFilter === 'bug' && !isBugGroup) return { ...g, visible: [] };
        if (scopeFilter === 'requirement' && isBugGroup) return { ...g, visible: [] };
        const reqText = `${g.req?.id ?? g.fallbackReqId ?? ''} ${g.req?.title ?? ''} ${g.bugId ?? ''} ${g.bug?.title ?? ''}`.toLowerCase();
        const reqMatch = !!q && reqText.includes(q);
        const visible = g.cards.filter((c) => {
          if (statusFilter !== 'all' && c.status !== statusFilter) return false;
          if (!q) return true;
          if (reqMatch) return true;
          return `${c.id} ${c.title} ${c.type} ${c.status} ${c.bug ?? ''}`.toLowerCase().includes(q);
        });
        return { ...g, visible };
      })
      .filter((g) => {
        if (scopeFilter === 'bug' && !g.bugId) return false;
        if (scopeFilter === 'requirement' && g.bugId) return false;
        return !filtering || g.visible.length > 0;
      });
  }, [groups, query, statusFilter, scopeFilter, filtering]);

  const visibleTotal = filteredGroups.reduce((n, g) => n + g.visible.length, 0);
  const pager = usePagination(visibleTotal, `${projectId}|${query.trim()}|${statusFilter}|${scopeFilter}`, 10);
  const pagedGroups = (() => {
    let cursor = 0;
    const out: (typeof filteredGroups[number] & { totalVisible: number })[] = [];
    for (const g of filteredGroups) {
      const start = cursor;
      const end = cursor + g.visible.length;
      cursor = end;
      const from = Math.max(start, pager.start);
      const to = Math.min(end, pager.end);
      if (to > from) out.push({ ...g, visible: g.visible.slice(from - start, to - start), totalVisible: g.visible.length });
    }
    return out;
  })();

  // Keep a valid selection: default to the first card; clear when a card disappears.
  useEffect(() => {
    if (!cards.length) {
      if (selectedId) setSelectedId(null);
      return;
    }
    if (!selectedId || !cards.some((c) => c.id === selectedId)) {
      setSelectedId(sortCards(cards)[0]?.id ?? null);
    }
  }, [cards, selectedId]);

  const selectedCard = selectedId ? cards.find((c) => c.id === selectedId) ?? null : null;

  const startEdit = async () => {
    if (!selectedCard) return;
    setEditBusy(true);
    setMessage(null);
    try {
      const d = await fetchCardDetail(apiBase, selectedCard.id);
      setEditState({ id: d.id, raw: d.raw, fileName: d.fileName });
    } catch (e: any) {
      setMessage({ kind: 'err', text: `读取任务卡内容失败：${e?.message ?? e}` });
    } finally {
      setEditBusy(false);
    }
  };

  return (
    <div className="card-workspace">
      <aside className="card-list-panel">
        <div className="card-list-head">
          <div className="card-list-head-row">
            <div>
              <b>任务卡列表</b>
              <span className="muted"> ｜ 📁 {folder}</span>
            </div>
            <button
              className="btn btn-sm"
              onClick={() => {
                void onRefresh();
                loadBugSummaries();
              }}
            >
              刷新
            </button>
          </div>
          <div className="muted card-list-summary">
            需求文件夹 {projectReqs.length} 个 · 缺陷分组 {groups.filter((g) => g.bugId).length} 个 · 任务卡 {cards.length} 张。按需求文件夹 / 缺陷分组；点击任务卡在右侧查看详情。
          </div>
          <input
            className="search-input"
            placeholder="搜索任务卡 ID / 标题 / 类型 / 需求 / 缺陷…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="card-list-filter-row">
            <select className="text-input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="按状态筛选任务卡">
              <option value="all">全部状态（{cards.length}）</option>
              {STATUS_FILTER_ORDER.map((st) => (
                <option key={st} value={st}>
                  {CARD_STATUS_LABELS[st] ?? st}（{cards.filter((c) => c.status === st).length}）
                </option>
              ))}
            </select>
            <select className="text-input" value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value as 'all' | 'requirement' | 'bug')} aria-label="按来源筛选任务卡">
              <option value="all">全部来源</option>
              <option value="requirement">需求卡（{cards.filter((c) => !c.bug && (c.requirement ?? '')).length}）</option>
              <option value="bug">缺陷卡（{cards.filter((c) => !!c.bug).length}）</option>
            </select>
          </div>
        </div>
        <div className="card-list-scroll">
          {!snapshot ? (
            <div className="loading">正在连接项目看板服务…</div>
          ) : cards.length === 0 ? (
            <div className="empty-state">当前项目还没有任务卡。可在需求详情中导入任务卡，或通过 CLI / Agent 创建。</div>
          ) : filteredGroups.length === 0 ? (
            <div className="empty-state">当前筛选条件下没有任务卡。</div>
          ) : (
            pagedGroups.map((g) => {
              const isCollapsed = !!collapsed[g.key];
              const isBug = !!g.bugId;
              const title = isBug
                ? g.bug
                  ? `${g.bug.id} · ${g.bug.title}`
                  : `缺陷 ${g.bugId}`
                : g.req
                  ? g.req.title
                  : g.fallbackReqId
                    ? `未知需求文件夹 ${g.fallbackReqId}`
                    : '未归属需求（项目自有任务卡）';
              const folderLabel = isBug ? `缺陷 ${g.bugId}` : g.req ? g.req.id : g.fallbackReqId ? g.fallbackReqId : '任务卡目录';
              return (
                <section key={g.key} className="card-list-group">
                  <div
                    className="card-list-group-head"
                    onClick={() => setCollapsed((prev) => ({ ...prev, [g.key]: !prev[g.key] }))}
                    title={isBug ? '点击折叠 / 展开该缺陷修复卡' : '点击折叠 / 展开该需求文件夹'}
                  >
                    <span className="card-list-caret">{isCollapsed ? '▸' : '▾'}</span>
                    <span className="folder-icon">{isBug ? '🐞' : '📁'}</span>
                    <span className="folder-chip">{folderLabel}</span>
                    <span className="card-list-group-title" title={title}>
                      {title}
                    </span>
                    {g.req ? <span className={statusClass(g.req.status)}>{g.req.statusLabel}</span> : null}
                    {isBug && g.bug ? <span className={bugStatusClass(g.bug.status)}>{g.bug.statusLabel}</span> : null}
                    {isBug && g.bug ? <span className={`bug-severity bug-severity-${g.bug.severity}`}>{g.bug.severity}</span> : null}
                    {isBug && !g.bug ? <span className="badge">缺陷单缺失</span> : null}
                    <span className="muted card-list-group-count">
                  {g.totalVisible} 张{g.totalVisible !== g.visible.length ? `（本页 ${g.visible.length} 张）` : ''}
                </span>
                    {g.req ? (
                      <button
                        className="btn btn-sm card-list-req-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenRequirement(g.req!.id);
                        }}
                        title="打开该需求详情（需求文档与任务卡列表）"
                      >
                        需求 ↗
                      </button>
                    ) : null}
                    {isBug && g.bugId && onOpenBug ? (
                      <button
                        className="btn btn-sm card-list-req-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenBug(g.bugId!);
                        }}
                        title="打开该缺陷详情"
                      >
                        缺陷 ↗
                      </button>
                    ) : null}
                  </div>
                  {!isCollapsed ? (
                    g.visible.length === 0 ? (
                      <div className="card-list-group-empty muted">该需求下暂无任务卡</div>
                    ) : (
                      <div className="card-list-group-items">
                        {g.visible.map((c) => (
                          <button
                            key={c.id}
                            className={`card-list-item ${selectedId === c.id ? 'active' : ''}`}
                            onClick={() => {
                              setSelectedId(c.id);
                              setMessage(null);
                            }}
                          >
                            <span className="card-id">{c.id}</span>
                            <span className="card-list-item-main">
                              <span className="card-list-item-title">{c.title}</span>
                              <span className="card-list-item-meta">
                                <span className="badge">{c.type}</span>
                                <span className={`status-chip st-${c.status}`} title={c.status}>
                                  {CARD_STATUS_LABELS[c.status] ?? c.status}
                                </span>
                                <span className={`badge badge-risk-${c.risk}`}>{c.risk}</span>
                                {c.bug ? <span className="badge bug-badge-inline">缺陷 {c.bug}</span> : null}
                                {c.locked ? (
                                  <span className="muted" title="卡片依赖已锁定">
                                    🔒
                                  </span>
                                ) : null}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )
                  ) : null}
                </section>
              );
            })
          )}
        </div>
        {snapshot && visibleTotal > 0 ? <Pagination state={pager} unit="张任务卡" className="list-pager card-list-pager" /> : null}
      </aside>

      <div className="card-detail-pane">
        {message ? (
          <div className={`req-msg req-msg-${message.kind}`}>
            <div>{message.text}</div>
          </div>
        ) : null}
        {selectedCard ? (
          <CardDrawer
            key={`${selectedCard.id}`}
            card={selectedCard}
            apiBase={apiBase}
            onEdit={() => void startEdit()}
            editBusy={editBusy}
            refreshKey={detailRefreshKey}
          />
        ) : (
          <div className="card-detail-empty">
            <div className="folder-icon">🗂</div>
            <div>从左侧任务卡列表选择一张任务卡，这里会展示它的详情（状态流转、AC、证据与正文）。</div>
            <div className="muted">选中后点右上角「✎ 编辑任务卡」可单独编辑该卡片的 Markdown。</div>
          </div>
        )}
      </div>

      {editState ? (
        <CardEditor
          card={{
            id: editState.id,
            raw: editState.raw,
            filePath: `${folder}/.gatelane/cards/${editState.fileName}`,
            fileName: editState.fileName,
            folderPath: `${folder}/.gatelane/cards`,
          }}
          projectBase={apiBase}
          onClose={() => setEditState(null)}
          onSaved={() => {
            setEditState(null);
            setDetailRefreshKey((k) => k + 1);
            setMessage({ kind: 'ok', text: `已保存任务卡 ${editState.id}，右侧详情已刷新。` });
            void onRefresh();
          }}
        />
      ) : null}
    </div>
  );
}
