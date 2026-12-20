import fs from 'node:fs/promises';
import path from 'node:path';
import { workspacePaths } from '../workspace';
import { ensureDir, readJsonFile, readTextFile, writeFileAtomic, writeJsonAtomic } from '../fs/atomic';
import { nextRequirementId, parseRequirement, serializeRequirement, isValidRequirementId } from '../../core/requirement/parse';
import type { Requirement, RequirementMeta } from '../../core/requirement/model';
import { REQUIREMENT_FILES } from '../../core/requirement/model';
import { isoNow } from '../../shared/time';

export function requirementDir(root: string, id: string): string {
  return path.join(workspacePaths(root).requirementsDir, id);
}

export function requirementFilePath(root: string, id: string): string {
  return path.join(requirementDir(root, id), REQUIREMENT_FILES.requirement);
}

export async function listRequirementIds(root: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(workspacePaths(root).requirementsDir, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && isValidRequirementId(e.name))
      .map((e) => e.name)
      .sort();
  } catch (e: any) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
}

export async function loadRequirement(root: string, id: string): Promise<Requirement | null> {
  if (!isValidRequirementId(id)) return null;
  const file = requirementFilePath(root, id);
  const raw = await readTextFile(file);
  if (raw === null) return null;
  try {
    return parseRequirement(raw, file);
  } catch {
    return null;
  }
}

export async function listRequirements(root: string): Promise<Requirement[]> {
  const ids = await listRequirementIds(root);
  const out: Requirement[] = [];
  for (const id of ids) {
    const req = await loadRequirement(root, id);
    if (req) out.push(req);
  }
  return out;
}

export interface CreateRequirementFilesInput {
  title: string;
  project: string;
  owner?: string;
  content: string;
  sourceName?: string | null;
  now?: Date;
}

export async function createRequirementFiles(root: string, input: CreateRequirementFilesInput): Promise<Requirement> {
  const ids = await listRequirementIds(root);
  const id = nextRequirementId(ids);
  const nowIso = isoNow(input.now ?? new Date());
  const meta: RequirementMeta = {
    id,
    title: input.title,
    project: input.project,
    status: 'draft',
    owner: input.owner || 'owner',
    sourceName: input.sourceName ?? null,
    createdAt: nowIso,
    updatedAt: nowIso,
    aiState: 'none',
  };
  const raw = serializeRequirement(meta, input.content ?? '');
  const dir = requirementDir(root, id);
  await ensureDir(dir);
  const file = path.join(dir, REQUIREMENT_FILES.requirement);
  await writeFileAtomic(file, raw);
  await writeFileAtomic(path.join(dir, REQUIREMENT_FILES.original), (input.content ?? '').replace(/\r\n/g, '\n').trimEnd() + '\n');
  return parseRequirement(raw, file);
}

export async function writeRequirement(root: string, req: Requirement): Promise<void> {
  await writeFileAtomic(req.filePath, serializeRequirement(req, req.content));
}

export async function readOriginal(root: string, id: string): Promise<string | null> {
  return readTextFile(path.join(requirementDir(root, id), REQUIREMENT_FILES.original));
}

export async function writeSplitPacket(root: string, id: string, markdown: string): Promise<string> {
  const file = path.join(requirementDir(root, id), REQUIREMENT_FILES.splitPacket);
  await writeFileAtomic(file, markdown);
  return file;
}

export async function readSplitPacket(root: string, id: string): Promise<string | null> {
  return readTextFile(path.join(requirementDir(root, id), REQUIREMENT_FILES.splitPacket));
}

export async function writeSplitResult(root: string, id: string, markdown: string): Promise<string> {
  const file = path.join(requirementDir(root, id), REQUIREMENT_FILES.splitResult);
  await writeFileAtomic(file, markdown);
  return file;
}

export async function readSplitResult(root: string, id: string): Promise<string | null> {
  return readTextFile(path.join(requirementDir(root, id), REQUIREMENT_FILES.splitResult));
}

export async function readRequirementDagYaml(root: string, id: string): Promise<string | null> {
  return readTextFile(path.join(requirementDir(root, id), REQUIREMENT_FILES.dag));
}

export async function writeRequirementDagYaml(root: string, id: string, yaml: string): Promise<string> {
  await ensureDir(requirementDir(root, id));
  const file = path.join(requirementDir(root, id), REQUIREMENT_FILES.dag);
  await writeFileAtomic(file, yaml);
  return file;
}

export function requirementDagLayoutFile(root: string, id: string): string {
  return path.join(root, '.gatelane', 'generated', 'board', 'req-dag-layouts', `${id}.yaml`);
}

export async function readRequirementDagLayout(root: string, id: string): Promise<string | null> {
  return readTextFile(requirementDagLayoutFile(root, id));
}

export async function writeRequirementDagLayout(root: string, id: string, raw: string): Promise<void> {
  const file = requirementDagLayoutFile(root, id);
  await ensureDir(path.dirname(file));
  await writeFileAtomic(file, raw);
}

export interface AiRuntimeFile {
  state: 'running' | 'done' | 'failed';
  startedAt: string;
  finishedAt?: string;
  optimizer?: string;
  error?: string;
}

export function aiRuntimeFile(root: string, id: string): string {
  return path.join(workspacePaths(root).runtimeAiDir, `${id}.json`);
}

export async function writeAiRuntime(root: string, id: string, rt: AiRuntimeFile): Promise<void> {
  await writeJsonAtomic(aiRuntimeFile(root, id), rt);
}

export async function readAiRuntime(root: string, id: string): Promise<AiRuntimeFile | null> {
  return readJsonFile<AiRuntimeFile>(aiRuntimeFile(root, id));
}
