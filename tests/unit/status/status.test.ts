import { describe, it, expect } from 'vitest';
import { summarizeStatus, computeGateStats, renderStatusText } from '../../../src/core/status/summarize';
import { defaultConfig } from '../../../src/core/config/schema';
import type { Card, CardStatus } from '../../../src/core/model/card';
import type { GatelaneEvent } from '../../../src/core/model/event';

const config = defaultConfig();

function card(id: string, status: CardStatus, deps: string[] = []): Card {
  return {
    id,
    title: `Card ${id}`,
    type: 'feature',
    status,
    risk: 'medium',
    size: 'M',
    dependsOn: deps,
    writeScope: [`src/${id.toLowerCase()}/**`],
    readOnly: [],
    contractRefs: [],
    acceptance: [{ id: 'AC1', text: '返回 200', verify: 'manual' }],
    verifyCommands: ['npm test'],
    outOfScope: ['x'],
    plan: { required: false },
    body: '',
    filePath: '',
    rawData: {},
  };
}

describe('status: summarize & gate stats', () => {
  const now = new Date('2026-12-20T12:00:00+08:00');

  it('groups cards, counts WIP and recommends next dispatch', () => {
    const cards = [card('T1', 'merged'), card('T2', 'in_progress', ['T1']), card('T3', 'in_progress', ['T1']), card('T4', 'ready', ['T2']), card('T5', 'blocked'), card('T6', 'reviewed')];
    const s = summarizeStatus({ project: 'order-service', cards, config, events: [], now });
    expect(s.groups.in_progress.map((c) => c.id)).toEqual(['T2', 'T3']);
    expect(s.counts.merged).toBe(1);
    expect(s.counts.blocked).toBe(1);
    expect(s.wip.inProgress).toBe(2);
    expect(s.wip.limitInProgress).toBe(3);
    expect(s.next?.card).toBe('T4');
    expect(s.next?.waitingFor).toEqual(['T2']);
    const text = renderStatusText(s);
    expect(text).toContain('gatelane status · order-service');
    expect(text).toContain('In Progress (2): T2(critical) · T3');
    expect(text).toContain('WIP 2/3');
    expect(text).toContain('Next dispatch  : T4（等待 T2 合并）');
    expect(text).toContain('Gate (最近 7 天): 首次通过率 — · 通过 0 · 阻断 0 · 警告 0');
  });

  it('recommends ready card when deps satisfied and no WIP', () => {
    const s = summarizeStatus({ project: 'p', cards: [card('T1', 'merged'), card('T2', 'ready', ['T1']), card('T3', 'ready', ['T1'])], config, events: [], now });
    expect(s.next).toEqual({ card: 'T2', waitingFor: [] });
  });

  it('computes first-pass rate and recent gate window', () => {
    const events: GatelaneEvent[] = [
      { ts: '2026-12-19T10:00:00+08:00', event: 'gate_run', card: 'T1', data: { passed: true, warn: 1 } },
      { ts: '2026-12-19T11:00:00+08:00', event: 'gate_run', card: 'T2', data: { passed: false, warn: 0 } },
      { ts: '2026-12-19T11:10:00+08:00', event: 'gate_run', card: 'T2', data: { passed: true, warn: 2 } },
      { ts: '2026-12-01T10:00:00+08:00', event: 'gate_run', card: 'T9', data: { passed: true, warn: 0 } },
    ];
    const g = computeGateStats(events, now);
    expect(g.total).toBe(3);
    expect(g.passed).toBe(2);
    expect(g.blocked).toBe(1);
    expect(g.warn).toBe(3);
    expect(g.firstPassRate).toBeCloseTo(0.5);
    const empty = computeGateStats([], now);
    expect(empty.firstPassRate).toBeNull();
  });

  it('summarizes 200 cards within 500ms', () => {
    const cards: Card[] = [];
    for (let i = 0; i < 200; i++) cards.push(card(`T${i}`, i < 5 ? 'in_progress' : i < 50 ? 'merged' : i % 5 === 0 ? 'ready' : 'done', i > 0 && i % 3 === 0 ? [`T${i - 1}`] : []));
    const start = performance.now();
    const s = summarizeStatus({ project: 'p', cards, config, events: [], now });
    const elapsed = performance.now() - start;
    expect(s.counts.inProgress).toBe(5);
    expect(elapsed).toBeLessThan(500);
  });
});
