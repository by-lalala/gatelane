import { useEffect, useState } from 'react';
import type { ProjectSummary, WorkspaceOverview as WorkspaceOverviewData } from '../api/types';
import { exportAllUrl, prefetchProjectInfo } from '../api/client';
import { Pagination, usePagination } from '../components/Pagination';

interface Props {
  workspace: WorkspaceOverviewData | null;
  onOpenProject: (id: string) => void;
  onOpenRequirements: () => void;
  onRefresh: () => void;
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

function SegmentedBar({ p }: { p: ProjectSummary }) {
  const total = Math.max(1, p.cardsTotal);
  const parts = [
    { key: 'done', value: p.finished, cls: 'seg-done', label: '已完成' },
    { key: 'wip', value: p.inProgress, cls: 'seg-wip', label: '进行中' },
    { key: 'todo', value: p.todo, cls: 'seg-todo', label: '待开始' },
    { key: 'blocked', value: p.blocked, cls: 'seg-blocked', label: '阻塞' },
  ].filter((x) => x.value > 0);
  return (
    <div className="seg-bar" title={`共 ${p.cardsTotal} 张任务卡`}>
      {p.cardsTotal === 0 ? (
        <div className="seg-empty" />
      ) : (
        parts.map((x) => <div key={x.key} className={`seg ${x.cls}`} style={{ width: `${(x.value / total) * 100}%` }} title={`${x.label} ${x.value}`} />)
      )}
    </div>
  );
}

function ProjectFolderCard({ p, onOpen }: { p: ProjectSummary; onOpen: (id: string) => void }) {
  const rawChips: [string, number, string][] = [
    ['done', p.byStatus.done ?? 0, '验收完毕'],
    ['merged', p.byStatus.merged ?? 0, '已合并待验收'],
    ['in_progress', p.byStatus.in_progress ?? 0, '开发中'],
    ['verified', p.byStatus.verified ?? 0, '待验证'],
    ['reviewed', p.byStatus.reviewed ?? 0, '评审中'],
    ['ready', p.byStatus.ready ?? 0, '就绪'],
    ['planned', p.byStatus.planned ?? 0, '已计划'],
    ['backlog', p.byStatus.backlog ?? 0, '待办'],
    ['blocked', p.byStatus.blocked ?? 0, '阻塞'],
  ];
  const statusChips = rawChips.filter(([, n]) => n > 0);

  return (
    <section className="project-card" onClick={() => onOpen(p.id)} onMouseEnter={() => prefetchProjectInfo(p.id)}>
      <div className="project-head">
        <div className="project-folder-line">
          <span className="folder-icon">📁</span>
          <span className="folder-chip">{p.folder}</span>
          <span className="project-name">{p.name}</span>
        </div>
        <button
          className="btn btn-sm"
          onClick={(e) => {
            e.stopPropagation();
            onOpen(p.id);
          }}
        >
          打开项目 →
        </button>
      </div>
      <div className="project-cards-folder">任务卡目录：{p.cardsFolder}</div>

      <div className="project-progress">
        <div className="progress-row">
          <span className="progress-label">
            完成情况 <b>{p.finished}</b>/{p.cardsTotal}
          </span>
          <span className="progress-percent">{p.percent}%</span>
        </div>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${p.percent}%` }} />
        </div>
        <SegmentedBar p={p} />
        <div className="status-chips">
          {p.cardsTotal === 0 ? <span className="status-chip muted-chip">暂无任务卡</span> : null}
          {statusChips.map(([k, n, label]) => (
            <span key={k} className={`status-chip st-${k}`}>
              {label} <b>{n}</b>
            </span>
          ))}
        </div>
      </div>

      <div className="project-running">
        <div className="run-line">
          <span className="run-title">运行情况</span>
          <span className={`run-pill ${p.agents.working > 0 ? 'run-pill-active' : ''}`}>● 工作中 Agent {p.agents.working}</span>
          <span className="run-pill">
            槽位 {p.agents.slotsUsed}/{p.agents.slotsTotal}
          </span>
          <span className="run-pill">
            WIP {p.wip.inProgress}/{p.wip.limitInProgress}
          </span>
          {p.agents.stale > 0 ? <span className="run-pill run-pill-stale">失联 {p.agents.stale}</span> : null}
          {p.agents.blocked > 0 ? <span className="run-pill run-pill-blocked">Agent 阻塞 {p.agents.blocked}</span> : null}
          {p.dagErrors > 0 ? <span className="run-pill run-pill-error">DAG 问题 {p.dagErrors}</span> : null}
        </div>
        {p.activeAgents.length ? (
          <div className="agent-lines">
            {p.activeAgents.map((a, i) => (
              <div key={i} className="agent-line">
                <span className={`agent-dot ${a.category === 'working' ? 'agent-working' : a.category === 'stale' ? 'agent-stale' : ''}`}>●</span>
                <b>{a.card}</b>
                <span>{a.agent}</span>
                <span className="agent-state">{a.state}</span>
                {a.step ? <span className="agent-step">“{a.step}”</span> : null}
              </div>
            ))}
          </div>
        ) : (
          <div className="agent-empty">暂无 Agent 在运行（Worker 可用 gatelane agent report / watch 上报）</div>
        )}
      </div>

      <div className="project-foot">
        <span>
          需求 <b>{p.requirementsTotal}</b> 个（进行中 <b>{p.requirementsActive}</b>）
        </span>
        <span className="muted">最近活动：{fmtTime(p.lastEventAt)}</span>
      </div>
    </section>
  );
}

export function WorkspaceOverview({ workspace, onOpenProject, onOpenRequirements, onRefresh }: Props) {
  // Prefetch project basics as soon as the workspace lists the projects, so the
  // project requirements page can render its info card without a loading flash.
  const projectIds = workspace?.projects.map((p) => p.id).join('|') ?? '';
  useEffect(() => {
    if (!workspace) return;
    for (const p of workspace.projects) prefetchProjectInfo(p.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIds]);

  const [projectQuery, setProjectQuery] = useState('');
  const allProjects = workspace?.projects ?? [];
  const filteredProjects = (() => {
    const q = projectQuery.trim().toLowerCase();
    if (!q) return allProjects;
    return allProjects.filter((p) =>
      [p.name, p.id, p.folder, p.cardsFolder].join('\n').toLowerCase().includes(q),
    );
  })();
  const projectPager = usePagination(filteredProjects.length, projectQuery.trim(), 6);
  const pageProjects = filteredProjects.slice(projectPager.start, projectPager.end);

  if (!workspace) {
    return <div className="loading">正在读取工作台数据…</div>;
  }
  const t = workspace.totals;
  const tiles: { label: string; value: string | number; hint?: string; cls?: string }[] = [
    { label: '项目总数', value: t.projects },
    { label: '开发任务卡片', value: t.cards, hint: `验收完毕 ${t.finished}` },
    { label: '验收完毕', value: t.finished, cls: 'tile-done' },
    { label: '进行中', value: t.inProgress, cls: 'tile-wip' },
    { label: '待开始', value: t.todo, cls: 'tile-todo' },
    { label: '阻塞', value: t.blocked, cls: t.blocked ? 'tile-blocked' : '' },
    { label: '工作中 Agent', value: t.workingAgents, hint: `槽位 ${t.slotsUsed}/${t.slotsTotal}`, cls: t.workingAgents ? 'tile-wip' : '' },
    { label: '进行中需求', value: t.requirementsActive, hint: `共 ${t.requirements} 个需求`, cls: 'tile-req' },
  ];

  return (
    <div className="ws-overview">
      <div className="ws-title-row">
        <div>
          <h2>项目管理</h2>
          <div className="muted">
            工作台「{workspace.name}」· 根目录 {workspace.rootFolder} · 共 {t.projects} 个项目文件夹 · 每 2 秒自动刷新
            {workspace.ai.configured ? ' · 外部 AI 命令已配置' : ' · AI 优化使用内置模板增强'}
          </div>
        </div>
        <div className="ws-title-actions">
          <a className="btn btn-primary" href={exportAllUrl()} download title="把全部项目的开发需求、任务卡片与 DAG 编排导出为一个 Markdown 文档">
            ⬇ 导出全部（.md）
          </a>
          <button className="btn" onClick={onRefresh}>
            刷新
          </button>
          <button className="btn" onClick={onOpenRequirements}>
            查看历史需求 →
          </button>
        </div>
      </div>

      {workspace.issues?.length ? (
        <div className="banner banner-warn">
          <div className="banner-title">workspace.yaml 提示</div>
          <ul>
            {workspace.issues.map((i, idx) => (
              <li key={idx}>
                [{i.rule}] {i.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="tile-grid">
        {tiles.map((x) => (
          <div key={x.label} className={`tile ${x.cls ?? ''}`}>
            <div className="tile-value">{x.value}</div>
            <div className="tile-label">{x.label}</div>
            {x.hint ? <div className="tile-hint">{x.hint}</div> : null}
          </div>
        ))}
      </div>

      <div className="section-title-row list-head-row">
        <div className="list-head-main">
          <h3>项目（按文件夹分组）</h3>
          <span className="muted">每个项目文件夹内含 .gatelane/cards/ 任务卡目录；点击卡片进入项目管理、Agents 与 DAG 编辑器</span>
        </div>
        <input
          className="search-input"
          placeholder="搜索项目名称 / 文件夹 / 项目 ID…"
          aria-label="搜索项目"
          value={projectQuery}
          onChange={(e) => setProjectQuery(e.target.value)}
        />
      </div>

      {allProjects.length === 0 ? (
        <div className="empty-state">
          工作台里还没有发现任何项目。请在 <code>.gatelane/workspace.yaml</code> 配置 <code>projects_root</code> 或 <code>projects</code>，
          或把包含 <code>.gatelane/</code> 的项目文件夹放进扫描目录。
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="empty-state">当前搜索条件下没有项目。</div>
      ) : (
        <>
          <div className="project-grid">
            {pageProjects.map((p) => (
              <ProjectFolderCard key={p.id} p={p} onOpen={onOpenProject} />
            ))}
          </div>
          <Pagination state={projectPager} unit="个项目" className="list-pager" />
        </>
      )}
    </div>
  );
}
