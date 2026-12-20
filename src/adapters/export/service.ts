import path from 'node:path';
import { readTextFile } from '../fs/atomic';
import { loadRawCards } from '../fs/project';
import { findProject, loadWorkspace, projectDisplayFolder, type ProjectDescriptor, type WorkspaceDescriptor } from '../workspace';
import * as reqStore from '../requirement/store';
import * as bugStore from '../bug/store';
import * as dagStore from '../dag/store';
import { BUG_STATUS_LABELS } from '../../core/bug/model';
import { parseCard } from '../../core/card/parse';
import {
  REQUIREMENT_STATUS_LABELS,
  type Requirement,
} from '../../core/requirement/model';
import { computeRequirementProgress, effectiveStatus } from '../../core/requirement/status';
import { parseRequirementDag } from '../../core/requirement/dag';
import {
  normalizeDownloadMarkdown,
  renderProjectMarkdown,
  renderWorkspaceMarkdown,
  type ExportBug,
  type ExportCard,
  type ExportDagFile,
  type ExportProject,
  type ExportRequirement,
} from '../../core/export/markdown';
import { GatelaneError } from '../../shared/errors';
import { isoNow } from '../../shared/time';

export interface ExportDownload {
  filename: string;
  markdown: string;
}

function relPosix(root: string, abs: string): string {
  return path.relative(root, abs).replace(/\\/g, '/');
}

function stampForFilename(iso: string): string {
  // 2026-12-20T13:05:00+08:00 -> 20261220-1305
  const date = iso.slice(0, 10).replace(/-/g, '');
  const time = iso.slice(11, 16).replace(':', '');
  return `${date}-${time}`;
}

async function buildProjectExportData(root: string, project: ProjectDescriptor): Promise<ExportProject> {
  const folder = projectDisplayFolder(project);
  const rawCards = await loadRawCards(project.dir);
  const parsedCards = rawCards.map((r) => ({ ...r, card: parseCard(r.raw, r.filePath).card }));

  const cards: ExportCard[] = parsedCards
    .map((r) => ({
      id: r.card.id,
      title: r.card.title,
      type: r.card.type,
      status: r.card.status,
      risk: r.card.risk,
      size: r.card.size,
      requirement: r.card.requirement ?? null,
      dependsOn: [...r.card.dependsOn],
      writeScope: [...r.card.writeScope],
      filePath: relPosix(root, r.filePath),
      raw: r.raw,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const allReqs = (await reqStore.listRequirements(root))
    .filter((r) => r.project === project.id)
    .sort((a, b) => a.id.localeCompare(b.id));

  const requirements: ExportRequirement[] = [];
  for (const req of allReqs) {
    const raw = (await readTextFile(reqStore.requirementFilePath(root, req.id))) ?? '';
    const linked = parsedCards.filter((r) => r.card.requirement === req.id).map((r) => r.card);
    const status = effectiveStatus(req, linked.map((c) => ({ status: c.status })));
    const progress = computeRequirementProgress(linked.map((c) => ({ status: c.status })));
    let dag: ExportRequirement['dag'] = null;
    const rawDag = await reqStore.readRequirementDagYaml(root, req.id);
    if (rawDag && rawDag.trim()) {
      const parsed = parseRequirementDag(rawDag);
      dag = {
        filePath: `.gatelane/requirements/${req.id}/dag.yaml`,
        yaml: rawDag,
        edges: parsed.ok ? parsed.dag.edges : [],
      };
    }
    requirements.push({
      id: req.id,
      title: req.title,
      statusLabel: REQUIREMENT_STATUS_LABELS[status],
      owner: req.owner,
      createdAt: req.createdAt,
      updatedAt: req.updatedAt,
      filePath: `.gatelane/requirements/${req.id}/requirement.md`,
      raw,
      progress,
      linkedCardIds: linked.map((c) => c.id).sort(),
      dag,
    });
  }

  const loadedDags = await dagStore.loadDags(project.dir);
  const dags: ExportDagFile[] = [];
  for (const d of [...loadedDags.dags].sort((a, b) => a.id.localeCompare(b.id))) {
    const yaml = (await readTextFile(dagStore.dagFile(project.dir, d.id)).catch(() => null)) ?? '';
    dags.push({
      id: d.id,
      name: d.name,
      filePath: relPosix(root, dagStore.dagFile(project.dir, d.id)),
      yaml,
    });
  }

  const projectBugs = (await bugStore.listBugs(root).catch(() => []))
    .filter((b) => b.project === project.id)
    .sort((a, b) => a.id.localeCompare(b.id));
  const bugs: ExportBug[] = projectBugs.map((b) => ({
    id: b.id,
    title: b.title,
    statusLabel: BUG_STATUS_LABELS[b.status] ?? b.status,
    severity: b.severity,
    fixMode: b.fixMode,
    owner: b.owner,
    project: b.project,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
    filePath: relPosix(root, b.filePath),
    raw: b.raw,
    linkedCardIds: parsedCards
      .filter((r) => String(r.card.bug ?? '') === b.id)
      .map((r) => r.card.id)
      .sort(),
  }));

  return {
    id: project.id,
    name: project.name,
    folder,
    cardsFolder: `${folder}/.gatelane/cards`,
    requirements,
    cards,
    dags,
    bugs,
  };
}

export async function buildWorkspaceExport(root: string, opts: { now?: Date } = {}): Promise<ExportDownload> {
  const ws: WorkspaceDescriptor = await loadWorkspace(root);
  const now = opts.now ?? new Date();
  const exportedAt = isoNow(now);
  const projects: ExportProject[] = [];
  for (const project of ws.projects) {
    projects.push(await buildProjectExportData(root, project));
  }
  const markdown = renderWorkspaceMarkdown({
    workspaceName: ws.name,
    rootFolder: path.basename(ws.root),
    exportedAt,
    projects,
  });
  return { filename: `gatelane-all-export-${stampForFilename(exportedAt)}.md`, markdown };
}

export async function buildProjectExport(root: string, projectId: string, opts: { now?: Date } = {}): Promise<ExportDownload> {
  const ws = await loadWorkspace(root);
  const project = findProject(ws, projectId);
  if (!project) throw new GatelaneError('NOT_FOUND', `项目不存在：${projectId}`);
  const now = opts.now ?? new Date();
  const exportedAt = isoNow(now);
  const data = await buildProjectExportData(root, project);
  const markdown = renderProjectMarkdown({ workspaceName: ws.name, exportedAt, project: data });
  return { filename: `${project.id}-export-${stampForFilename(exportedAt)}.md`, markdown };
}

/** Download one requirement as its raw requirement.md (frontmatter + body). */
export async function buildRequirementExport(root: string, id: string): Promise<ExportDownload> {
  const req: Requirement | null = await reqStore.loadRequirement(root, id);
  if (!req) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`);
  const raw = await readTextFile(reqStore.requirementFilePath(root, id));
  if (raw === null) throw new GatelaneError('NOT_FOUND', `需求文件不存在：${id}`);
  return { filename: `${req.id}.md`, markdown: normalizeDownloadMarkdown(raw) };
}

/** Download one bug as markdown: bug.md (frontmatter + body) plus its linked fix cards list. */
export async function buildBugExport(root: string, id: string): Promise<ExportDownload> {
  const bug = await bugStore.loadBug(root, id);
  if (!bug) throw new GatelaneError('NOT_FOUND', `缺陷不存在：${id}`);
  const raw = await readTextFile(bug.filePath);
  if (raw === null) throw new GatelaneError('NOT_FOUND', `缺陷文件不存在：${id}`);
  const base = normalizeDownloadMarkdown(raw);
  const ws = await loadWorkspace(root);
  const project = findProject(ws, bug.project);
  let linked: string[] = [];
  if (project) {
    const rawCards = await loadRawCards(project.dir);
    linked = rawCards
      .map((r) => parseCard(r.raw, r.filePath).card)
      .filter((c) => String(c.bug ?? '') === bug.id)
      .map((c) => `- \`${c.id}\` · ${c.title}（${c.status}）`)
      .sort();
  }
  const lines = [base.trimEnd(), '', '---', '', '## 关联修复任务卡', '', ...(linked.length ? linked : ['（暂无关联修复卡）']), ''];
  return { filename: `${bug.id}.md`, markdown: lines.join('\n') };
}

/** Download one task card as its raw `<id>-<slug>.md` file (frontmatter + body). */
export async function buildCardExport(root: string, projectId: string | null, cardId: string): Promise<ExportDownload> {
  const ws = await loadWorkspace(root);
  let project: ProjectDescriptor | undefined;
  if (projectId === null || projectId === undefined) {
    project = ws.projects.find((p) => p.dir === ws.root) ?? ws.projects[0];
  } else {
    project = findProject(ws, projectId);
  }
  if (!project) throw new GatelaneError('NOT_FOUND', `项目不存在：${projectId ?? '(default)'}`);
  const rawCards = await loadRawCards(project.dir);
  for (const r of rawCards) {
    const parsed = parseCard(r.raw, r.filePath).card;
    if (parsed.id === cardId) {
      return { filename: r.fileName, markdown: normalizeDownloadMarkdown(r.raw) };
    }
  }
  throw new GatelaneError('NOT_FOUND', `卡片不存在：${cardId}`);
}
