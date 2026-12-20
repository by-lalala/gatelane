import { describe, it, expect } from 'vitest';
import { nextArchiveId, renderArchiveSummary, archivedEvent } from '../../../src/core/archive';
import type { Card } from '../../../src/core/model/card';

describe('archive helpers', () => {
  it('increments archive id from existing directories', () => {
    expect(nextArchiveId([])).toBe('arch-0001');
    expect(nextArchiveId(['arch-0001', 'arch-0002'])).toBe('arch-0003');
    expect(nextArchiveId(['arch-0007', 'other'])).toBe('arch-0008');
    expect(nextArchiveId(['arch-0009', 'arch-0010'])).toBe('arch-0011');
  });

  it('renders SUMMARY.md with cards, critical path, evidence and timeline', () => {
    const cards = [
      { id: 'T2', type: 'feature', title: 'Backend', status: 'done' } as Card,
      { id: 'T4', type: 'feature', title: 'Permission', status: 'done' } as Card,
    ];
    const events = [
      { ts: '2026-12-20T11:20:00+08:00', event: 'verified', card: 'T2', data: { passed: true, head_sha: 'a1b2c3d4' } },
      { ts: '2026-12-20T11:35:00+08:00', event: 'gate_run', card: 'T2', data: { passed: true, head_sha: 'a1b2c3d4' } },
      { ts: '2026-12-20T12:00:00+08:00', event: 'review_recorded', card: 'T9', data: {} },
    ];
    const md = renderArchiveSummary({
      archiveId: 'arch-0001',
      project: 'order-service',
      cards,
      criticalPath: ['T1', 'T2', 'T4', 'T6'],
      events,
      now: new Date('2026-12-20T14:00:00+08:00'),
    });
    expect(md).toContain('# Archive Summary · arch-0001');
    expect(md).toContain('| T2 | feature | Backend | done |');
    expect(md).toContain('T1 → T2 → T4 → T6');
    expect(md).toContain('verified T2：通过');
    expect(md).toContain('gate_run T2：通过');
    expect(md).toContain('## 事件时间线');
    expect(md).not.toContain('T9');
  });

  it('archivedEvent payload has count and archive id', () => {
    const e = archivedEvent('arch-0001', ['T2', 'T4'], new Date('2026-12-20T14:00:00+08:00'));
    expect(e.event).toBe('archived');
    expect(e.card).toBeNull();
    expect(e.data).toMatchObject({ count: 2, archive_id: 'arch-0001' });
  });
});
