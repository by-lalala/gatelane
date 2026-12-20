import type { Card } from '../model/card';
import type { Config } from '../config/schema';
import type { RuleFinding } from '../rules/registry';
import { computePlanRequired, runCardRules } from '../rules/card/rules';

export interface CardCheckContext {
  config: Config;
  allCardIds: string[];
  specs: Record<string, { status: string; version: number }>;
  planText?: (cardId: string) => string | null;
  bugIds?: string[];
}

export interface CardCheckResult {
  ok: boolean;
  card: Card;
  issues: RuleFinding[];
  planRequired: boolean;
}

export function checkCard(card: Card, ctx: CardCheckContext, parseIssues: RuleFinding[] = []): CardCheckResult {
  const issues: RuleFinding[] = [
    ...parseIssues,
    ...runCardRules(card, {
      config: ctx.config,
      allCardIds: ctx.allCardIds,
      specs: ctx.specs,
      planText: ctx.planText ? ctx.planText(card.id) : null,
      ...(ctx.bugIds ? { bugIds: ctx.bugIds } : {}),
    }),
  ];
  return {
    ok: !issues.some((i) => i.level === 'error'),
    card,
    issues,
    planRequired: computePlanRequired(card, ctx.config),
  };
}

export function checkAllCards(
  entries: { card: Card; parseIssues: RuleFinding[] }[],
  ctx: Omit<CardCheckContext, 'allCardIds'>,
): CardCheckResult[] {
  const allCardIds = entries.map((e) => e.card.id);
  return entries.map((e) => checkCard(e.card, { ...ctx, allCardIds }, e.parseIssues));
}
