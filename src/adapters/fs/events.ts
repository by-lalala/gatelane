import fs from 'node:fs/promises';
import path from 'node:path';
import type { GatelaneEvent } from '../../core/model/event';
import { isoNow } from '../../shared/time';

export function serializeEvent(evt: GatelaneEvent): string {
  return JSON.stringify(evt) + '\n';
}

export function parseEvents(raw: string): { events: GatelaneEvent[]; errors: { line: number; message: string }[] } {
  const events: GatelaneEvent[] = [];
  const errors: { line: number; message: string }[] = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const obj = JSON.parse(line);
      if (!obj || typeof obj !== 'object' || typeof obj.event !== 'string') {
        errors.push({ line: i + 1, message: '缺少 event 字段' });
        continue;
      }
      events.push({
        ts: String(obj.ts ?? ''),
        event: obj.event,
        card: obj.card ?? null,
        data: obj.data ?? {},
      });
    } catch (e: any) {
      errors.push({ line: i + 1, message: e?.message ?? String(e) });
    }
  }
  return { events, errors };
}

export function makeEvent(
  event: string,
  data: Record<string, unknown> = {},
  card?: string | null,
  now: Date = new Date(),
): GatelaneEvent {
  return { ts: isoNow(now), event, card: card ?? null, data };
}

export async function appendEvent(file: string, evt: GatelaneEvent): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, serializeEvent(evt), 'utf8');
}

export async function readEvents(file: string): Promise<GatelaneEvent[]> {
  try {
    const raw = await fs.readFile(file, 'utf8');
    return parseEvents(raw).events;
  } catch (e: any) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
}
