import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureDir, writeFileAtomic, readTextFile } from '../fs/atomic';
import { parseDagEntity, serializeDagEntity, type DagEntity } from '../../core/dag/entity';
import { parseLayout, serializeLayout, isValidLayoutPayload } from '../../core/board/layout';

export function dagsDir(projectDir: string): string {
  return path.join(projectDir, '.gatelane', 'dags');
}

export function dagFile(projectDir: string, id: string): string {
  return path.join(dagsDir(projectDir), `${id}.yaml`);
}

export function dagLayoutFile(projectDir: string, id: string): string {
  return path.join(projectDir, '.gatelane', 'generated', 'board', 'dag-layouts', `${id}.yaml`);
}

export async function listDagFiles(projectDir: string): Promise<string[]> {
  try {
    const names = await fs.readdir(dagsDir(projectDir));
    return names.filter((n) => n.endsWith('.yaml') || n.endsWith('.yml')).sort();
  } catch (e: any) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
}

export async function loadDags(projectDir: string): Promise<{ dags: DagEntity[]; errors: { file: string; error: string }[] }> {
  const names = await listDagFiles(projectDir);
  const dags: DagEntity[] = [];
  const errors: { file: string; error: string }[] = [];
  for (const name of names) {
    const file = path.join(dagsDir(projectDir), name);
    const raw = await readTextFile(file);
    if (raw === null) continue;
    const parsed = parseDagEntity(raw);
    if (parsed.ok) dags.push(parsed.dag);
    else errors.push({ file: `.gatelane/dags/${name}`, error: parsed.error });
  }
  // Stable order: newest updated first, then id
  dags.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.id.localeCompare(b.id));
  return { dags, errors };
}

export async function loadDag(projectDir: string, id: string): Promise<DagEntity | null> {
  const raw = await readTextFile(dagFile(projectDir, id));
  if (raw === null) return null;
  const parsed = parseDagEntity(raw);
  if (!parsed.ok) return null;
  return parsed.dag;
}

export async function writeDag(projectDir: string, dag: DagEntity): Promise<void> {
  await ensureDir(dagsDir(projectDir));
  await writeFileAtomic(dagFile(projectDir, dag.id), serializeDagEntity(dag));
}

export async function removeDag(projectDir: string, id: string): Promise<boolean> {
  try {
    await fs.unlink(dagFile(projectDir, id));
    return true;
  } catch (e: any) {
    if (e?.code === 'ENOENT') return false;
    throw e;
  }
}

export async function readDagLayout(projectDir: string, id: string): Promise<ReturnType<typeof parseLayout>> {
  const raw = await readTextFile(dagLayoutFile(projectDir, id)).catch(() => null);
  return parseLayout(raw);
}

export async function writeDagLayout(projectDir: string, id: string, body: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isValidLayoutPayload(body)) {
    return { ok: false, error: '需要 { positions: Record<id,{x,y}>, viewport?: {x,y,zoom} }' };
  }
  const file = dagLayoutFile(projectDir, id);
  const existingRaw = await readTextFile(file).catch(() => null);
  const existing = parseLayout(existingRaw);
  const merged = {
    version: 1,
    viewport: (body as any).viewport ?? existing.viewport,
    positions: { ...existing.positions, ...(body as any).positions },
  };
  await ensureDir(path.dirname(file));
  await writeFileAtomic(file, serializeLayout(merged));
  return { ok: true };
}

export async function removeDagLayout(projectDir: string, id: string): Promise<void> {
  try {
    await fs.unlink(dagLayoutFile(projectDir, id));
  } catch {
    // ignore
  }
}
