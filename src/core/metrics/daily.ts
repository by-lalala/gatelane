import type { GatelaneEvent } from '../model/event';

/** One calendar day of execution activity aggregated from workspace + project events. */
export interface DailyExecutionPoint {
  /** Local calendar day, YYYY-MM-DD. */
  date: string;
  /** All recorded events in the day. */
  events: number;
  /** Task card status transitions (`card_status`). */
  cardMoves: number;
  /** Task card transitions into `done`. */
  cardsDone: number;
  /** Requirements created / started / completed. */
  requirementsCreated: number;
  requirementsStarted: number;
  requirementsCompleted: number;
  /** Bugs created / verified / closed / reopened. */
  bugsCreated: number;
  bugsVerified: number;
  bugsClosed: number;
  bugsReopened: number;
  /** Dispatches / verify runs / human verifications / gate runs. */
  dispatches: number;
  verifies: number;
  humanVerifications: number;
  gates: number;
  gatesPassed: number;
  /** Agent report activity and the token delta reported along with state changes. */
  agentActivities: number;
  tokens: number;
}

/** Build the last `days` calendar day keys ending at `endDate` (YYYY-MM-DD), oldest first. */
export function recentDateKeys(endDate: string, days: number): string[] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endDate);
  const base = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : Date.UTC(1970, 0, 1);
  const n = Math.max(1, Math.floor(days));
  const keys: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    keys.push(new Date(base - i * 86400000).toISOString().slice(0, 10));
  }
  return keys;
}

/** Extract the calendar day (YYYY-MM-DD) from an ISO timestamp string. */
export function eventDayKey(ts: string | null | undefined): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(ts ?? ''));
  return m ? m[1] : null;
}

/**
 * Aggregate raw events into continuous per-day execution points (zero-filled),
 * oldest first, for the `days` ending at `endDate` (YYYY-MM-DD, local date of the caller).
 */
export function aggregateDailyExecution(events: GatelaneEvent[], days: number, endDate: string): DailyExecutionPoint[] {
  const keys = recentDateKeys(endDate, days);
  const buckets = new Map<string, DailyExecutionPoint>();
  for (const date of keys) {
    buckets.set(date, {
      date,
      events: 0,
      cardMoves: 0,
      cardsDone: 0,
      requirementsCreated: 0,
      requirementsStarted: 0,
      requirementsCompleted: 0,
      bugsCreated: 0,
      bugsVerified: 0,
      bugsClosed: 0,
      bugsReopened: 0,
      dispatches: 0,
      verifies: 0,
      humanVerifications: 0,
      gates: 0,
      gatesPassed: 0,
      agentActivities: 0,
      tokens: 0,
    });
  }
  for (const ev of events) {
    const key = eventDayKey(ev?.ts);
    if (!key) continue;
    const p = buckets.get(key);
    if (!p) continue;
    p.events++;
    const data = ev.data && typeof ev.data === 'object' ? ev.data : {};
    switch (ev.event) {
      case 'card_status':
        p.cardMoves++;
        if (String(data.to ?? '') === 'done') p.cardsDone++;
        break;
      case 'requirement_created':
        p.requirementsCreated++;
        break;
      case 'requirement_started':
        p.requirementsStarted++;
        break;
      case 'requirement_completed':
        p.requirementsCompleted++;
        break;
      case 'bug_created':
        p.bugsCreated++;
        break;
      case 'bug_verify_submitted':
        p.bugsVerified++;
        break;
      case 'bug_closed':
        p.bugsClosed++;
        break;
      case 'bug_reopened':
        p.bugsReopened++;
        break;
      case 'dispatched':
        p.dispatches++;
        break;
      case 'verified':
        p.verifies++;
        break;
      case 'card_human_verified':
        p.humanVerifications++;
        break;
      case 'gate_run':
        p.gates++;
        if (data.passed === true) p.gatesPassed++;
        break;
      case 'agent_activity': {
        p.agentActivities++;
        const delta = Number(data.tokens_delta ?? 0);
        if (Number.isFinite(delta) && delta > 0) p.tokens += delta;
        break;
      }
      default:
        break;
    }
  }
  return keys.map((k) => buckets.get(k)!);
}
