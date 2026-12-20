import { useCallback, useEffect, useState } from 'react';
import { fetchProjectInfo, getCachedProjectInfo } from '../api/client';
import type { ProjectInfo } from '../api/types';

interface Props {
  projectId: string;
  projectName?: string;
  projectLabel?: string;
  /** Extra counters (e.g. bug totals) rendered alongside requirement/card stats. */
  extraChips?: { label: string; value: number | string }[];
}

/**
 * Project basics banner shared by project-scoped list views (requirements / bugs):
 * name, folder, description, git URL, push account, AGENTS doc and repo status.
 */
export function ProjectInfoBanner({ projectId, projectName, projectLabel, extraChips }: Props) {
  const cached = projectId ? getCachedProjectInfo(projectId) : null;
  const [info, setInfo] = useState<ProjectInfo | null>(cached);
  const [loading, setLoading] = useState(!!projectId && !cached);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (!projectId) {
        setInfo(null);
        setLoading(false);
        return;
      }
      if (!opts.silent) setLoading(true);
      setRefreshing(true);
      try {
        const next = await fetchProjectInfo(projectId);
        setInfo(next);
        setError(null);
      } catch (e: any) {
        setError(e?.message ?? String(e));
      } finally {
        setRefreshing(false);
        setLoading(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    const c = projectId ? getCachedProjectInfo(projectId) : null;
    setInfo(c);
    setError(null);
    setLoading(!!projectId && !c);
    if (projectId) void load({ silent: !!c });
  }, [projectId, load]);

  if (!projectId) return null;

  return (
    <section className="project-info-card">
      {error ? (
        <div className="req-msg req-msg-err">
          读取项目信息失败：{error}{' '}
          <button className="btn btn-sm" onClick={() => void load()}>
            重试
          </button>
        </div>
      ) : null}
      {!info && loading ? (
        <>
          <div className="project-info-head">
            <div className="project-info-title">
              <span className="folder-icon">📁</span>
              <h2>{projectName || projectLabel || '项目'}</h2>
            </div>
            <div className="project-info-actions">
              <span className="chip skeleton-chip" aria-hidden="true" />
              <span className="chip skeleton-chip" aria-hidden="true" />
            </div>
          </div>
          <div className="muted project-info-loading">
            <span className="spinner" /> 正在读取项目基础信息…
          </div>
        </>
      ) : null}
      {info ? (
        <>
          <div className="project-info-head">
            <div className="project-info-title">
              <span className="folder-icon">📁</span>
              <h2>{info.name}</h2>
              <span className="folder-chip">{info.folder}</span>
              <span className="badge">项目 ID {info.id}</span>
              {info.isGitRepo ? <span className="chip chip-working">Git 仓库</span> : <span className="badge">未检测到独立 Git 仓库</span>}
            </div>
            <div className="project-info-actions">
              <span className="chip">需求 {info.stats.requirements}</span>
              <span className="chip">任务卡 {info.stats.cards}</span>
              {(extraChips ?? []).map((c) => (
                <span key={c.label} className="chip">
                  {c.label} {c.value}
                </span>
              ))}
              <button className="btn btn-sm" onClick={() => void load()} disabled={refreshing} title="刷新项目基础信息">
                {refreshing ? '刷新中…' : '刷新信息'}
              </button>
            </div>
          </div>
          {info.description ? (
            <p className="project-info-desc">
              {info.description}
              {info.descriptionSource === 'readme' && info.descriptionFrom ? (
                <span className="muted project-info-source">（提取自 {info.descriptionFrom}）</span>
              ) : null}
            </p>
          ) : (
            <p className="muted project-info-desc">暂无项目简介，可在项目配置 project.description 或 README.md 中补充。</p>
          )}
          <div className="project-info-grid">
            <div className="project-info-item">
              <span className="muted project-info-label">Git 地址</span>
              {info.gitUrl ? <code className="project-info-value">{info.gitUrl}</code> : <span className="muted">未配置</span>}
            </div>
            <div className="project-info-item">
              <span className="muted project-info-label">推送账号</span>
              {info.pushAccount ? <code className="project-info-value">{info.pushAccount}</code> : <span className="muted">未配置</span>}
            </div>
            <div className="project-info-item">
              <span className="muted project-info-label">Git 分支</span>
              <code className="project-info-value">
                {info.currentBranch || '—'} / 基准 {info.baseBranch}
              </code>
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
}
