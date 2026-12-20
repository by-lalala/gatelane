import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BUG_SEVERITY_LABELS,
  BUG_SEVERITY_ORDER,
  BUG_STATUS_LABELS,
  BUG_STATUS_ORDER,
  type BugListResponse,
  type BugStatus,
} from '../api/types';
import { exportBugUrl, fetchBugs, prefetchBug } from '../api/client';
import { ProjectInfoBanner } from '../components/ProjectInfoBanner';
import { Pagination, usePagination } from '../components/Pagination';
import { ddlDisplay } from '../ddl';

interface Props {
  projectId: string;
  folder: string;
  projectName?: string;
  onOpenBug: (id: string) => void;
  onCreateBug: () => void;
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

export function bugStatusClass(status: string): string {
  return `req-badge bug-badge bug-badge-${status}`;
}

export function BugListView({ projectId, folder, projectName, onOpenBug, onCreateBug }: Props) {
  const [data, setData] = useState<BugListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | BugStatus>('all');
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [query, setQuery] = useState('');

  const load = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (!opts.silent) setRefreshing(true);
      try {
        const res = await fetchBugs({ project: projectId });
        setData(res);
        setError(null);
      } catch (e: any) {
        setError(e?.message ?? String(e));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load({ silent: true }), 5000);
    return () => clearInterval(timer);
  }, [load]);

  const baseList = data?.bugs ?? [];
  const counts = data?.counts ?? ({} as Record<BugStatus, number>);
  const list = useMemo(() => {
    return baseList.filter((b) => {
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (severityFilter !== 'all' && b.severity !== severityFilter) return false;
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return [b.id, b.title, b.environment, b.affectedVersion, b.rootCauseCategory ?? '', b.ddl ?? '', b.preview]
        .join('\n')
        .toLowerCase()
        .includes(q);
    });
  }, [baseList, statusFilter, severityFilter, query]);
  const pager = usePagination(list.length, `${projectId}|${statusFilter}|${severityFilter}|${query.trim()}`, 10);
  const pageRows = list.slice(pager.start, pager.end);

  return (
    <div className="req-list-view bug-list-view">
      <ProjectInfoBanner
        projectId={projectId}
        projectName={projectName}
        projectLabel={folder}
        extraChips={[{ label: '缺陷', value: data?.total ?? 0 }]}
      />

      <div className="ws-title-row">
        <div>
          <h2>缺陷列表</h2>
          <span className="muted">
            {' '}
            · 缺陷分诊 → 复现定位 → 修复执行 → 回归验证 → 合并关闭 → 重开；修复任务沿用任务卡、verify/gate 与人工验证
          </span>
        </div>
      </div>

      {error ? <div className="req-msg req-msg-err">读取缺陷列表失败：{error}</div> : null}

      <div className="req-filter-row bug-filter-row">
        <div className="req-filter-left">
          <select
            className="text-input"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | BugStatus)}
            aria-label="按缺陷状态筛选"
          >
            <option value="all">全部状态（{data?.total ?? 0}）</option>
            {BUG_STATUS_ORDER.map((s) => (
              <option key={s} value={s}>
                {BUG_STATUS_LABELS[s]}（{counts[s] ?? 0}）
              </option>
            ))}
          </select>
          <select
            className="text-input"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            aria-label="按严重级别筛选"
          >
            <option value="all">全部级别</option>
            {BUG_SEVERITY_ORDER.map((s) => (
              <option key={s} value={s}>
                {BUG_SEVERITY_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
        <div className="req-filter-right">
          <input
            className="search-input"
            placeholder="搜索缺陷 ID / 标题 / 环境 / 根因 / DDL…"
            aria-label="搜索缺陷"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="ws-title-actions req-filter-actions">
            <button className="btn" onClick={() => void load()} disabled={refreshing}>
              {refreshing ? '刷新中…' : '刷新'}
            </button>
            <button className="btn btn-primary" onClick={onCreateBug}>
              ＋ 新建缺陷
            </button>
          </div>
        </div>
      </div>

      {loading && !data ? (
        <div className="loading">正在读取缺陷列表…</div>
      ) : list.length === 0 ? (
        <div className="empty-state">
          {(data?.total ?? 0) === 0 ? (
            <>
              <div>该项目还没有缺陷单。</div>
              <div>点击「新建缺陷」：填写现象、复现步骤与期望/实际 → 确认分诊 → 生成修复卡并关联分支 → 修复、验证、合并、关闭。</div>
            </>
          ) : (
            <div>当前筛选条件下没有缺陷。</div>
          )}
        </div>
      ) : (
        <>
          <div className="req-list">
            {pageRows.map((b) => {
              const ddl = b.ddl ? ddlDisplay(b.ddl) : null;
              return (
                <div
                  key={b.id}
                  className="req-row bug-row"
                  onClick={() => onOpenBug(b.id)}
                  onMouseEnter={() => prefetchBug(b.id)}
                >
                  <div className="req-row-main">
                    <div className="req-row-title-line">
                      <span className="req-id">{b.id}</span>
                      <span className={`bug-severity bug-severity-${b.severity}`}>{b.severity}</span>
                      <span className="req-title">{b.title}</span>
                      <span className={bugStatusClass(b.status)}>{b.statusLabel}</span>
                      <span className="badge">{b.fixModeLabel}</span>
                    </div>
                    <div className="req-preview">{b.preview || '（暂无内容）'}</div>
                    <div className="req-meta-line">
                      <span className="folder-chip">📁 {b.projectFolder}</span>
                      {b.branch ? (
                        <span className="folder-chip" title="修复分支">
                          ⎇ {b.branch}
                        </span>
                      ) : null}
                      {b.ddl && ddl ? (
                        <span className={`folder-chip req-ddl-chip req-ddl-${ddl.tone}`} title="缺陷截止时间（DDL）">
                          DDL {b.ddl} · {ddl.label}
                        </span>
                      ) : null}
                      {b.environment ? <span className="muted">环境：{b.environment}</span> : null}
                      {b.affectedVersion ? <span className="muted">影响版本：{b.affectedVersion}</span> : null}
                      <span className="muted">更新于 {fmtTime(b.updatedAt)}</span>
                    </div>
                  </div>
                  <div className="req-row-side">
                    {b.progress.total > 0 ? (
                      <>
                        <div className="req-mini-progress">
                          <div className="progress-track progress-track-xs">
                            <div className="progress-fill" style={{ width: `${b.progress.percent}%` }} />
                          </div>
                        </div>
                        <div className="req-card-progress">
                          修复卡 {b.progress.done}/{b.progress.total} 验收完毕
                        </div>
                      </>
                    ) : (
                      <div className="req-card-progress muted">尚未生成修复卡</div>
                    )}
                    <div className="req-row-actions">
                      <a
                        className="btn btn-sm"
                        href={exportBugUrl(b.id)}
                        download
                        onClick={(e) => e.stopPropagation()}
                        title="下载缺陷 Markdown"
                      >
                        ⬇ .md
                      </a>
                      <span className="req-arrow">→</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <Pagination state={pager} unit="条缺陷" className="list-pager" />
        </>
      )}
    </div>
  );
}
