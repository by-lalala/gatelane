import { describe, it, expect } from 'vitest';
import { validateTransition, transitionEventData, type TransitionContext } from '../../../src/core/card/state';
import { defaultConfig } from '../../../src/core/config/schema';
import type { Card } from '../../../src/core/model/card';
import type { VerifyEvidence } from '../../../src/core/model/evidence';

const config = defaultConfig();

function card(over: Partial<Card> = {}): Card {
  return {
    id: 'T2',
    title: 'Backend export',
    type: 'feature',
    status: 'ready',
    risk: 'medium',
    size: 'M',
    dependsOn: ['T1'],
    writeScope: ['src/a.ts'],
    readOnly: [],
    contractRefs: [],
    acceptance: [
      { id: 'AC1', text: '返回 200', verify: 'cmd:0' },
      { id: 'AC2', text: '人工确认 403', verify: 'manual' },
    ],
    verifyCommands: ['npm test'],
    outOfScope: ['x'],
    plan: { required: false },
    body: '',
    filePath: '',
    rawData: {},
    ...over,
  };
}

const evidence: VerifyEvidence = {
  card: 'T2',
  head_sha: 'abc123',
  branch: 'feat/t2',
  started_at: '',
  finished_at: '',
  passed: true,
  commands: [{ index: 0, cmd: 'npm test', exit_code: 0, duration_ms: 1, output_tail: '' }],
};

function ctx(over: Partial<TransitionContext> = {}): TransitionContext {
  return {
    card: card(),
    target: 'in_progress',
    config,
    cardsById: { T1: card({ id: 'T1', status: 'merged', dependsOn: [] }) },
    cardCheckErrors: 0,
    planExists: true,
    planApproved: false,
    verifyEvidence: evidence,
    manual: { card: 'T2', confirmations: [{ ac: 'AC2', confirmed_by: 'stuart', confirmed_at: '2026-12-20T11:30:00+08:00' }] },
    headSha: 'abc123',
    reviewApproved: true,
    gatePassedAtHead: true,
    inProgressCount: 0,
    inReviewCount: 0,
    by: 'stuart',
    ...over,
  };
}

describe('state machine: card move validation', () => {
  it('ready requires backlog and zero card check errors', () => {
    expect(validateTransition(ctx({ card: card({ status: 'backlog', dependsOn: [] }), target: 'ready' })).ok).toBe(true);
    const banned = validateTransition(ctx({ card: card({ status: 'backlog', dependsOn: [] }), target: 'ready', cardCheckErrors: 2 }));
    expect(banned.ok).toBe(false);
    expect(banned.missing.join(' ')).toContain('2 个 error');
    expect(validateTransition(ctx({ target: 'ready' })).ok).toBe(false);
  });

  it('planned requires plan file and approval when plan.required', () => {
    const base = ctx({ target: 'planned', card: card({ plan: { required: false } }) });
    expect(validateTransition(base).ok).toBe(true);
    expect(validateTransition({ ...base, planExists: false }).missing.join(' ')).toContain('缺少计划文件');
    const req = ctx({ target: 'planned', card: card({ plan: { required: true } }), planApproved: false });
    expect(validateTransition(req).missing.join(' ')).toContain('plan approve');
    expect(validateTransition({ ...req, planApproved: true }).ok).toBe(true);
  });

  it('in_progress checks deps, WIP and plan gate', () => {
    expect(validateTransition(ctx()).ok).toBe(true);
    const dep = validateTransition(ctx({ cardsById: { T1: card({ id: 'T1', status: 'ready', dependsOn: [] }) } }));
    expect(dep.missing.join(' ')).toContain('依赖尚未 merged/done：T1');
    const wip = validateTransition(ctx({ inProgressCount: 3 }));
    expect(wip.missing.join(' ')).toContain('WIP 已满');
    const plan = validateTransition(ctx({ card: card({ plan: { required: true }, status: 'planned' }), planApproved: false }));
    expect(plan.missing.join(' ')).toContain('计划未批准');
  });

  it('verified requires passing evidence at current HEAD and full AC coverage', () => {
    const base = ctx({ target: 'verified', card: card({ status: 'in_progress' }) });
    expect(validateTransition(base).ok).toBe(true);
    expect(validateTransition({ ...base, verifyEvidence: null }).missing.join(' ')).toContain('缺少 evidence');
    expect(validateTransition({ ...base, verifyEvidence: { ...evidence, passed: false } }).missing.join(' ')).toContain('verify 未通过');
    expect(validateTransition({ ...base, headSha: 'zzz' }).missing.join(' ')).toContain('head 与当前 HEAD 不一致');
    expect(validateTransition({ ...base, manual: null }).missing.join(' ')).toContain('AC AC2 未覆盖');
  });

  it('reviewed requires approved review record', () => {
    const base = ctx({ target: 'reviewed', card: card({ status: 'verified' }) });
    expect(validateTransition(base).ok).toBe(true);
    expect(validateTransition({ ...base, reviewApproved: false }).missing.join(' ')).toContain('review record');
  });

  it('merged requires reviewed + passing gate at HEAD + merger', () => {
    const base = ctx({ target: 'merged', card: card({ status: 'reviewed' }) });
    expect(validateTransition(base).ok).toBe(true);
    expect(validateTransition({ ...base, card: card({ status: 'verified' }) }).missing.join(' ')).toContain('只允许从 reviewed');
    expect(validateTransition({ ...base, gatePassedAtHead: false }).missing.join(' ')).toContain('gate pr');
    expect(validateTransition({ ...base, by: undefined }).missing.join(' ')).toContain('缺少合并人');
  });

  it('done requires merged + human verification record', () => {
    const verifiedManual = {
      card: 'T2',
      confirmations: [],
      verification: { verified_by: 'alice', verified_at: '2026-12-20T10:00:00+08:00' },
    };
    const noHuman = validateTransition(ctx({ target: 'done', card: card({ status: 'merged' }) }));
    expect(noHuman.ok).toBe(false);
    expect(noHuman.missing.join(' ')).toContain('人工验证');
    expect(validateTransition(ctx({ target: 'done', card: card({ status: 'merged' }), manual: verifiedManual })).ok).toBe(true);
    expect(validateTransition(ctx({ target: 'done', card: card({ status: 'reviewed' }), manual: verifiedManual })).ok).toBe(false);
  });

  it('blocked and rejected require reasons; rejected limited to in_progress/verified/reviewed', () => {
    const blockedNoReason = validateTransition(ctx({ target: 'blocked', reason: undefined }));
    expect(blockedNoReason.missing.join(' ')).toContain('--reason');
    expect(validateTransition(ctx({ target: 'blocked', reason: '等接口' })).ok).toBe(true);
    expect(validateTransition(ctx({ target: 'rejected', card: card({ status: 'in_progress' }), reason: '需求取消' })).ok).toBe(true);
    expect(validateTransition(ctx({ target: 'rejected', card: card({ status: 'in_progress' }) })).ok).toBe(false);
    expect(validateTransition(ctx({ target: 'rejected', card: card({ status: 'ready' }), reason: 'x' })).missing.join(' ')).toContain('只允许从 in_progress/verified/reviewed');
  });

  it('transitionEventData includes optional fields only when present', () => {
    expect(transitionEventData('ready', 'in_progress', { by: 'stuart' })).toEqual({ from: 'ready', to: 'in_progress', by: 'stuart' });
    expect(transitionEventData('in_progress', 'blocked', { reason: '等依赖' })).toEqual({ from: 'in_progress', to: 'blocked', reason: '等依赖' });
    expect(transitionEventData('ready', 'in_progress', { force: true })).toEqual({ from: 'ready', to: 'in_progress', force: true });
  });
});
