import type { GatelaneEvent } from '../model/event';
import { isoNow } from '../../shared/time';

export type ReviewDecision = 'approve' | 'changes_requested';

export interface ReviewInput {
  card: string;
  by: string;
  decision: ReviewDecision;
  note?: string;
  aiSummary?: string;
  now?: Date;
}

export function makeReviewEvent(input: ReviewInput): GatelaneEvent {
  return {
    ts: isoNow(input.now ?? new Date()),
    event: 'review_recorded',
    card: input.card,
    data: {
      by: input.by,
      decision: input.decision,
      ...(input.note ? { note: input.note } : {}),
      ...(input.aiSummary ? { ai_summary: input.aiSummary } : {}),
    },
  };
}

/** Latest review_recorded for the card must be an approval. */
export function hasApprovedReview(events: GatelaneEvent[], cardId: string): boolean {
  let latest: GatelaneEvent | null = null;
  for (const e of events) {
    if (e.event === 'review_recorded' && e.card === cardId) latest = e;
  }
  return !!latest && latest.data?.decision === 'approve';
}
