export type DdlTone = 'none' | 'ok' | 'soon' | 'today' | 'overdue';

export interface DdlDisplay {
  /** Short status text such as "剩余 5 天" / "今天截止" / "已逾期". */
  label: string;
  tone: DdlTone;
}

/**
 * Client-side display helper for a requirement DDL ("YYYY-MM-DD" or "YYYY-MM-DD HH:mm").
 * Date-only deadlines are treated as end of that local day.
 */
export function ddlDisplay(ddl: string | null | undefined, now: Date = new Date()): DdlDisplay {
  if (!ddl || !ddl.trim()) return { label: '', tone: 'none' };
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/.exec(ddl.trim());
  if (!m) return { label: '', tone: 'ok' };
  const hasTime = m[4] !== undefined;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = hasTime ? Number(m[4]) : 23;
  const minute = hasTime ? Number(m[5]) : 59;
  const due = new Date(year, month - 1, day, hour, minute, hasTime ? 0 : 59, hasTime ? 0 : 999);
  const nowMs = now.getTime();
  if (nowMs > due.getTime()) return { label: '已逾期', tone: 'overdue' };
  const sameDay = now.getFullYear() === year && now.getMonth() === month - 1 && now.getDate() === day;
  if (sameDay) return { label: '今天截止', tone: 'today' };
  const days = Math.ceil((due.getTime() - nowMs) / 86400000);
  if (days <= 1) return { label: '剩余 1 天', tone: 'soon' };
  if (days <= 3) return { label: `剩余 ${days} 天`, tone: 'soon' };
  return { label: `剩余 ${days} 天`, tone: 'ok' };
}
