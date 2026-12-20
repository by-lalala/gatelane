import { GatelaneError } from '../../shared/errors';

/**
 * Normalize a manually entered deadline (DDL): '' / null clears it;
 * accepts YYYY-MM-DD or YYYY-MM-DD HH:mm (also T separator) and validates the calendar date.
 * Shared by requirements and bugs.
 */
export function normalizeDeadline(input: unknown): string | null {
  if (input === null || input === undefined) return null;
  const raw = String(input).trim();
  if (!raw) return null;
  const hint = '请使用 YYYY-MM-DD 或 YYYY-MM-DD HH:mm，例如 2026-12-31 或 2026-12-31 18:00';
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/.exec(raw);
  if (!m) throw new GatelaneError('VALIDATION', `DDL 格式无效：${raw}`, hint);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hasTime = m[4] !== undefined;
  const hour = hasTime ? Number(m[4]) : 0;
  const minute = hasTime ? Number(m[5]) : 0;
  const dt = new Date(year, month - 1, day);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day
  ) {
    throw new GatelaneError('VALIDATION', `DDL 不是有效日期/时间：${raw}`, hint);
  }
  return hasTime ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : `${m[1]}-${m[2]}-${m[3]}`;
}
