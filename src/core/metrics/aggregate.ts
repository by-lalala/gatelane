import type { GatelaneEvent } from '../model/event';

export interface MetricsSnapshot {
  n: { events: number; cards: number; gateCards: number; merged: number };
  completedCards: number;
  firstPassRate: number | null;
  reworkRate: number | null;
  cycleMedianMs: number | null;
  humanInterventions: number;
  contractChanges: number;
  waveParallelism: { wave: number; count: number }[];
  firstPlanPassRate: number | null;
}

function median(values: number[]): number | null {
  const arr = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!arr.length) return null;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 === 1 ? arr[mid] : Math.round((arr[mid - 1] + arr[mid]) / 2);
}

function ts(e: GatelaneEvent): number {
  const t = Date.parse(e.ts);
  return Number.isNaN(t) ? 0 : t;
}

export function aggregateMetrics(events: GatelaneEvent[]): MetricsSnapshot {
  const cardEvents = events.filter((e) => !!e.card);
  const cardIds = new Set(cardEvents.map((e) => e.card as string));

  const completed = new Set<string>();
  const merged = new Set<string>();
  const dispatched = new Map<string, number>();
  const mergedAt = new Map<string, number>();
  const gateRuns = new Map<string, GatelaneEvent[]>();
  const reworkCards = new Set<string>();
  const waveCards = new Map<number, Set<string>>();
  let humanInterventions = 0;
  let contractChanges = 0;

  for (const e of events) {
    switch (e.event) {
      case 'card_status': {
        const to = e.data?.to;
        const from = e.data?.from;
        if (e.card && (to === 'merged' || to === 'done')) {
          completed.add(e.card);
          if (to === 'merged') {
            merged.add(e.card);
            mergedAt.set(e.card, ts(e));
          }
        }
        if (e.card && to === 'merged' && !dispatched.has(e.card)) {
          // still merged, no dispatch time recorded
        }
        if (to === 'blocked' || to === 'rejected') humanInterventions++;
        if (from === 'merged' && (to === 'in_progress' || to === 'blocked') && e.card) reworkCards.add(e.card);
        break;
      }
      case 'dispatched': {
        if (e.card) {
          if (!dispatched.has(e.card)) dispatched.set(e.card, ts(e));
          const w = Number(e.data?.wave);
          if (Number.isFinite(w)) {
            if (!waveCards.has(w)) waveCards.set(w, new Set());
            waveCards.get(w)!.add(e.card);
          }
          if (e.data?.force === true) humanInterventions++;
        }
        break;
      }
      case 'gate_run': {
        if (e.card) {
          if (!gateRuns.has(e.card)) gateRuns.set(e.card, []);
          gateRuns.get(e.card)!.push(e);
        }
        break;
      }
      case 'ac_confirmed': {
        humanInterventions++;
        break;
      }
      case 'spec_revised': {
        contractChanges++;
        break;
      }
      case 'verified': {
        if (e.card && gateRuns.has(e.card) && gateRuns.get(e.card)!.some((g) => g.data?.passed === false)) {
          reworkCards.add(e.card);
        }
        break;
      }
      default:
        break;
    }
  }

  // rework: gate_run failed then later gate_run or later verified; or merged -> back
  for (const [card, runs] of gateRuns) {
    let failedOnce = false;
    for (const r of runs) {
      if (r.data?.passed === false) failedOnce = true;
      else if (failedOnce && r.data?.passed === true) reworkCards.add(card);
    }
  }

  let firstPass = 0;
  let firstPlanPass = 0;
  for (const runs of gateRuns.values()) {
    const first = runs[0];
    if (first.data?.passed === true) firstPass++;
    const viols: string[] = Array.isArray(first.data?.violations) ? first.data.violations : [];
    if (!viols.some((v) => String(v).startsWith('G004'))) firstPlanPass++;
  }

  const cycles: number[] = [];
  for (const card of merged) {
    const start = dispatched.get(card);
    const end = mergedAt.get(card);
    if (start !== undefined && end !== undefined && end >= start) cycles.push(end - start);
  }

  return {
    n: { events: events.length, cards: cardIds.size, gateCards: gateRuns.size, merged: merged.size },
    completedCards: completed.size,
    firstPassRate: gateRuns.size ? firstPass / gateRuns.size : null,
    reworkRate: merged.size ? reworkCards.size / merged.size : null,
    cycleMedianMs: median(cycles),
    humanInterventions,
    contractChanges,
    waveParallelism: [...waveCards.entries()].sort((a, b) => a[0] - b[0]).map(([wave, set]) => ({ wave, count: set.size })),
    firstPlanPassRate: gateRuns.size ? firstPlanPass / gateRuns.size : null,
  };
}

function pct(v: number | null): string {
  return v === null ? '—' : `${Math.round(v * 100)}%`;
}

function duration(ms: number | null): string {
  if (ms === null) return '—';
  const min = ms / 60000;
  if (min < 60) return `${min.toFixed(1)} 分钟`;
  return `${(min / 60).toFixed(1)} 小时`;
}

export function renderMetricsMarkdown(m: MetricsSnapshot): string {
  const lines: string[] = [];
  lines.push('# GateLane 指标');
  lines.push('');
  lines.push(`> 样本：事件 ${m.n.events} 条 · 卡 ${m.n.cards} 张 · 有 gate 记录的卡 ${m.n.gateCards} 张 · 已合并 ${m.n.merged} 张。指标只用于自比。`);
  lines.push('');
  lines.push('| 指标 | 数值 | 口径 |');
  lines.push('| --- | --- | --- |');
  lines.push(`| 完成任务数 | ${m.completedCards} | card_status.to ∈ {merged, done} 的卡数（去重） |`);
  lines.push(`| 一次通过率 | ${pct(m.firstPassRate)} | 首次 gate_run 即通过的卡数 ÷ 有 gate_run 的卡数（N=${m.n.gateCards}） |`);
  lines.push(`| 返工率 | ${pct(m.reworkRate)} | 返工卡数 ÷ 已合并卡数（N=${m.n.merged}） |`);
  lines.push(`| 卡周期（中位数） | ${duration(m.cycleMedianMs)} | 首次 dispatched → card_status.to=merged 的时长中位数 |`);
  lines.push(`| 人工介入次数 | ${m.humanInterventions} | blocked + rejected + force + manual 确认条目数 |`);
  lines.push(`| 首次计划通过率 | ${pct(m.firstPlanPassRate)} | 首轮 gate_run 中 G004 未失败的占比（可选） |`);
  lines.push(`| 契约变更次数 | ${m.contractChanges} | spec_revised 事件数 |`);
  lines.push(`| 波次并行度 | ${m.waveParallelism.length ? m.waveParallelism.map((w) => `W${w.wave}:${w.count}`).join(' · ') : '—'} | 每个 wave 派单的卡数（来自 dispatched 事件） |`);
  return lines.join('\n') + '\n';
}
