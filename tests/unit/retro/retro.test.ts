import { describe, it, expect } from 'vitest';
import { collectRetro } from '../../../src/core/retro/collect';
import { renderRetroMarkdown, renderRulesDraft } from '../../../src/core/retro/render';
import { aggregateMetrics } from '../../../src/core/metrics/aggregate';
import type { GatelaneEvent } from '../../../src/core/model/event';

const events: GatelaneEvent[] = [
  { ts: '2026-12-18T10:00:00+08:00', event: 'gate_run', card: 'T1', data: { passed: true, violations: [] } },
  { ts: '2026-12-19T10:00:00+08:00', event: 'gate_run', card: 'T2', data: { passed: false, violations: ['G001', 'G004'] } },
  { ts: '2026-12-19T10:30:00+08:00', event: 'verified', card: 'T2', data: { passed: true } },
  { ts: '2026-12-19T11:00:00+08:00', event: 'gate_run', card: 'T2', data: { passed: true, violations: [] } },
  { ts: '2026-12-19T12:00:00+08:00', event: 'card_status', card: 'T3', data: { from: 'in_progress', to: 'blocked', reason: '等接口' } },
  { ts: '2026-12-19T13:00:00+08:00', event: 'card_status', card: 'T4', data: { from: 'verified', to: 'rejected', reason: '方案改' } },
  { ts: '2026-12-19T14:00:00+08:00', event: 'card_status', card: 'T5', data: { from: 'merged', to: 'in_progress', reason: '回归失败' } },
];

describe('retro: collect & render', () => {
  it('collects failed gates, blocked, rejected and rework cards', () => {
    const data = collectRetro(events);
    expect(data.failedGates).toHaveLength(1);
    expect(data.failedGates[0]).toMatchObject({ card: 'T2', violations: ['G001', 'G004'] });
    expect(data.blocked[0]).toMatchObject({ card: 'T3', reason: '等接口' });
    expect(data.rejected[0]).toMatchObject({ card: 'T4', reason: '方案改' });
    expect(data.reworkCards).toEqual(['T2', 'T4', 'T5']);
    expect(data.cards).toEqual(['T2', 'T4', 'T5']);
  });

  it('--since filters events by date', () => {
    const data = collectRetro(events, '2026-12-19T11:30:00+08:00');
    expect(data.failedGates).toEqual([]);
    expect(data.blocked.map((b) => b.card)).toEqual(['T3']);
    expect(data.rejected.map((r) => r.card)).toEqual(['T4']);
    expect(data.reworkCards).toEqual(['T4', 'T5']);
    expect(data.since).toBe('2026-12-19T11:30:00+08:00');
  });

  it('renders syntax markdown with data summary, rework list and attribution checklist', () => {
    const data = collectRetro(events);
    const md = renderRetroMarkdown(data, aggregateMetrics(events), '2026-12-20');
    expect(md).toContain('# 复盘草稿 · 2026-12-20');
    expect(md).toContain('## 1. 数据摘要');
    expect(md).toContain('## 2. 返工与失败清单');
    expect(md).toContain('T2：G001、G004');
    expect(md).toContain('T3：等接口');
    expect(md).toContain('### T2');
    for (const a of ['需求', '规格', '卡', '契约', '规则', '测试']) expect(md).toContain(`[ ] ${a}`);
    expect(md).toContain('## 4. 规则 / 测试 / 模板改进建议');
    const empty = renderRetroMarkdown(collectRetro([]), aggregateMetrics([]), '2026-12-20');
    expect(empty).toContain('本期无失败 gate、打回或阻塞记录');
  });

  it('rules draft states it never auto-modifies AGENTS.md', () => {
    const data = collectRetro(events);
    const md = renderRulesDraft(data, aggregateMetrics(events), '2026-12-20');
    expect(md).toContain('不自动修改 AGENTS.md');
    expect(md).toContain('返工卡：T2、T4、T5');
    expect(md).toContain('- [ ] 规则：');
    expect(md).toContain('- [ ] 测试：');
    expect(md).toContain('- [ ] 模板：');
  });
});
