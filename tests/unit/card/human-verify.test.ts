import { describe, expect, it } from 'vitest';
import {
  hasHumanVerification,
  parseManualYaml,
  serializeManual,
  upsertHumanVerification,
} from '../../../src/core/verify/evidence';
import { validateTransition, type TransitionContext } from '../../../src/core/card/state';
import { nextCardStatuses, CARD_FLOW_STATUSES, CARD_STATUS_LABELS, type Card } from '../../../src/core/model/card';
import { defaultConfig } from '../../../src/core/config/schema';

function makeCard(status: Card['status']): Card {
  return {
    id: 'R1',
    title: 'Card R1',
    type: 'feature',
    status,
    risk: 'low',
    size: 'S',
    dependsOn: [],
    writeScope: ['src/r1/**'],
    readOnly: [],
    contractRefs: [],
    acceptance: [{ id: 'AC1', text: '可验证结果', verify: 'manual' }],
    verifyCommands: ['npm test'],
    outOfScope: ['不做额外功能'],
    requirement: null,
    plan: { required: false, approvedBy: null, approvedAt: null },
    body: '',
    filePath: 'cards/R1.md',
    rawData: {},
  };
}

function ctx(over: Partial<TransitionContext> & { status?: Card['status'] } = {}): TransitionContext {
  const { status, ...rest } = over;
  return {
    card: makeCard(status ?? 'merged'),
    target: 'done',
    config: defaultConfig(),
    cardsById: {},
    cardCheckErrors: 0,
    planExists: true,
    planApproved: true,
    verifyEvidence: null,
    manual: null,
    headSha: 'abc123',
    reviewApproved: true,
    gatePassedAtHead: true,
    inProgressCount: 0,
    inReviewCount: 0,
    ...rest,
  };
}

describe('card human verification evidence', () => {
  it('upsertHumanVerification / serialize / parse round-trip keeps AC confirmations and verification', () => {
    const withAc = upsertManualConfirmationSeed();
    const verified = upsertHumanVerification(withAc, 'R1', 'alice', '看过了', new Date('2026-12-20T10:00:00+08:00'));
    expect(hasHumanVerification(verified)).toBe(true);
    expect(verified.verification).toMatchObject({ verified_by: 'alice', note: '看过了' });
    const yaml = serializeManual(verified);
    expect(yaml).toContain('verified_by: alice');
    expect(yaml).toContain('confirmations');
    const parsed = parseManualYaml(yaml, 'R1');
    expect(parsed?.confirmations).toHaveLength(1);
    expect(hasHumanVerification(parsed)).toBe(true);
    expect(parsed?.verification?.verified_by).toBe('alice');
    // updating again replaces the record
    const again = upsertHumanVerification(parsed, 'R1', 'bob', undefined, new Date('2026-12-20T11:00:00+08:00'));
    expect(again.verification?.verified_by).toBe('bob');
    expect(again.confirmations).toHaveLength(1);
    // missing or empty records are not accepted
    expect(hasHumanVerification(null)).toBe(false);
    expect(hasHumanVerification({ card: 'R1', confirmations: [] })).toBe(false);
    expect(parseManualYaml('card: R1\nconfirmations: []\n', 'R1')?.verification).toBeNull();
    expect(parseManualYaml('card: R1\nverification:\n  verified_by: ""\n  verified_at: "2026-01-01"\n', 'R1')?.verification).toBeNull();
  });

  it('done transition requires merged + human verification record', () => {
    // merged without human verification → blocked with hint
    const noHv = validateTransition(ctx({ status: 'merged', target: 'done', manual: null }));
    expect(noHv.ok).toBe(false);
    expect(noHv.missing.join(' ')).toContain('人工验证');
    // AC confirmation alone is not card-level human verification
    const onlyAc = validateTransition(ctx({ status: 'merged', target: 'done', manual: upsertManualConfirmationSeed() }));
    expect(onlyAc.ok).toBe(false);
    expect(onlyAc.missing.join(' ')).toContain('人工验证');
    // with verification → allowed
    const manual = upsertHumanVerification(null, 'R1', 'alice');
    const ok = validateTransition(ctx({ status: 'merged', target: 'done', manual }));
    expect(ok).toEqual({ ok: true, missing: [] });
    // still requires merged first
    const fromReviewed = validateTransition(ctx({ status: 'reviewed', target: 'done', manual }));
    expect(fromReviewed.ok).toBe(false);
    expect(fromReviewed.missing.join(' ')).toContain('merged');
  });

  it('exposes the full linear card flow and next options', () => {
    expect(CARD_FLOW_STATUSES).toEqual(['backlog', 'ready', 'planned', 'in_progress', 'verified', 'reviewed', 'merged', 'done']);
    expect(CARD_STATUS_LABELS.done).toBe('验收完毕');
    expect(nextCardStatuses('backlog')).toEqual(['ready']);
    expect(nextCardStatuses('ready')).toEqual(['planned', 'in_progress']);
    expect(nextCardStatuses('in_progress')).toEqual(['verified']);
    expect(nextCardStatuses('reviewed')).toEqual(['merged']);
    expect(nextCardStatuses('merged')).toEqual(['done']);
    expect(nextCardStatuses('done')).toEqual([]);
    // blocked / rejected are recoverable: they can flow back to ready once the reason is resolved
    expect(nextCardStatuses('blocked')).toEqual(['ready']);
    expect(nextCardStatuses('rejected')).toEqual(['ready']);
  });

  it('allows blocked / rejected cards to recover to ready (card check still required)', () => {
    const fromBlocked = validateTransition(ctx({ status: 'blocked', target: 'ready' }));
    expect(fromBlocked).toEqual({ ok: true, missing: [] });
    const fromRejected = validateTransition(ctx({ status: 'rejected', target: 'ready' }));
    expect(fromRejected).toEqual({ ok: true, missing: [] });
    const badCheck = validateTransition(ctx({ status: 'blocked', target: 'ready', cardCheckErrors: 2 }));
    expect(badCheck.ok).toBe(false);
    expect(badCheck.missing.join(' ')).toContain('card check');
    // only backlog / blocked / rejected may enter ready
    const fromProgress = validateTransition(ctx({ status: 'in_progress', target: 'ready' }));
    expect(fromProgress.ok).toBe(false);
    expect(fromProgress.missing.join(' ')).toContain('backlog/blocked/rejected');
    // blocked / rejected still require a reason
    const blockNoReason = validateTransition(ctx({ status: 'in_progress', target: 'blocked' }));
    expect(blockNoReason.ok).toBe(false);
    expect(blockNoReason.missing.join(' ')).toContain('--reason');
    const rejectOk = validateTransition(ctx({ status: 'in_progress', target: 'rejected', reason: 'AC 不清晰' }));
    expect(rejectOk).toEqual({ ok: true, missing: [] });
  });
});

function upsertManualConfirmationSeed() {
  return {
    card: 'R1',
    confirmations: [{ ac: 'AC1', confirmed_by: 'alice', confirmed_at: '2026-12-20T09:00:00+08:00' }],
  };
}
