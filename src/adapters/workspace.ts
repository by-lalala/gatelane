import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { parseWorkspaceConfig, type WorkspaceConfig } from '../core/workspace/schema';
import { finding, type RuleFinding } from '../core/rules/registry';
import { readTextFile } from './fs/atomic';
import { loadProjectConfig } from './fs/project';

export interface ProjectDescriptor {
  id: string;
  name: string;
  /** Absolute project folder (contains `.gatelane/`). */
  dir: string;
  /** POSIX path relative to the workspace root ('.' for the root folder itself). */
  relPath: string;
  isRoot: boolean;
}

export interface WorkspacePaths {
  gatelane: string;
  workspaceFile: string;
  requirementsDir: string;
  bugsDir: string;
  runtimeDir: string;
  runtimeAiDir: string;
  /** Workspace-level Git credentials (password / access token) kept out of config.yaml and exports. */
  gitCredentials: string;
  workspaceEvents: string;
}

export interface WorkspaceDescriptor {
  root: string;
  name: string;
  config: WorkspaceConfig;
  projects: ProjectDescriptor[];
  issues: RuleFinding[];
  hasWorkspaceFile: boolean;
  paths: WorkspacePaths;
}

export function workspacePaths(root: string): WorkspacePaths {
  const g = path.join(path.resolve(root), '.gatelane');
  return {
    gatelane: g,
    workspaceFile: path.join(g, 'workspace.yaml'),
    requirementsDir: path.join(g, 'requirements'),
    bugsDir: path.join(g, 'bugs'),
    runtimeDir: path.join(g, 'runtime'),
    runtimeAiDir: path.join(g, 'runtime', 'ai'),
    gitCredentials: path.join(g, 'runtime', 'git-credentials.json'),
    workspaceEvents: path.join(g, 'metrics', 'events.jsonl'),
  };
}

function normalizeProjectId(raw: string): string {
  const s = raw.trim().replace(/[\\/\s]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'project';
}

/**
 * Discover projects of a workspace:
 * - Without `.gatelane/workspace.yaml`: the root folder itself is the single project (legacy single-repo mode).
 * - With workspace.yaml: explicit `projects` first, then the root itself when `include_self` and it has cards,
 *   then every direct child folder of each `projects_root` that contains a `.gatelane/` directory.
 *   Projects are folder-based: id defaults to the folder name, cards live in `<folder>/.gatelane/cards/`.
 */
export async function loadWorkspace(rootInput: string): Promise<WorkspaceDescriptor> {
  const root = path.resolve(rootInput);
  const paths = workspacePaths(root);
  const raw = await readTextFile(paths.workspaceFile);
  const fallbackName = path.basename(root);
  const parsed = parseWorkspaceConfig(raw, fallbackName);
  const config = parsed.config;
  const issues: RuleFinding[] = [...parsed.issues];
  const hasWorkspaceFile = raw !== null && raw.trim().length > 0;
  const projects: ProjectDescriptor[] = [];
  const usedIds = new Map<string, string>();
  const usedDirs = new Set<string>();

  const addProject = (dir: string, opts: { id?: string; name?: string } = {}): void => {
    const absDir = path.resolve(dir);
    if (usedDirs.has(absDir)) return;
    const baseId = normalizeProjectId(opts.id && opts.id.trim() ? opts.id : path.basename(absDir));
    let id = baseId;
    let n = 2;
    while (usedIds.has(id) && usedIds.get(id) !== absDir) id = `${baseId}-${n++}`;
    usedIds.set(id, absDir);
    usedDirs.add(absDir);
    const rel = path.relative(root, absDir).replace(/\\/g, '/') || '.';
    projects.push({
      id,
      name: (opts.name ?? '').trim() || path.basename(absDir),
      dir: absDir,
      relPath: rel,
      isRoot: absDir === root,
    });
  };

  if (!hasWorkspaceFile) {
    addProject(root);
    return { root, name: fallbackName, config, projects, issues, hasWorkspaceFile, paths };
  }

  // 1. explicit projects
  for (const p of config.projects) {
    const dir = path.resolve(root, p.path);
    if (!fsSync.existsSync(dir)) {
      issues.push(finding('WORKSPACE', 'warn', `projects 中配置的目录不存在：${p.path}`, { target: p.path }));
      continue;
    }
    addProject(dir, { id: p.id || path.basename(dir), name: p.name });
  }

  // 2. workspace root itself as a project when it carries cards
  if (config.includeSelf && fsSync.existsSync(path.join(root, '.gatelane', 'cards'))) {
    addProject(root);
  }

  // 3. direct children of projects_root directories
  const scanRoots = config.projectsRoot.length ? config.projectsRoot : ['.'];
  for (const relRoot of scanRoots) {
    const base = path.resolve(root, relRoot);
    let entries: import('node:fs').Dirent[] = [];
    try {
      entries = await fs.readdir(base, { withFileTypes: true });
    } catch {
      issues.push(finding('WORKSPACE', 'warn', `projects_root 不存在：${relRoot}`, { target: relRoot }));
      continue;
    }
    for (const ent of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!ent.isDirectory()) continue;
      if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'dist') continue;
      const cand = path.join(base, ent.name);
      if (cand === root) continue;
      if (fsSync.existsSync(path.join(cand, '.gatelane'))) addProject(cand);
    }
  }

  // Resolve display names from each project's config (falls back to the folder name)
  for (const p of projects) {
    try {
      const { config: pc } = await loadProjectConfig(p.dir);
      if (pc.project?.name && pc.project.name !== 'project') p.name = pc.project.name;
    } catch {
      // keep folder name when config is invalid
    }
  }
  return { root, name: config.name, config, projects, issues, hasWorkspaceFile, paths };
}

export function findProject(ws: WorkspaceDescriptor, id: string): ProjectDescriptor | undefined {
  return ws.projects.find((p) => p.id === id) ?? ws.projects.find((p) => p.id.toLowerCase() === id.toLowerCase());
}

export function projectDisplayFolder(p: ProjectDescriptor): string {
  return p.relPath === '.' ? path.basename(p.dir) : p.relPath;
}
