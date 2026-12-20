import path from 'node:path';
import { readJsonFile, writeJsonAtomic } from '../fs/atomic';

/** Per-requirement scheduled-start runtime state (kept out of events / requirement file). */
export interface DagScheduleState {
  requirementId: string;
  /** Timestamp when the current schedule was anchored (settings saved). */
  anchorAt: string;
  /** Next due fire time (ISO 8601), null when nothing is pending (manual / already started once). */
  nextRunAt: string | null;
  lastRunAt?: string | null;
  lastStatus?: 'started' | 'failed' | 'skipped' | null;
  lastError?: string | null;
  updatedAt: string;
}

export function dagScheduleDir(root: string): string {
  return path.join(path.resolve(root), '.gatelane', 'runtime', 'dag-schedules');
}

export function dagScheduleFile(root: string, id: string): string {
  return path.join(dagScheduleDir(root), `${id}.json`);
}

export async function readDagScheduleState(root: string, id: string): Promise<DagScheduleState | null> {
  const raw = await readJsonFile<DagScheduleState>(dagScheduleFile(root, id)).catch(() => null);
  if (!raw || typeof raw !== 'object') return null;
  return raw;
}

export async function writeDagScheduleState(root: string, id: string, state: DagScheduleState): Promise<void> {
  await writeJsonAtomic(dagScheduleFile(root, id), state);
}
