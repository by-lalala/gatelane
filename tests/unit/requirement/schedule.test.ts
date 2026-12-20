import { describe, expect, it } from 'vitest';
import {
  describeDagSchedule,
  nextScheduleRunAt,
  parseDagSchedule,
  validateDagSettings,
} from '../../../src/core/requirement/schedule';

describe('requirement DAG schedule expressions', () => {
  it('parses every Nm / every Nh expressions and rejects out-of-range values', () => {
    const m = parseDagSchedule('every 30m');
    expect(m.ok).toBe(true);
    if (m.ok) {
      expect(m.schedule.kind).toBe('every-minutes');
      expect(m.schedule.minutes).toBe(30);
      expect(m.schedule.intervalMs).toBe(30 * 60000);
    }
    expect(parseDagSchedule('every 2min').ok).toBe(true);
    const h = parseDagSchedule('every 2h');
    expect(h.ok).toBe(true);
    if (h.ok) {
      expect(h.schedule.kind).toBe('every-hours');
      expect(h.schedule.intervalMs).toBe(2 * 3600000);
    }
    expect(parseDagSchedule('every 0m').ok).toBe(false);
    expect(parseDagSchedule('every 10081m').ok).toBe(false);
    expect(parseDagSchedule('every 169h').ok).toBe(false);
    expect(parseDagSchedule('').ok).toBe(false);
    expect(parseDagSchedule('cron * * * *').ok).toBe(false);
  });

  it('parses daily HH:MM and once YYYY-MM-DD HH:MM in Asia/Shanghai (+08:00)', () => {
    const daily = parseDagSchedule('daily 09:30');
    expect(daily.ok).toBe(true);
    if (daily.ok) {
      expect(daily.schedule.kind).toBe('daily');
      expect(daily.schedule.hour).toBe(9);
      expect(daily.schedule.minute).toBe(30);
    }
    expect(parseDagSchedule('daily 24:00').ok).toBe(false);

    const once = parseDagSchedule('once 2026-12-21 09:00');
    expect(once.ok).toBe(true);
    if (once.ok) {
      expect(once.schedule.kind).toBe('once');
      expect(once.schedule.at?.toISOString()).toBe('2026-12-21T01:00:00.000Z');
    }
    expect(parseDagSchedule('once 2026-13-40 09:00').ok).toBe(false);
  });

  it('nextScheduleRunAt computes every / daily / once fire times', () => {
    const from = new Date('2026-12-20T02:00:00.000Z'); // 10:00 +08:00
    const every = parseDagSchedule('every 15m');
    expect(every.ok).toBe(true);
    if (every.ok) expect(nextScheduleRunAt(every.schedule, from)?.toISOString()).toBe('2026-12-20T02:15:00.000Z');

    const daily = parseDagSchedule('daily 09:00');
    expect(daily.ok).toBe(true);
    if (daily.ok) {
      // 10:00 already passed 09:00 today → tomorrow 09:00 +08:00 = 01:00Z next day
      expect(nextScheduleRunAt(daily.schedule, from)?.toISOString()).toBe('2026-12-21T01:00:00.000Z');
    }
    const dailyLater = parseDagSchedule('daily 18:00');
    if (dailyLater.ok) {
      expect(nextScheduleRunAt(dailyLater.schedule, from)?.toISOString()).toBe('2026-12-20T10:00:00.000Z');
    }
    const once = parseDagSchedule('once 2026-12-21 09:00');
    if (once.ok) expect(nextScheduleRunAt(once.schedule, from)?.toISOString()).toBe('2026-12-21T01:00:00.000Z');
  });

  it('describeDagSchedule returns human-readable labels', () => {
    expect(describeDagSchedule('every 30m')).toBe('每 30 分钟');
    expect(describeDagSchedule('every 2h')).toBe('每 2 小时');
    expect(describeDagSchedule('daily 09:00')).toBe('每天 09:00');
    expect(describeDagSchedule('once 2026-12-21 09:00')).toContain('2026-12-21 09:00');
    expect(describeDagSchedule('weird')).toBe('weird');
  });

  it('validateDagSettings normalizes manual/scheduled modes, schedule and quota', () => {
    const manual = validateDagSettings('manual', '', 0);
    expect(manual.ok).toBe(true);
    expect(manual.startMode).toBe('manual');
    expect(manual.tokenQuota).toBe(0);
    expect(manual.parsedSchedule).toBeNull();

    const scheduled = validateDagSettings('scheduled', 'every 30m', '120000');
    expect(scheduled.ok).toBe(true);
    expect(scheduled.startMode).toBe('scheduled');
    expect(scheduled.schedule).toBe('every 30m');
    expect(scheduled.tokenQuota).toBe(120000);
    expect(scheduled.parsedSchedule?.kind).toBe('every-minutes');

    const badMode = validateDagSettings('cron', '', 0);
    expect(badMode.ok).toBe(false);
    expect(badMode.issues.some((i) => i.rule === 'SCHEDULE')).toBe(true);

    const badSchedule = validateDagSettings('scheduled', 'tomorrow', 0);
    expect(badSchedule.ok).toBe(false);
    expect(badSchedule.issues.some((i) => i.rule === 'SCHEDULE')).toBe(true);

    const badQuota = validateDagSettings('manual', '', -5);
    expect(badQuota.ok).toBe(false);
    expect(badQuota.issues.some((i) => i.rule === 'QUOTA')).toBe(true);
    expect(validateDagSettings('manual', '', 1.5).ok).toBe(false);
  });
});
