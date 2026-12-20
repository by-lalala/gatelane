import { finding, type RuleFinding } from '../rules/registry';

export type DagStartMode = 'manual' | 'scheduled';
export type ScheduleKind = 'every-minutes' | 'every-hours' | 'daily' | 'once';

export interface ParsedDagSchedule {
  raw: string;
  kind: ScheduleKind;
  /** For every-minutes / every-hours */
  intervalMs?: number;
  minutes?: number;
  hours?: number;
  /** For daily HH:MM (Asia/Shanghai, +08:00) */
  hour?: number;
  minute?: number;
  /** For once YYYY-MM-DD HH:MM (+08:00) */
  at?: Date;
}

export type ParseDagScheduleResult = { ok: true; schedule: ParsedDagSchedule } | { ok: false; error: string };

/**
 * Supported schedule expressions:
 * - `every 30m` / `every 30min` / `every 2h`
 * - `daily 09:00`
 * - `once 2026-12-21 09:00` (Asia/Shanghai +08:00)
 */
export function parseDagSchedule(rawInput: unknown): ParseDagScheduleResult {
  const raw = String(rawInput ?? '').trim();
  if (!raw) return { ok: false, error: '定时启动需要填写定时表达式（如 every 30m、daily 09:00、once 2026-12-21 09:00）' };
  let m = raw.match(/^every\s+(\d+)\s*(m|min|mins|minute|minutes)$/i);
  if (m) {
    const n = Number(m[1]);
    if (!Number.isInteger(n) || n < 1 || n > 10080) return { ok: false, error: `every 分钟数需在 1–10080 之间：${raw}` };
    return { ok: true, schedule: { raw, kind: 'every-minutes', minutes: n, intervalMs: n * 60000 } };
  }
  m = raw.match(/^every\s+(\d+)\s*(h|hr|hour|hours)$/i);
  if (m) {
    const n = Number(m[1]);
    if (!Number.isInteger(n) || n < 1 || n > 168) return { ok: false, error: `every 小时数需在 1–168 之间：${raw}` };
    return { ok: true, schedule: { raw, kind: 'every-hours', hours: n, intervalMs: n * 3600000 } };
  }
  m = raw.match(/^daily\s+(\d{1,2}):(\d{2})$/i);
  if (m) {
    const hour = Number(m[1]);
    const minute = Number(m[2]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return { ok: false, error: `daily 时间非法（需 HH:MM）：${raw}` };
    return { ok: true, schedule: { raw, kind: 'daily', hour, minute } };
  }
  m = raw.match(/^once\s+(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})$/i);
  if (m) {
    const hour = Number(m[2]);
    const minute = Number(m[3]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return { ok: false, error: `once 时间非法（需 HH:MM）：${raw}` };
    const iso = `${m[1]}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+08:00`;
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return { ok: false, error: `once 日期非法：${raw}` };
    return { ok: true, schedule: { raw, kind: 'once', hour, minute, at } };
  }
  return { ok: false, error: `无法识别的定时表达式：${raw}（支持 every 30m / every 2h / daily 09:00 / once 2026-12-21 09:00）` };
}

/** Next fire time strictly after `from` (for daily every/once semantics). */
export function nextScheduleRunAt(schedule: ParsedDagSchedule, from: Date): Date | null {
  if (schedule.kind === 'every-minutes' || schedule.kind === 'every-hours') {
    const interval = schedule.intervalMs ?? 0;
    if (interval <= 0) return null;
    return new Date(from.getTime() + interval);
  }
  if (schedule.kind === 'daily') {
    const hour = schedule.hour ?? 0;
    const minute = schedule.minute ?? 0;
    // Compute "today" in Asia/Shanghai (+08:00 fixed offset) via UTC shifts.
    const shifted = new Date(from.getTime() + 8 * 3600000);
    let target = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(), hour, minute, 0) - 8 * 3600000;
    if (target <= from.getTime()) target += 24 * 3600000;
    return new Date(target);
  }
  if (schedule.kind === 'once') return schedule.at ?? null;
  return null;
}

export function describeDagSchedule(raw: unknown): string {
  const p = parseDagSchedule(raw);
  if (!p.ok) return String(raw ?? '');
  const s = p.schedule;
  if (s.kind === 'every-minutes') return `每 ${s.minutes} 分钟`;
  if (s.kind === 'every-hours') return `每 ${s.hours} 小时`;
  if (s.kind === 'daily') return `每天 ${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}`;
  if (s.kind === 'once' && s.at) return `一次 · ${s.raw.replace(/^once\s+/i, '')}`;
  return s.raw;
}

export interface DagSettingsValidation {
  ok: boolean;
  issues: RuleFinding[];
  startMode: DagStartMode;
  schedule: string;
  tokenQuota: number;
  parsedSchedule: ParsedDagSchedule | null;
}

/** Pure validation/normalization of requirement DAG execution settings. */
export function validateDagSettings(startModeRaw: unknown, scheduleRaw: unknown, tokenQuotaRaw: unknown): DagSettingsValidation {
  const issues: RuleFinding[] = [];
  const rawMode = String(startModeRaw ?? 'manual').trim();
  let startMode: DagStartMode = 'manual';
  if (rawMode === 'manual' || rawMode === 'scheduled') startMode = rawMode;
  else issues.push(finding('SCHEDULE', 'error', `启动方式非法：${rawMode}（可选 manual / scheduled）`, { hint: '选择「手动启动」或「定时启动」' }));

  const schedule = String(scheduleRaw ?? '').trim();
  let parsedSchedule: ParsedDagSchedule | null = null;
  if (startMode === 'scheduled') {
    const p = parseDagSchedule(schedule);
    if (!p.ok) issues.push(finding('SCHEDULE', 'error', p.error, { hint: '示例：every 30m / every 2h / daily 09:00 / once 2026-12-21 09:00' }));
    else parsedSchedule = p.schedule;
  } else if (schedule) {
    // keep stored text but validate only when scheduled; harmless
    const p = parseDagSchedule(schedule);
    if (p.ok) parsedSchedule = p.schedule;
  }

  const tokenQuota = tokenQuotaRaw === undefined || tokenQuotaRaw === null || tokenQuotaRaw === '' ? 0 : Number(tokenQuotaRaw);
  const quotaValid = Number.isFinite(tokenQuota) && tokenQuota >= 0 && Math.floor(tokenQuota) === tokenQuota;
  if (!quotaValid) {
    issues.push(finding('QUOTA', 'error', `整条 DAG Token 限额必须是非负整数（当前：${String(tokenQuotaRaw)}）`, { hint: '0 表示不限额' }));
  }
  return {
    ok: !issues.some((i) => i.level === 'error'),
    issues,
    startMode,
    schedule,
    tokenQuota: quotaValid ? tokenQuota : 0,
    parsedSchedule,
  };
}
