import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureDir, readTextFile, writeFileAtomic } from '../fs/atomic';
import { SKILL_ID_RE } from '../../core/skills/model';

/** Workspace-level skills live at `.gatelane/skills/<id>/SKILL.md`. */
export function skillsRoot(root: string): string {
  return path.join(path.resolve(root), '.gatelane', 'skills');
}

export function skillDir(root: string, id: string): string {
  return path.join(skillsRoot(root), id);
}

export function skillFile(root: string, id: string): string {
  return path.join(skillDir(root, id), 'SKILL.md');
}

export async function listSkillIds(root: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(skillsRoot(root), { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && SKILL_ID_RE.test(e.name))
      .map((e) => e.name)
      .sort();
  } catch (e: any) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
}

export async function readSkillRaw(root: string, id: string): Promise<string | null> {
  if (!SKILL_ID_RE.test(id)) return null;
  return readTextFile(skillFile(root, id));
}

export async function writeSkillRaw(root: string, id: string, raw: string): Promise<string> {
  await ensureDir(skillDir(root, id));
  const file = skillFile(root, id);
  await writeFileAtomic(file, raw);
  return file;
}

export async function removeSkillDir(root: string, id: string): Promise<void> {
  if (!SKILL_ID_RE.test(id)) return;
  await fs.rm(skillDir(root, id), { recursive: true, force: true });
}
