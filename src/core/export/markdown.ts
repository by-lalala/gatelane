import { EDGE_FAILURE_POLICY_LABELS, type EdgeFailurePolicy } from '../requirement/dag';

export interface ExportRequirementDagInfo {
  filePath: string;
  yaml: string;
  edges: { from: string; to: string; onFailure: EdgeFailurePolicy }[];
}

export interface ExportRequirement {
  id: string;
  title: string;
  statusLabel: string;
  owner: string;
  createdAt: string;
  updatedAt: string;
  filePath: string;
  raw: string;
  progress: { done: number; total: number; percent: number };
  linkedCardIds: string[];
  dag: ExportRequirementDagInfo | null;
}

export interface ExportCard {
  id: string;
  title: string;
  type: string;
  status: string;
  risk: string;
  size: string;
  requirement: string | null;
  dependsOn: string[];
  writeScope: string[];
  filePath: string;
  raw: string;
}

export interface ExportDagFile {
  id: string;
  name: string;
  filePath: string;
  yaml: string;
}

export interface ExportBug {
  id: string;
  title: string;
  statusLabel: string;
  severity: string;
  fixMode: string;
  owner: string;
  project: string;
  createdAt: string;
  updatedAt: string;
  filePath: string;
  raw: string;
  linkedCardIds: string[];
}

export interface ExportProject {
  id: string;
  name: string;
  folder: string;
  cardsFolder: string;
  requirements: ExportRequirement[];
  cards: ExportCard[];
  dags: ExportDagFile[];
  /** Bug-fix workflow records (optional for backwards-compatible callers). */
  bugs?: ExportBug[];
}

function oneLine(s: string): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

function cell(s: string): string {
  return oneLine(s).replace(/\|/g, '\\|');
}

function codeList(list: string[]): string {
  return list.length ? list.map((x) => `\`${x}\``).join('、') : '—';
}

/** Wrap content in a fenced block whose fence is longer than any backtick run inside the content. */
export function fenceBlock(content: string, lang = 'markdown'): string {
  const body = String(content ?? '').replace(/\r\n/g, '\n').replace(/\n+$/, '');
  let longest = 0;
  for (const m of body.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${body}\n${fence}`;
}

function renderProjectSection(p: ExportProject): string[] {
  const lines: string[] = [];
  lines.push(`## 项目：${oneLine(p.name)}（文件夹 ${p.folder}）`);
  lines.push('');
  const bugs = p.bugs ?? [];
  lines.push(`- 项目 ID：\`${p.id}\``);
  lines.push(`- 任务卡目录：\`${p.cardsFolder}\`（${p.cards.length} 张）`);
  lines.push(`- 开发需求：${p.requirements.length} 条 ｜ 缺陷：${bugs.length} 条 ｜ 命名 DAG：${p.dags.length} 个`);
  lines.push('');

  // ---- requirements
  lines.push(`### 需求（${p.requirements.length} 条）`);
  lines.push('');
  if (!p.requirements.length) {
    lines.push('（本项目暂无开发需求）');
    lines.push('');
  } else {
    for (const r of p.requirements) {
      lines.push(`#### ${r.id} · ${oneLine(r.title)}`);
      lines.push('');
      lines.push(
        `- 状态：${r.statusLabel} ｜ 负责人：${r.owner || '—'} ｜ 任务卡进度：${r.progress.done}/${r.progress.total}（${r.progress.percent}%）`,
      );
      lines.push(`- 创建：${r.createdAt || '—'} ｜ 更新：${r.updatedAt || '—'}`);
      if (r.linkedCardIds.length) lines.push(`- 关联任务卡：${codeList(r.linkedCardIds)}`);
      lines.push(`- 文件：\`${r.filePath}\``);
      lines.push('');
      lines.push(fenceBlock(r.raw || '（空）', 'markdown'));
      lines.push('');
      if (r.dag) {
        lines.push('##### 需求 DAG 编排');
        lines.push('');
        lines.push(`- 文件：\`${r.dag.filePath}\``);
        if (r.dag.edges.length) {
          const edgeText = r.dag.edges
            .map((e) => `\`${e.from} → ${e.to}\`（${EDGE_FAILURE_POLICY_LABELS[e.onFailure] ?? e.onFailure}）`)
            .join('、');
          lines.push(`- 连线：${edgeText}`);
        }
        lines.push('');
        lines.push(fenceBlock(r.dag.yaml, 'yaml'));
        lines.push('');
      }
    }
  }

  // ---- bugs
  lines.push(`### 缺陷（${bugs.length} 条）`);
  lines.push('');
  if (!bugs.length) {
    lines.push('（本项目暂无缺陷）');
    lines.push('');
  } else {
    for (const b of bugs) {
      lines.push(`#### ${b.id} · ${oneLine(b.title)}`);
      lines.push('');
      lines.push(
        `- 状态：${b.statusLabel} ｜ 严重级别：${b.severity} ｜ 修复方式：${b.fixMode} ｜ 负责人：${b.owner || '—'}`,
      );
      lines.push(`- 创建：${b.createdAt || '—'} ｜ 更新：${b.updatedAt || '—'}`);
      if (b.linkedCardIds.length) lines.push(`- 关联修复卡：${codeList(b.linkedCardIds)}`);
      lines.push(`- 文件：\`${b.filePath}\``);
      lines.push('');
      lines.push(fenceBlock(b.raw || '（空）', 'markdown'));
      lines.push('');
    }
  }

  // ---- cards
  lines.push(`### 任务卡（${p.cards.length} 张）`);
  lines.push('');
  if (!p.cards.length) {
    lines.push('（本项目暂无任务卡片）');
    lines.push('');
  } else {
    for (const c of p.cards) {
      lines.push(`#### ${c.id} · ${oneLine(c.title)}`);
      lines.push('');
      lines.push(`- 类型：\`${c.type}\` ｜ 状态：\`${c.status}\` ｜ 风险：\`${c.risk}\` ｜ 规模：\`${c.size}\` ｜ 需求：${c.requirement ? `\`${c.requirement}\`` : '—'}`);
      lines.push(`- 依赖：${codeList(c.dependsOn)} ｜ 写入范围：${codeList(c.writeScope)}`);
      lines.push(`- 文件：\`${c.filePath}\``);
      lines.push('');
      lines.push(fenceBlock(c.raw || '（空）', 'markdown'));
      lines.push('');
    }
  }

  // ---- named DAGs
  if (p.dags.length) {
    lines.push(`### 命名 DAG（${p.dags.length} 个）`);
    lines.push('');
    for (const d of p.dags) {
      lines.push(`#### ${d.id} · ${oneLine(d.name)}`);
      lines.push('');
      lines.push(`- 文件：\`${d.filePath}\``);
      lines.push('');
      lines.push(fenceBlock(d.yaml, 'yaml'));
      lines.push('');
    }
  }

  return lines;
}

export interface WorkspaceExportInput {
  workspaceName: string;
  rootFolder: string;
  exportedAt: string;
  projects: ExportProject[];
}

export interface ProjectExportInput {
  workspaceName: string;
  exportedAt: string;
  project: ExportProject;
}

/** Consolidated Markdown export for every project (requirements, cards, DAGs). */
export function renderWorkspaceMarkdown(input: WorkspaceExportInput): string {
  const { workspaceName, rootFolder, exportedAt, projects } = input;
  const totalCards = projects.reduce((n, p) => n + p.cards.length, 0);
  const totalReqs = projects.reduce((n, p) => n + p.requirements.length, 0);
  const totalBugs = projects.reduce((n, p) => n + (p.bugs?.length ?? 0), 0);
  const totalDags = projects.reduce((n, p) => n + p.dags.length, 0);
  const lines: string[] = [];
  lines.push(`# GateLane 全量导出 · ${oneLine(workspaceName)}`);
  lines.push('');
  lines.push(`> 导出时间：${exportedAt} ｜ 根目录：${rootFolder} ｜ 项目：${projects.length} 个 ｜ 任务卡：${totalCards} 张 ｜ 需求：${totalReqs} 条 ｜ 命名 DAG：${totalDags} 个 ｜ 缺陷：${totalBugs} 条`);
  lines.push('> 本文件包含全部项目的开发需求原文、缺陷单、任务卡片完整 Markdown（含 frontmatter）及 DAG 编排，可用于归档、审阅或迁移。');
  lines.push('');
  lines.push('## 概览');
  lines.push('');
  lines.push('| 项目 | 文件夹 | 任务卡 | 需求 | 命名 DAG | 缺陷 |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const p of projects) {
    lines.push(`| ${cell(p.name)} (\`${p.id}\`) | \`${p.folder}\` | ${p.cards.length} | ${p.requirements.length} | ${p.dags.length} | ${p.bugs?.length ?? 0} |`);
  }
  lines.push('');
  if (!projects.length) {
    lines.push('（当前工作台没有项目）');
    lines.push('');
  }
  projects.forEach((p, i) => {
    if (i > 0) {
      lines.push('---');
      lines.push('');
    }
    lines.push(...renderProjectSection(p));
  });
  return lines.join('\n').replace(/\n+$/, '') + '\n';
}

/** Markdown export for one project (requirements, cards, DAGs). */
export function renderProjectMarkdown(input: ProjectExportInput): string {
  const { workspaceName, exportedAt, project } = input;
  const lines: string[] = [];
  lines.push(`# GateLane 项目导出 · ${oneLine(project.name)}`);
  lines.push('');
  lines.push(`> 导出时间：${exportedAt} ｜ 工作台：${oneLine(workspaceName)} ｜ 项目：\`${project.id}\`（文件夹 ${project.folder}）｜ 任务卡：${project.cards.length} 张 ｜ 需求：${project.requirements.length} 条 ｜ 缺陷：${project.bugs?.length ?? 0} 条 ｜ 命名 DAG：${project.dags.length} 个`);
  lines.push('> 本文件包含该项目的开发需求原文、缺陷单、任务卡片完整 Markdown（含 frontmatter）及 DAG 编排。');
  lines.push('');
  lines.push(...renderProjectSection(project));
  return lines.join('\n').replace(/\n+$/, '') + '\n';
}

/** Normalize a downloaded requirement/card raw markdown to end with a single newline. */
export function normalizeDownloadMarkdown(raw: string): string {
  return String(raw ?? '').replace(/\r\n/g, '\n').replace(/\n+$/, '') + '\n';
}
