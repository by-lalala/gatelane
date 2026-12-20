import fs from 'node:fs/promises';
import path from 'node:path';
import { workspacePaths } from '../workspace';
import { ensureDir, readJsonFile, writeJsonAtomic } from '../fs/atomic';
import { isoNow } from '../../shared/time';

export interface ProjectGitCredential {
  secret: string;
  updatedAt: string;
}

interface GitCredentialsFile {
  version: 1;
  projects: Record<string, ProjectGitCredential>;
}

async function readFile(root: string): Promise<GitCredentialsFile> {
  const raw = await readJsonFile<Partial<GitCredentialsFile>>(workspacePaths(root).gitCredentials);
  if (!raw || typeof raw !== 'object' || !raw.projects || typeof raw.projects !== 'object') {
    return { version: 1, projects: {} };
  }
  const projects: Record<string, ProjectGitCredential> = {};
  for (const [k, v] of Object.entries(raw.projects)) {
    if (v && typeof v === 'object' && typeof (v as any).secret === 'string' && (v as any).secret) {
      projects[k] = { secret: String((v as any).secret), updatedAt: String((v as any).updatedAt ?? '') };
    }
  }
  return { version: 1, projects };
}

async function writeFile(root: string, file: GitCredentialsFile): Promise<void> {
  const filePath = workspacePaths(root).gitCredentials;
  await ensureDir(path.dirname(filePath));
  await writeJsonAtomic(filePath, file);
  try {
    await fs.chmod(filePath, 0o600);
  } catch {
    // best-effort permission tightening (ignored on Windows)
  }
}

export async function readProjectGitCredential(root: string, projectId: string): Promise<ProjectGitCredential | null> {
  const file = await readFile(root);
  return file.projects[projectId] ?? null;
}

export async function saveProjectGitCredential(root: string, projectId: string, secret: string): Promise<ProjectGitCredential> {
  const file = await readFile(root);
  const record: ProjectGitCredential = { secret, updatedAt: isoNow() };
  file.projects[projectId] = record;
  await writeFile(root, file);
  return record;
}

export async function clearProjectGitCredential(root: string, projectId: string): Promise<void> {
  const file = await readFile(root);
  if (!(projectId in file.projects)) return;
  delete file.projects[projectId];
  await writeFile(root, file);
}
