import { describe, it, expect } from 'vitest';
import { aggregateMetrics, renderMetricsMarkdown } from '../../../src/core/metrics/aggregate';
import type { GatelaneEvent } from '../../../src/core/model/event';

const T0 = Date.parse('2026-12-20T10:00:00+08:00');
const ts = (min: number, sec = 0) => new Date(T0 + min * 60000 + sec * 1000).toISOString();

const events: GatelaneEvent[] = [
  { ts: ts(0), event: 'spec_revised', card: null, data: { spec: 'order-export' } },
  { ts: ts(0, 1), event: 'spec_revised', card: null, data: { spec: 'order-export' } },
  { ts: ts(1), event: 'dispatched', card: 'T1', data: { wave: 1 } },
  { ts: ts(2), event: 'dispatched', card: 'T2', data: { wave: 2 } },
  { ts: ts(2, 1), event: 'dispatched', card: 'T3', data: { wave: 2, force: true } },
  { ts: ts(5), event: 'gate_run', card: 'T1', data: { passed: true, warn: 0, violations: [] } },
  { ts: ts(10), event: 'gate_run', card: 'T2', data: { passed: false, warn: 1, violations: ['G001', 'G004'] } },
  { ts: ts(20), event: 'verified', card: 'T2', data: { passed: true, head_sha: 'a' } },
  { ts: ts(30), event: 'gate_run', card: 'T2', data: { passed: true, warn: 0, violations: [] } },
  { ts: ts(35), event: 'card_status', card: 'T1', data: { from: 'reviewed', to: 'merged' } },
  { ts: ts(40), event: 'card_status', card: 'T2', data: { from: 'reviewed', to: 'merged' } },
  { ts: ts(45), event: 'card_status', card: 'T2', data: { from: 'merged', to: 'in_progress' } },
  { ts: ts(50), event: 'card_status', card: 'T3', data: { from: 'in_progress', to: 'blocked', reason: '等接口' } },
  { ts: ts(55), event: 'card_status', card: 'T3', data: { from: 'blocked', to: 'rejected', reason: '取消' } },
  { ts: ts(60), event: 'ac_confirmed', card: 'T2', data: { ac: 'AC5', by: 'stuart' } },
  { ts: ts(61), event: 'card_status', card: 'T2', data: { from: 'in_progress', to: 'merged' } },
  { ts: ts(62), event: 'card_status', card: 'T2', data: { from: 'merged', to: 'done' } },
];

describe('metrics: aggregation', () => {
  it('matches hand-computed fixture values', () => {
    const m = aggregateMetrics(events);
    expect(m.completedCards).toBe(2); // T2 and (T2 done dedup)
    expect(m.n.merged).toBe(2); // T1, T2
    expect(m.n.gateCards).toBe(2);
    expect(m.firstPassRate).toBeCloseTo(0.5); // T1 first pass, T2 first fail
    expect(m.reworkRate).toBeCloseTo(0.5); // T2 reworked of 2 merged
    expect(m.contractChanges).toBe(2);
    // human interventions: 1 force + 1 blocked + 1 rejected + 1 ac_confirmed = 4
    expect(m.humanInterventions).toBe(4);
    // cycle: T1 dispatched at 1min -> merged 35min = 34min; T2 2min -> last merged 61min = 59min => median 46.5min
    expect(m.cycleMedianMs).toBe(46.5 * 60000);
    expect(m.firstPlanPassRate).toBeCloseTo(0.5); // T1 first gate had no G004
    expect(m.waveParallelism).toEqual([{ wave: 1, count: 1 }, { wave: 2, count: 2 }]);
  });

  it('handles empty events and even-count median', () => {
    const empty = aggregateMetrics([]);
    expect(empty).toMatchObject({ completedCards: 0, firstPassRate: null, reworkRate: null, cycleMedianMs: null, humanInterventions: 0, contractChanges: 0 });
    expect(empty.waveParallelism).toEqual([]);
    const mdEmpty = renderMetricsMarkdown(empty);
    expect(mdEmpty).toContain('样本：事件 0 条');
    expect(mdEmpty).toContain('| 一次通过率 | — |');
    expect(mdEmpty).toContain('N=0');
  });

  it('renders markdown table with sample size N and rates', () => {
    const md = renderMetricsMarkdown(aggregateMetrics(events));
    expect(md).toContain('# GateLane 指标');
    expect(md).toContain('样本：事件 17 条');
    expect(md).toContain('| 一次通过率 | 50% |');
    expect(md).toContain('| 返工率 | 50% |');
    expect(md).toContain('| 契约变更次数 | 2 |');
    expect(md).toContain('W1:1 · W2:2');
    expect(md).toContain('46.5 分钟');
  });
});
