import { useCallback, useEffect, useState } from 'react';
import { fetchRequirements, fetchWorkspace, prefetchBug, prefetchRequirement } from './api/client';
import type { RequirementsList, WorkspaceOverview } from './api/types';
import { WorkspaceOverview as WorkspaceOverviewView } from './views/WorkspaceOverview';
import { RequirementsView } from './views/RequirementsView';
import { RequirementDetail } from './views/RequirementDetail';
import { BugDetailView } from './views/BugDetailView';
import { BugNewView } from './views/BugNewView';
import { ProjectView, type ProjectTab } from './views/ProjectView';
import { RequirementDagView } from './views/RequirementDagView';
import { CockpitView } from './views/CockpitView';
import { WorkspaceAgentsPage, WorkspaceSkillsPage } from './views/WorkspaceAgentPages';
import { ThemeToggle } from './components/ThemeToggle';

type Route =
  | { view: 'cockpit' }
  | { view: 'overview' }
  | { view: 'agents' }
  | { view: 'skills' }
  | { view: 'requirements' }
  | { view: 'requirement-new'; projectId?: string }
  | { view: 'requirement'; id: string; fromProject?: string; fromCockpit?: boolean }
  | { view: 'requirement-dag'; id: string; fromProject?: string; fromCockpit?: boolean }
  | { view: 'bug-new'; projectId?: string }
  | { view: 'bug'; id: string; fromProject?: string; fromCockpit?: boolean }
  | { view: 'project'; projectId: string; tab?: ProjectTab };

export default function App() {
  const [route, setRoute] = useState<Route>({ view: 'cockpit' });
  const [workspace, setWorkspace] = useState<WorkspaceOverview | null>(null);
  const [reqList, setReqList] = useState<RequirementsList | null>(null);
  const [wsOk, setWsOk] = useState(true);
  // Remember the last project opened so the global Agents / Skills pages restore that project context.
  const [contextProjectId, setContextProjectId] = useState('');

  const refreshWorkspace = useCallback(async () => {
    try {
      const [wsData, reqData] = await Promise.all([fetchWorkspace(), fetchRequirements()]);
      setWorkspace(wsData);
      setReqList(reqData);
      setWsOk(true);
    } catch {
      setWsOk(false);
    }
  }, []);

  useEffect(() => {
    void refreshWorkspace();
    const timer = setInterval(refreshWorkspace, 2000);
    return () => clearInterval(timer);
  }, [refreshWorkspace]);

  useEffect(() => {
    if (route.view === 'project') setContextProjectId(route.projectId);
  }, [route]);

  if (route.view === 'requirement-dag') {
    return (
      <RequirementDagView
        requirementId={route.id}
        onBack={() => {
          void refreshWorkspace();
          setRoute({
            view: 'requirement',
            id: route.id,
            ...(route.fromProject ? { fromProject: route.fromProject } : {}),
            ...(route.fromCockpit ? { fromCockpit: true } : {}),
          });
        }}
      />
    );
  }

  if (route.view === 'project') {
    const proj = workspace?.projects.find((p) => p.id === route.projectId);
    return (
      <ProjectView
        key={`${route.projectId}:${route.tab ?? 'requirements'}`}
        projectId={route.projectId}
        projectName={proj?.name}
        folder={proj?.folder ?? route.projectId}
        cardsFolder={proj?.cardsFolder ?? ''}
        requirements={reqList}
        initialTab={route.tab}
        onBack={() => {
          void refreshWorkspace();
          setRoute({ view: 'overview' });
        }}
        onOpenRequirement={(id) => {
          prefetchRequirement(id);
          setRoute({ view: 'requirement', id, fromProject: route.projectId });
        }}
        onCreateRequirement={() => setRoute({ view: 'requirement-new', projectId: route.projectId })}
        onOpenBug={(id) => {
          prefetchBug(id);
          setRoute({ view: 'bug', id, fromProject: route.projectId });
        }}
        onCreateBug={() => setRoute({ view: 'bug-new', projectId: route.projectId })}
        onRefreshRequirements={refreshWorkspace}
      />
    );
  }

  // Requirement detail / creation are standalone pages: no global tab bar, only one back button.
  if (route.view === 'requirement' || route.view === 'requirement-new') {
    const isEdit = route.view === 'requirement';
    const fromProject = isEdit ? route.fromProject : route.projectId;
    const fromCockpit = isEdit ? route.fromCockpit : undefined;
    const backLabel = fromProject ? '← 返回项目需求列表' : fromCockpit ? '← 返回驾驶舱' : '← 返回需求列表';
    const handleBack = () => {
      void refreshWorkspace();
      if (fromProject) setRoute({ view: 'project', projectId: fromProject, tab: 'requirements' });
      else if (fromCockpit) setRoute({ view: 'cockpit' });
      else setRoute({ view: 'requirements' });
    };
    return (
      <div className="app project-view req-standalone">
        <div className="project-backbar req-standalone-bar">
          <button className="btn btn-sm" onClick={handleBack}>
            {backLabel}
          </button>
          <ThemeToggle />
        </div>
        <main className="main ws-main">
          {isEdit ? (
            <RequirementDetail
              key={route.id}
              mode="edit"
              id={route.id}
              summary={reqList?.requirements.find((r) => r.id === route.id) ?? null}
              projects={workspace?.projects ?? []}
              onOpenProject={(pid, tab) => setRoute({ view: 'project', projectId: pid, ...(tab ? { tab: tab as ProjectTab } : {}) })}
              onOpenRequirementDag={(rid) =>
                setRoute({
                  view: 'requirement-dag',
                  id: rid,
                  ...(fromProject ? { fromProject } : {}),
                  ...(fromCockpit ? { fromCockpit: true } : {}),
                })
              }
              onChanged={refreshWorkspace}
            />
          ) : (
            <RequirementDetail
              mode="new"
              defaultProjectId={route.projectId}
              projects={workspace?.projects ?? []}
              onCreated={(id) => {
                void refreshWorkspace();
                setRoute({ view: 'requirement', id, ...(route.projectId ? { fromProject: route.projectId } : {}) });
              }}
              onOpenProject={(pid, tab) => setRoute({ view: 'project', projectId: pid, ...(tab ? { tab: tab as ProjectTab } : {}) })}
              onChanged={refreshWorkspace}
            />
          )}
        </main>
      </div>
    );
  }

  // Bug detail / creation are standalone pages too: one back button + theme toggle.
  if (route.view === 'bug' || route.view === 'bug-new') {
    const isEdit = route.view === 'bug';
    const fromProject = isEdit ? route.fromProject : route.projectId;
    const fromCockpit = isEdit ? route.fromCockpit : undefined;
    const backLabel = fromProject ? '← 返回项目缺陷列表' : fromCockpit ? '← 返回驾驶舱' : '← 返回驾驶舱';
    const handleBack = () => {
      void refreshWorkspace();
      if (fromProject) setRoute({ view: 'project', projectId: fromProject, tab: 'bugs' });
      else setRoute({ view: 'cockpit' });
    };
    return (
      <div className="app project-view req-standalone">
        <div className="project-backbar req-standalone-bar">
          <button className="btn btn-sm" onClick={handleBack}>
            {backLabel}
          </button>
          <ThemeToggle />
        </div>
        <main className="main ws-main">
          {isEdit ? (
            <BugDetailView
              key={route.id}
              id={route.id}
              projects={workspace?.projects ?? []}
              onOpenBug={(id) => {
                prefetchBug(id);
                setRoute({
                  view: 'bug',
                  id,
                  ...(fromProject ? { fromProject } : {}),
                  ...(fromCockpit ? { fromCockpit: true } : {}),
                });
              }}
              onOpenRequirement={(rid) =>
                setRoute({
                  view: 'requirement',
                  id: rid,
                  ...(fromProject ? { fromProject } : {}),
                  ...(fromCockpit ? { fromCockpit: true } : {}),
                })
              }
              onChanged={refreshWorkspace}
            />
          ) : (
            <BugNewView
              projects={workspace?.projects ?? []}
              defaultProjectId={route.projectId}
              onCreated={(id) => {
                void refreshWorkspace();
                setRoute({
                  view: 'bug',
                  id,
                  ...(route.projectId ? { fromProject: route.projectId } : {}),
                });
              }}
            />
          )}
        </main>
      </div>
    );
  }

  const t = workspace?.totals;
  const projects = workspace?.projects ?? [];
  const activeProjectId = projects.some((p) => p.id === contextProjectId) ? contextProjectId : projects[0]?.id ?? '';
  const projectSectionActive = ['overview', 'project'].includes(route.view);
  const topbarTip =
    route.view === 'cockpit'
      ? '驾驶舱：项目 / 需求 / 任务卡 / Agent / Token / DAG 实时遥测与近 30 天每日执行轨迹 · 点击项目或需求可直达详情'
      : route.view === 'agents'
        ? 'Agents：按项目上下文管理角色、模型、Skill 绑定、Token 额度、运行态与调用情况（角色配置跨项目共享）'
        : route.view === 'skills'
          ? 'Skills：管理工作台技能库，支持手动编辑、AI 优化补充，以及从当前项目的需求与任务卡蒸馏新 Skill'
          : '项目管理：项目与任务卡按文件夹分组 · 点击项目 → 需求列表 / 缺陷列表 / DAG 列表 → 任务卡；需求：草稿 → AI 优化 → 已确认 → 任务拆分 → 开发中 → 开发完毕；缺陷：分诊 → 复现定位 → 修复 → 验证 → 合并关闭';

  return (
    <div className="app">
      <header className="topbar ws-topbar">
        <div className="topbar-row">
          <div className="brand">
            <span className="brand-name">GateLane</span>
            <span className="brand-project">{workspace ? `${workspace.name} · ${workspace.rootFolder}` : '加载中…'}</span>
          </div>
          <div className="topbar-right">
            <div className="stats">
              <span className="stat">
                项目 <b>{t ? t.projects : '—'}</b>
              </span>
              <span className="stat">
                任务卡 <b>{t ? t.cards : '—'}</b>
              </span>
              <span className="stat">
                已完成 <b>{t ? t.finished : '—'}</b>
              </span>
              <span className="stat">
                工作中 Agent <b>{t ? t.workingAgents : '—'}</b>
              </span>
              <span className="stat">
                进行中需求 <b>{t ? t.requirementsActive : '—'}</b>
              </span>
              <span className={`conn conn-${wsOk ? 'open' : 'error'}`}>{wsOk ? '● 自动刷新' : '○ 连接失败'}</span>
            </div>
            <ThemeToggle />
          </div>
        </div>
        <nav className="tabs">
          <button className={`tab ${route.view === 'cockpit' ? 'tab-active' : ''}`} onClick={() => setRoute({ view: 'cockpit' })}>
            驾驶舱
          </button>
          <button className={`tab ${projectSectionActive ? 'tab-active' : ''}`} onClick={() => setRoute({ view: 'overview' })}>
            项目管理
          </button>
          <button className={`tab ${route.view === 'agents' ? 'tab-active' : ''}`} onClick={() => setRoute({ view: 'agents' })}>
            Agents
          </button>
          <button className={`tab ${route.view === 'skills' ? 'tab-active' : ''}`} onClick={() => setRoute({ view: 'skills' })}>
            Skills
          </button>
          <span className="topbar-tip">{topbarTip}</span>
        </nav>
      </header>
      <main className="main ws-main">
        {route.view === 'cockpit' ? (
          <CockpitView
            onOpenProject={(id) => setRoute({ view: 'project', projectId: id })}
            onOpenRequirement={(id) => {
              prefetchRequirement(id);
              setRoute({ view: 'requirement', id, fromCockpit: true });
            }}
            onOpenBug={(id) => {
              prefetchBug(id);
              setRoute({ view: 'bug', id, fromCockpit: true });
            }}
          />
        ) : null}
        {route.view === 'agents' ? (
          <WorkspaceAgentsPage projects={projects} projectId={activeProjectId} onProjectChange={setContextProjectId} />
        ) : null}
        {route.view === 'skills' ? (
          <WorkspaceSkillsPage projects={projects} projectId={activeProjectId} onProjectChange={setContextProjectId} />
        ) : null}
        {route.view === 'overview' ? (
          <WorkspaceOverviewView
            workspace={workspace}
            onOpenProject={(id) => setRoute({ view: 'project', projectId: id })}
            onOpenRequirements={() => setRoute({ view: 'requirements' })}
            onRefresh={refreshWorkspace}
          />
        ) : null}
        {route.view === 'requirements' ? (
          <RequirementsView
            data={reqList}
            onCreate={() => setRoute({ view: 'requirement-new' })}
            onOpen={(id) => {
              prefetchRequirement(id);
              setRoute({ view: 'requirement', id });
            }}
            onRefresh={refreshWorkspace}
          />
        ) : null}
      </main>
    </div>
  );
}
