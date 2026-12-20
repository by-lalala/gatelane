import fs from 'node:fs/promises';
import path from 'node:path';
import { workspacePaths } from '../workspace';
import { ensureDir, readTextFile, writeFileAtomic } from '../fs/atomic';
import { splitFrontmatter, updateFrontmatterFields } from '../fs/frontmatter';
import { isValidBugId, nextBugId, parseBug, serializeBug, bugFrontmatterData } from '../../core/bug/parse';
import type { Bug, BugFixMode, BugMeta, BugSeverity } from '../../core/bug/model';
import { BUG_FILES, defaultBugContent } from '../../core/bug/model';
import { isoNow } from '../../shared/time';

export function bugDir(root: string, id: string): string {
  return path.join(workspacePaths(root).bugsDir, id);
}

export function bugFilePath(root: string, id: string): string {
  return path.join(bugDir(root, id), BUG_FILES.bug);
}

export async function listBugIds(root: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(workspacePaths(root).bugsDir, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && isValidBugId(e.name))
      .map((e) => e.name)
      .sort();
  } catch (e: any) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
}

export async function loadBug(root: string, id: string): Promise<Bug | null> {
  if (!isValidBugId(id)) return null;
  const file = bugFilePath(root, id);
  const raw = await readTextFile(file);
  if (raw === null) return null;
  try {
    return parseBug(raw, file);
  } catch {
    return null;
  }
}

export async function listBugs(root: string): Promise<Bug[]> {
  const ids = await listBugIds(root);
  const out: Bug[] = [];
  for (const id of ids) {
    const bug = await loadBug(root, id);
    if (bug) out.push(bug);
  }
  return out;
}

export interface CreateBugFilesInput {
  title: string;
  project: string;
  severity?: BugSeverity;
  fixMode?: BugFixMode;
  owner?: string;
  reporter?: string;
  environment?: string;
  affectedVersion?: string;
  requirement?: string | null;
  ddl?: string | null;
  content?: string;
  now?: Date;
}

export async function createBugFiles(root: string, input: CreateBugFilesInput): Promise<Bug> {
  const ids = await listBugIds(root);
  const id = nextBugId(ids);
  const nowIso = isoNow(input.now ?? new Date());
  const meta: BugMeta = {
    id,
    title: input.title,
    project: input.project,
    status: 'new',
    severity: input.severity ?? 'S3',
    fixMode: input.fixMode ?? 'standard',
    owner: input.owner?.trim() || '',
    reporter: input.reporter?.trim() || 'owner',
    environment: input.environment?.trim() || '',
    affectedVersion: input.affectedVersion?.trim() || '',
    fixedVersion: null,
    rootCauseCategory: null,
    rootCause: '',
    reproVerified: false,
    reproCommand: '',
    requirement: input.requirement ?? null,
    branch: null,
    branchMergedAt: null,
    mergeCommit: null,
    acceptedBy: null,
    acceptedAt: null,
    duplicateOf: null,
    closeReason: '',
    linkedCards: [],
    reopenedCount: 0,
    ddl: input.ddl ?? null,
    createdAt: nowIso,
    updatedAt: nowIso,
    closedAt: null,
    confirmedAt: null,
  };
  const content = (input.content ?? defaultBugContent(input.title)).replace(/\r\n/g, '\n');
  const raw = serializeBug(meta, content);
  const dir = bugDir(root, id);
  await ensureDir(dir);
  const file = path.join(dir, BUG_FILES.bug);
  await writeFileAtomic(file, raw);
  return parseBug(raw, file);
}

/**
 * Write a bug back to disk:
 * - frontmatter is patched field-by-field via the yaml Document API (unknown keys/comments preserved);
 * - when `contentChanged` is false the body is kept byte-for-byte;
 * - all writes go through temp-file + atomic rename.
 */
export async function writeBug(root: string, bug: Bug, opts: { contentChanged?: boolean } = {}): Promise<void> {
  let baseRaw = bug.raw;
  if (!baseRaw || !splitFrontmatter(baseRaw)) {
    baseRaw = serializeBug(bug, bug.content);
  } else if (opts.contentChanged) {
    const sp = splitFrontmatter(baseRaw)!;
    const body = bug.content.replace(/\r\n/g, '\n');
    baseRaw = `${sp.headRaw}${body}${body.endsWith('\n') ? '' : '\n'}`;
  }
  const out = updateFrontmatterFields(baseRaw, bugFrontmatterData(bug));
  await ensureDir(path.dirname(bug.filePath));
  await writeFileAtomic(bug.filePath, out);
  bug.raw = out;
}

export function bugDagLayoutFile(root: string, id: string): string {
  return path.join(root, '.gatelane', 'generated', 'board', 'bug-dag-layouts', `${id}.yaml`);
}

export async function readBugDagYaml(root: string, id: string): Promise<string | null> {
  return readTextFile(path.join(bugDir(root, id), BUG_FILES.dag));
}

export async function writeBugDagYaml(root: string, id: string, yaml: string): Promise<string> {
  await ensureDir(bugDir(root, id));
  const file = path.join(bugDir(root, id), BUG_FILES.dag);
  await writeFileAtomic(file, yaml);
  return file;
}
