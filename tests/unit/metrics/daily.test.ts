import { describe, it, expect } from 'vitest';
import { aggregateDailyExecution, recentDateKeys, eventDayKey } from '../../../src/core/metrics/daily';
import type { GatelaneEvent } from '../../../src/core/model/event';

describe('daily execution aggregation', () => {
  it('builds continuous recent date keys across month boundaries', () => {
    expect(recentDateKeys('2026-03-02', 4)).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
    expect(recentDateKeys('2026-12-20', 3)).toEqual(['2026-12-18', '2026-12-19', '2026-12-20']);
    expect(eventDayKey('2026-12-20T17:03:00+08:00')).toBe('2026-12-20');
    expect(eventDayKey('bad')).toBeNull();
  });

  it('aggregates events into zero-filled per-day buckets, ignoring out-of-range days', () => {
    const events: GatelaneEvent[] = [
      { ts: '2026-12-18T09:00:00+08:00', event: 'requirement_created', card: null, data: {} },
      { ts: '2026-12-18T10:00:00+08:00', event: 'requirement_started', card: null, data: {} },
      { ts: '2026-12-19T11:00:00+08:00', event: 'card_status', card: 'T1', data: { from: 'ready', to: 'in_progress' } },
      { ts: '2026-12-19T12:00:00+08:00', event: 'card_status', card: 'T1', data: { from: 'in_progress', to: 'done' } },
      { ts: '2026-12-19T12:30:00+08:00', event: 'verified', card: 'T1', data: {} },
      { ts: '2026-12-19T12:40:00+08:00', event: 'card_human_verified', card: 'T1', data: {} },
      { ts: '2026-12-19T13:00:00+08:00', event: 'agent_activity', card: 'T1', data: { state: 'working', tokens_delta: 1200 } },
      { ts: '2026-12-19T13:05:00+08:00', event: 'agent_activity', card: 'T1', data: { state: 'exited', tokens_delta: 300 } },
      { ts: '2026-12-19T14:00:00+08:00', event: 'gate_run', card: 'T1', data: { passed: true } },
      { ts: '2026-12-19T15:00:00+08:00', event: 'gate_run', card: 'T1', data: { passed: false } },
      { ts: '2026-12-20T09:00:00+08:00', event: 'requirement_completed', card: null, data: {} },
      { ts: '2026-12-20T09:30:00+08:00', event: 'dispatched', card: 'T2', data: {} },
      // out of the requested window
      { ts: '2026-12-01T09:00:00+08:00', event: 'card_status', card: 'T0', data: { to: 'done' } },
    ];
    const days = aggregateDailyExecution(events, 3, '2026-12-20');
    expect(days.map((d) => d.date)).toEqual(['2026-12-18', '2026-12-19', '2026-12-20']);
    expect(days[0]).toMatchObject({ events: 2, requirementsCreated: 1, requirementsStarted: 1, cardsDone: 0, tokens: 0 });
    expect(days[1]).toMatchObject({
      events: 8,
      cardMoves: 2,
      cardsDone: 1,
      verifies: 1,
      humanVerifications: 1,
      agentActivities: 2,
      tokens: 1500,
      gates: 2,
      gatesPassed: 1,
    });
    expect(days[2]).toMatchObject({ events: 2, requirementsCompleted: 1, dispatches: 1, cardsDone: 0 });
  });

  it('aggregates bug lifecycle events into daily bug counters', () => {
    const events: GatelaneEvent[] = [
      { ts: '2026-12-18T09:00:00+08:00', event: 'bug_created', card: 'bug-0001', data: {} },
      { ts: '2026-12-18T10:00:00+08:00', event: 'bug_confirmed', card: 'bug-0001', data: {} },
      { ts: '2026-12-19T11:00:00+08:00', event: 'bug_verify_submitted', card: 'bug-0001', data: {} },
      { ts: '2026-12-19T12:00:00+08:00', event: 'bug_closed', card: 'bug-0001', data: {} },
      { ts: '2026-12-20T13:00:00+08:00', event: 'bug_reopened', card: 'bug-0001', data: {} },
      { ts: '2026-12-20T14:00:00+08:00', event: 'bug_created', card: 'bug-0002', data: {} },
    ];
    const days = aggregateDailyExecution(events, 3, '2026-12-20');
    expect(days[0]).toMatchObject({ bugsCreated: 1, bugsVerified: 0, bugsClosed: 0, bugsReopened: 0 });
    expect(days[1]).toMatchObject({ bugsCreated: 0, bugsVerified: 1, bugsClosed: 1, bugsReopened: 0 });
    expect(days[2]).toMatchObject({ bugsCreated: 1, bugsVerified: 0, bugsClosed: 0, bugsReopened: 1 });
  });
});
