import type { Card } from '../model/card';
import type { GatelaneEvent } from '../model/event';
import { isoNow } from '../../shared/time';
import { formatLocalDateTime } from '../../shared/time';

export function nextArchiveId(existingIds: string[]): string {
  let max = 0;
  for (const id of existingIds) {
    const m = /^arch-(\d+)$/.exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `arch-${String(max + 1).padStart(4, '0')}`;
}

export interface ArchiveSummaryInput {
  archiveId: string;
  project: string;
  cards: Card[];
  criticalPath: string[];
  events: GatelaneEvent[];
  now?: Date;
}

export function renderArchiveSummary(input: ArchiveSummaryInput): string {
  const when = formatLocalDateTime(input.now ?? new Date());
  const lines: string[] = [];
  lines.push(`# Archive Summary · ${input.archiveId}`);
  lines.push('');
  lines.push(`- 项目：${input.project}`);
  lines.push(`- 归档时间：${when}`);
  lines.push(`- 归档卡片：${input.cards.map((c) => c.id).join('、')}`);
  lines.push('');
  lines.push('## 卡片列表');
  lines.push('');
  lines.push('| 卡 | 类型 | 标题 | 状态 |');
  lines.push('| --- | --- | --- | --- |');
  for (const c of input.cards) lines.push(`| ${c.id} | ${c.type} | ${c.title} | ${c.status} |`);
  lines.push('');
  lines.push('## 关键路径');
  lines.push('');
  lines.push(input.criticalPath.length ? input.criticalPath.join(' → ') : '—');
  lines.push('');
  lines.push('## 验证 / 门禁摘要');
  lines.push('');
  const ids = new Set(input.cards.map((c) => c.id));
  const cardEvents = input.events.filter((e) => e.card && ids.has(e.card));
  const verified = cardEvents.filter((e) => e.event === 'verified');
  const gates = cardEvents.filter((e) => e.event === 'gate_run');
  if (!verified.length && !gates.length) {
    lines.push('- 事件日志中暂无验证或门禁记录');
  } else {
    for (const v of verified) lines.push(`- verified ${v.card}：${v.data?.passed ? '通过' : '未通过'}（HEAD ${String(v.data?.head_sha ?? '').slice(0, 7)}）`);
    for (const g of gates) lines.push(`- gate_run ${g.card}：${g.data?.passed ? '通过' : '阻断'}（HEAD ${String(g.data?.head_sha ?? '').slice(0, 7)}）`);
  }
  lines.push('');
  lines.push('## 事件时间线');
  lines.push('');
  if (!cardEvents.length) lines.push('- 无');
  for (const e of cardEvents) {
    lines.push(`- ${e.ts} ${e.event}${e.card ? ` ${e.card}` : ''}`);
  }
  return lines.join('\n') + '\n';
}

export function archivedEvent(archiveId: string, cardIds: string[], now: Date = new Date()): GatelaneEvent {
  return {
    ts: isoNow(now),
    event: 'archived',
    card: null,
    data: { count: cardIds.length, archive_id: archiveId, cards: cardIds },
  };
}
