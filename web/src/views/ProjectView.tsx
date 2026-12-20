import { useState } from 'react';
import { useSnapshot } from '../hooks/useSnapshot';
import { TopBar, type TabKey } from '../components/TopBar';
import { CardDrawer } from '../components/CardDrawer';
import { TaskCardListView } from './TaskCardListView';
import { DagEditor } from './DagEditor';
import { DagListView } from './DagListView';
import { RequirementsView } from './RequirementsView';
import { BugListView } from './BugListView';
import { exportProjectUrl, projectApiBase } from '../api/client';
import type { BoardCard, RequirementsList } from '../api/types';

export type ProjectTab = TabKey;

interface Props {
  projectId: string;
  projectName?: string;
  folder: string;
  cardsFolder: string;
  requirements: RequirementsList | null;
  initialTab?: ProjectTab;
  onBack: () => void;
  onOpenRequirement: (id: string) => void;
  onCreateRequirement: () => void;
  onOpenBug: (id: string) => void;
  onCreateBug: () => void;
  onRefreshRequirements: () => void;
}

export function ProjectView({
  projectId,
  projectName,
  folder,
  cardsFolder,
  requirements,
  initialTab,
  onBack,
  onOpenRequirement,
  onCreateRequirement,
  onOpenBug,
  onCreateBug,
  onRefreshRequirements,
}: Props) {
  const apiBase = projectApiBase(projectId);
  const { snapshot, connectionState, refresh, setSnapshot } = useSnapshot(apiBase);
  // Landing tab = project requirements list; 2nd tab = DAG list; 'kanban' key now renders the task card list view
  const [tab, setTab] = useState<ProjectTab>(initialTab ?? 'requirements');
  const [selected, setSelected] = useState<BoardCard | null>(null);

  const selectCard = (c: BoardCard) => {
    const latest = snapshot?.cards.find((x) => x.id === c.id) ?? c;
    setSelected(latest);
  };

  const switchTab = (t: ProjectTab) => {
    setTab(t);
    setSelected(null);
  };

  return (
    <div className="app project-view">
      <div className="project-backbar">
        <button className="btn btn-sm" onClick={onBack}>
          ← 返回项目管理
        </button>
        <span className="folder-chip">📁 {folder}</span>
        {cardsFolder ? <span className="folder-chip muted-chip">任务卡目录：{cardsFolder}</span> : null}
        <span className="muted">项目 ID：{projectId}</span>
        <a className="btn btn-sm" href={exportProjectUrl(projectId)} download title="导出本项目的开发需求、任务卡片与 DAG 编排为 Markdown">
          ⬇ 导出本项目 .md
        </a>
      </div>
      {/* Always render the tab bar so the page frame never changes height while the snapshot connects. */}
      <TopBar snapshot={snapshot} connectionState={connectionState} tab={tab} onTab={switchTab} />
      <main className="main">
        {tab === 'requirements' ? (
          <div className="content">
            <RequirementsView
              data={requirements}
              projectFilter={{ projectId, projectLabel: folder, projectName }}
              onCreate={onCreateRequirement}
              onOpen={onOpenRequirement}
              onRefresh={onRefreshRequirements}
            />
          </div>
        ) : null}

        {tab === 'bugs' ? (
          <div className="content">
            <BugListView
              projectId={projectId}
              folder={folder}
              projectName={projectName}
              onOpenBug={onOpenBug}
              onCreateBug={onCreateBug}
            />
          </div>
        ) : null}

        {tab === 'dags' ? (
          <div className="content">
            <div className="content-main">
              <DagListView
                projectId={projectId}
                folder={folder}
                snapshot={snapshot}
                refreshSnapshot={refresh}
                onSelectCard={selectCard}
                onOpenProjectDag={() => switchTab('dag')}
              />
            </div>
            {selected ? (
              <CardDrawer
                card={snapshot?.cards.find((c) => c.id === selected.id) ?? selected}
                apiBase={apiBase}
                onClose={() => setSelected(null)}
              />
            ) : null}
          </div>
        ) : null}

        {tab === 'dag' ? (
          <div className="content">
            <div className="content-main">
              <div className="dag-entity-bar">
                <button className="btn btn-sm" onClick={() => switchTab('dags')}>
                  ← 返回 DAG 列表
                </button>
                <span className="folder-chip">📁 {folder}</span>
                <span className="muted">全项目 DAG 编辑器：直接编辑项目全部任务卡的依赖并回写 frontmatter</span>
              </div>
              {snapshot ? (
                <DagEditor snapshot={snapshot} apiBase={apiBase} refresh={refresh} setSnapshot={setSnapshot} onSelectCard={selectCard} />
              ) : (
                <div className="loading">正在连接项目看板服务…</div>
              )}
            </div>
            {selected ? (
              <CardDrawer
                card={snapshot?.cards.find((c) => c.id === selected.id) ?? selected}
                apiBase={apiBase}
                onClose={() => setSelected(null)}
              />
            ) : null}
          </div>
        ) : null}

        {tab === 'kanban' ? (
          <div className="content">
            <TaskCardListView
              projectId={projectId}
              folder={folder}
              snapshot={snapshot}
              requirements={requirements}
              onOpenRequirement={onOpenRequirement}
              onOpenBug={onOpenBug}
              onRefresh={async () => {
                await refresh();
                onRefreshRequirements();
              }}
            />
          </div>
        ) : null}
      </main>
    </div>
  );
}
