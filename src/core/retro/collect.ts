import type { GatelaneEvent } from '../model/event';

export interface FailedGateInfo {
  ts: string;
  card: string;
  violations: string[];
}

export interface CardReasonInfo {
  ts: string;
  card: string;
  action: string;
  reason: string;
}

export interface RetroData {
  since?: string;
  failedGates: FailedGateInfo[];
  rejected: CardReasonInfo[];
  blocked: CardReasonInfo[];
  reworkCards: string[];
  cards: string[];
}

export function collectRetro(events: GatelaneEvent[], since?: string): RetroData {
  const sinceTs = since ? Date.parse(since) : null;
  const inWindow = (e: GatelaneEvent): boolean => {
    if (sinceTs === null || Number.isNaN(sinceTs)) return true;
    const t = Date.parse(e.ts);
    return Number.isNaN(t) || t >= sinceTs;
  };
  const failedGates: FailedGateInfo[] = [];
  const rejected: CardReasonInfo[] = [];
  const blocked: CardReasonInfo[] = [];
  const rework = new Set<string>();
  const gateFailedCards = new Set<string>();

  for (const e of events) {
    if (!inWindow(e)) continue;
    if (e.event === 'gate_run' && e.card && e.data?.passed === false) {
      const viols: string[] = Array.isArray(e.data?.violations) ? e.data.violations.map(String) : [];
      failedGates.push({ ts: e.ts, card: e.card, violations: viols });
      gateFailedCards.add(e.card);
    }
    if (e.event === 'gate_run' && e.card && e.data?.passed === true && gateFailedCards.has(e.card)) {
      rework.add(e.card);
    }
    if (e.event === 'verified' && e.card && gateFailedCards.has(e.card)) {
      rework.add(e.card);
    }
    if (e.event === 'card_status' && e.card) {
      const to = e.data?.to;
      const from = e.data?.from;
      if (to === 'rejected') {
        rejected.push({ ts: e.ts, card: e.card, action: 'rejected', reason: String(e.data?.reason ?? '') });
        rework.add(e.card);
      }
      if (to === 'blocked') {
        blocked.push({ ts: e.ts, card: e.card, action: 'blocked', reason: String(e.data?.reason ?? '') });
      }
      if (from === 'merged' && (to === 'in_progress' || to === 'blocked')) rework.add(e.card);
    }
  }
  const reworkCards = [...rework].sort();
  return {
    ...(since ? { since } : {}),
    failedGates,
    rejected,
    blocked,
    reworkCards,
    cards: reworkCards,
  };
}
