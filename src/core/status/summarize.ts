import type { Card, CardStatus } from '../model/card';
import type { GatelaneEvent } from '../model/event';
import type { Config } from '../config/schema';
import type { DagModel } from '../model/dag';
import { nextCandidates } from '../dispatch/ready';

export interface GateStats {
  windowDays: number;
  total: number;
  passed: number;
  blocked: number;
  warn: number;
  firstPassRate: number | null;
}

export interface StatusSummary {
  project: string;
  groups: Record<string, Card[]>;
  counts: {
    backlog: number;
    ready: number;
    inProgress: number;
    verified: number;
    inReview: number;
    blocked: number;
    merged: number;
    done: number;
  };
  wip: { inProgress: number; limitInProgress: number; inReview: number; limitInReview: number };
  critical: string[];
  next: { card: string; waitingFor: string[] } | null;
  gate: GateStats;
}

export function computeGateStats(events: GatelaneEvent[], now: Date, windowDays = 7): GateStats {
  const since = now.getTime() - windowDays * 24 * 3600 * 1000;
  const runs = events.filter((e) => e.event === 'gate_run' && (!e.ts || Date.parse(e.ts) >= since));
  const byCard = new Map<string, GatelaneEvent[]>();
  for (const r of runs) {
    const id = r.card ?? '';
    if (!id) continue;
    if (!byCard.has(id)) byCard.set(id, []);
    byCard.get(id)!.push(r);
  }
  let firstPass = 0;
  for (const list of byCard.values()) {
    // events are append-only, so first occurrence is earliest
    if (list[0].data?.passed === true) firstPass++;
  }
  const passed = runs.filter((r) => r.data?.passed === true).length;
  const blocked = runs.filter((r) => r.data?.passed === false).length;
  const warn = runs.reduce((n, r) => n + Number(r.data?.warn ?? 0), 0);
  return {
    windowDays,
    total: runs.length,
    passed,
    blocked,
    warn,
    firstPassRate: byCard.size ? firstPass / byCard.size : null,
  };
}

export function summarizeStatus(input: {
  project: string;
  cards: Card[];
  config: Config;
  events: GatelaneEvent[];
  now?: Date;
  dag?: DagModel;
}): StatusSummary {
  const now = input.now ?? new Date();
  const cards = [...input.cards].sort((a, b) => a.id.localeCompare(b.id));
  const groups: Record<string, Card[]> = {
    backlog: [],
    ready: [],
    planned: [],
    in_progress: [],
    verified: [],
    reviewed: [],
    merged: [],
    done: [],
    blocked: [],
    rejected: [],
  };
  for (const c of cards) {
    const key = String(c.status) as CardStatus;
    (groups[key] ??= []).push(c);
  }
  const nextInfo = nextCandidates(cards, input.config);
  const dag = input.dag ?? nextInfo.dag;
  const crit = new Set(dag.criticalPath);

  let next: StatusSummary['next'] = null;
  if (nextInfo.candidates.length) {
    next = { card: nextInfo.candidates[0].card.id, waitingFor: [] };
  } else {
    const waiting = cards
      .filter((c) => ['ready', 'planned'].includes(c.status))
      .sort((a, b) => a.id.localeCompare(b.id))
      .find((c) => c.dependsOn.some((d) => {
        const dep = cards.find((x) => x.id === d);
        return !dep || !['merged', 'done'].includes(dep.status);
      }));
    if (waiting) {
      const pending = waiting.dependsOn.filter((d) => {
        const dep = cards.find((x) => x.id === d);
        return !dep || !['merged', 'done'].includes(dep.status);
      });
      next = { card: waiting.id, waitingFor: pending };
    } else if (cards.some((c) => ['merged', 'done'].includes(c.status)) && nextInfo.wipFull) {
      next = null;
    }
  }

  return {
    project: input.project,
    groups,
    counts: {
      backlog: groups.backlog.length,
      ready: groups.ready.length,
      inProgress: groups.in_progress.length,
      verified: groups.verified.length,
      inReview: groups.reviewed.length,
      blocked: groups.blocked.length,
      merged: groups.merged.length,
      done: groups.done.length,
    },
    wip: {
      inProgress: groups.in_progress.length + groups.verified.length,
      limitInProgress: input.config.wip.in_progress,
      inReview: groups.reviewed.length,
      limitInReview: input.config.wip.in_review,
    },
    critical: [...crit],
    next,
    gate: computeGateStats(input.events, now),
  };
}

export function renderStatusText(s: StatusSummary): string {
  const lines: string[] = [];
  lines.push(`gatelane status · ${s.project}`);
  lines.push('');
  const fmt = (list: Card[], mark?: (c: Card) => string) =>
    list.length ? list.map((c) => `${c.id}${mark ? mark(c) : ''}`).join(' · ') : '';
  const crit = new Set(s.critical);
  lines.push(`Ready (${s.counts.ready})      : ${fmt(s.groups.ready) || '—'}`);
  lines.push(
    `In Progress (${s.counts.inProgress}): ${fmt(s.groups.in_progress, (c) => (crit.has(c.id) ? '(critical)' : '')) || '—'}            ← WIP ${s.wip.inProgress}/${s.wip.limitInProgress}`,
  );
  lines.push(`Verified (${s.counts.verified})   : ${fmt(s.groups.verified) || '—'}`);
  lines.push(`In Review (${s.counts.inReview})   : ${fmt(s.groups.reviewed) || '—'}`);
  lines.push(`Blocked (${s.counts.blocked})    : ${fmt(s.groups.blocked) || '—'}`);
  lines.push(`Merged (${s.counts.merged})     : ${fmt(s.groups.merged) || '—'}`);
  lines.push(`Done (${s.counts.done})       : ${fmt(s.groups.done) || '—'}`);
  if (s.next) {
    const wait = s.next.waitingFor.length ? `（等待 ${s.next.waitingFor.join('、')} 合并）` : '';
    lines.push(`Next dispatch  : ${s.next.card}${wait}`);
  } else {
    lines.push('Next dispatch  : —');
  }
  lines.push('');
  const rate = s.gate.firstPassRate === null ? '—' : `${Math.round(s.gate.firstPassRate * 100)}%`;
  lines.push(`Gate (最近 ${s.gate.windowDays} 天): 首次通过率 ${rate} · 通过 ${s.gate.passed} · 阻断 ${s.gate.blocked} · 警告 ${s.gate.warn}`);
  lines.push('提示: 运行 `gatelane next` 查看可派单列表；`gatelane metrics` 查看完整指标。');
  return lines.join('\n');
}
