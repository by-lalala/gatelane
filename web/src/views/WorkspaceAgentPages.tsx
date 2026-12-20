import { projectApiBase } from '../api/client';
import type { ProjectSummary } from '../api/types';
import { useSnapshot } from '../hooks/useSnapshot';
import { AgentsView } from './AgentsView';
import { SkillsView } from './SkillsView';

interface PageProps {
  projects: ProjectSummary[];
  projectId: string;
  onProjectChange: (id: string) => void;
}

interface ContextBarProps extends PageProps {
  eyebrow: string;
  title: string;
  hint: string;
}

function ProjectContextBar({ projects, projectId, onProjectChange, eyebrow, title, hint }: ContextBarProps) {
  return (
    <div className="ws-context-bar">
      <div className="ws-context-copy">
        <div className="ws-context-eyebrow">{eyebrow}</div>
        <h2>{title}</h2>
        <span className="muted">{hint}</span>
      </div>
      <label className="ws-context-project">
        <span>项目上下文</span>
        <select
          className="text-input"
          value={projectId}
          onChange={(e) => onProjectChange(e.target.value)}
          aria-label="切换项目上下文"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.folder && p.folder !== p.name ? `（${p.folder}）` : ''}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function AgentsPageInner({ projects, projectId, onProjectChange }: PageProps) {
  const apiBase = projectApiBase(projectId);
  const { snapshot } = useSnapshot(apiBase);
  return (
    <div className="ws-tool-page">
      <ProjectContextBar
        projects={projects}
        projectId={projectId}
        onProjectChange={onProjectChange}
        eyebrow="AGENTS · 角色与运行"
        title="Agents 管理"
        hint="按项目上下文查看 Agent 角色、模型、Skill 绑定、Token 额度、运行态与调用时间线；角色配置跨项目共享"
      />
      {!snapshot ? (
        <div className="loading">正在连接项目看板服务…</div>
      ) : (
        <div className="ws-tool-body">
          <AgentsView snapshot={snapshot} projectId={projectId} />
        </div>
      )}
    </div>
  );
}

function SkillsPageInner({ projects, projectId, onProjectChange }: PageProps) {
  const folder = projects.find((p) => p.id === projectId)?.folder ?? projectId;
  return (
    <div className="ws-tool-page">
      <ProjectContextBar
        projects={projects}
        projectId={projectId}
        onProjectChange={onProjectChange}
        eyebrow="SKILLS · 技能库"
        title="Skills 管理"
        hint="管理工作台技能库，支持手动编辑、AI 优化补充，以及从当前项目上下文的需求与任务卡蒸馏新 Skill"
      />
      <div className="ws-tool-body">
        <SkillsView projectId={projectId} folder={folder} />
      </div>
    </div>
  );
}

function EmptyProjects({ eyebrow, title, hint }: { eyebrow: string; title: string; hint: string }) {
  return (
    <div className="ws-tool-page">
      <div className="ws-context-bar">
        <div className="ws-context-copy">
          <div className="ws-context-eyebrow">{eyebrow}</div>
          <h2>{title}</h2>
          <span className="muted">{hint}</span>
        </div>
      </div>
      <div className="empty-state">工作台还没有发现任何项目，请先在 .gatelane/workspace.yaml 配置项目。</div>
    </div>
  );
}

/** Global top-level Agents page (project context selectable in the page header). */
export function WorkspaceAgentsPage({ projects, projectId, onProjectChange }: PageProps) {
  if (!projects.length || !projectId) {
    return (
      <EmptyProjects
        eyebrow="AGENTS · 角色与运行"
        title="Agents 管理"
        hint="按项目上下文查看 Agent 角色、模型、Skill 绑定、Token 额度、运行态与调用时间线"
      />
    );
  }
  return <AgentsPageInner key={projectId} projects={projects} projectId={projectId} onProjectChange={onProjectChange} />;
}

/** Global top-level Skills page (project context selectable in the page header). */
export function WorkspaceSkillsPage({ projects, projectId, onProjectChange }: PageProps) {
  if (!projects.length || !projectId) {
    return (
      <EmptyProjects
        eyebrow="SKILLS · 技能库"
        title="Skills 管理"
        hint="管理工作台技能库，支持手动编辑、AI 优化补充，以及从需求与任务卡蒸馏"
      />
    );
  }
  return <SkillsPageInner key={projectId} projects={projects} projectId={projectId} onProjectChange={onProjectChange} />;
}
