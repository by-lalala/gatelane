import { describe, it, expect } from 'vitest';
import {
  BUG_SECTION_HEADINGS,
  defaultBugContent,
  isSectionFilled,
  readBugSections,
  readExpectedActual,
  renderExpectedActual,
  updateBugSections,
  type Bug,
} from '../../../src/core/bug/model';
import { nextBugId, parseBug, serializeBug, bugFrontmatterData, isValidBugId } from '../../../src/core/bug/parse';
import { canPerformBug, computeBugProgress } from '../../../src/core/bug/status';
import { runBugRules, bugRulesFor } from '../../../src/core/rules/bug/rules';
import { normalizeDeadline } from '../../../src/core/shared/deadline';
import { normalizeRequirementDdl } from '../../../src/core/requirement/model';
import { updateFrontmatterFields } from '../../../src/adapters/fs/frontmatter';

function baseContent(): string {
  return [
    '# 订单导出偶发超时',
    '',
    '## 现象与影响',
    '',
    '导出大订单时偶发超时',
    '',
    '## 复现步骤',
    '',
    '1. 打开订单列表',
    '2. 选择 1000 条记录点击导出',
    '',
    '## 期望与实际',
    '',
    '- 期望：导出成功返回 CSV',
    '- 实际：10 秒后超时',
    '',
    '## 环境与证据',
    '',
    'prod / v1.4.2',
    '',
    '## 根因分析',
    '',
    '（待补充）',
    '',
    '## 修复与回归方案',
    '',
    '（待补充）',
    '',
  ].join('\n');
}

function makeBug(over: Partial<Bug> = {}, content = baseContent()): Bug {
  const base: Bug = {
    id: 'bug-0001',
    title: '订单导出偶发超时',
    project: 'order-service',
    status: 'new',
    severity: 'S2',
    fixMode: 'standard',
    owner: 'zhangsan',
    reporter: '张三',
    environment: 'prod / v1.4.2',
    affectedVersion: '1.4.2',
    fixedVersion: null,
    rootCauseCategory: null,
    rootCause: '',
    reproVerified: false,
    reproCommand: '',
    requirement: null,
    branch: null,
    branchMergedAt: null,
    mergeCommit: null,
    acceptedBy: null,
    acceptedAt: null,
    duplicateOf: null,
    closeReason: '',
    linkedCards: [],
    reopenedCount: 0,
    ddl: null,
    createdAt: '2026-12-20T10:00:00+08:00',
    updatedAt: '2026-12-20T10:00:00+08:00',
    closedAt: null,
    confirmedAt: null,
    content,
    raw: `---\nid: bug-0001\n---\n\n${content}`,
    filePath: '.gatelane/bugs/bug-0001/bug.md',
    data: {},
  };
  return { ...base, ...over };
}

const validCard = {
  id: 'B1',
  type: 'bugfix',
  status: 'backlog',
  ok: true,
  humanVerified: false,
  verifyPassed: false,
  bodyIncludesRepro: true,
  bodyIncludesRegression: true,
  issues: [],
};

describe('bug model / parse / shared deadline', () => {
  it('normalizes DDL through the shared helper used by requirements', () => {
    expect(normalizeDeadline('2026-12-31')).toBe('2026-12-31');
    expect(normalizeDeadline('2026-12-31T18:05')).toBe('2026-12-31 18:05');
    expect(normalizeDeadline('')).toBeNull();
    expect(normalizeRequirementDdl('2026-12-31 18:05')).toBe('2026-12-31 18:05');
    expect(() => normalizeDeadline('2026-02-30')).toThrow(/DDL/);
    expect(() => normalizeDeadline('tomorrow')).toThrow(/DDL/);
  });

  it('allocates sequential bug ids and validates format', () => {
    expect(nextBugId([])).toBe('bug-0001');
    expect(nextBugId(['bug-0001', 'bug-0003'])).toBe('bug-0004');
    expect(isValidBugId('bug-0001')).toBe(true);
    expect(isValidBugId('bug-1')).toBe(false);
  });

  it('parses frontmatter, serializes round-trip and keeps unknown fields + body bytes', () => {
    const bug = makeBug();
    const raw = serializeBug(bug, bug.content);
    const parsed = parseBug(raw, 'bug-0001/bug.md');
    expect(parsed.id).toBe('bug-0001');
    expect(parsed.status).toBe('new');
    expect(parsed.severity).toBe('S2');
    expect(parsed.fixMode).toBe('standard');
    expect(parsed.reproVerified).toBe(false);
    expect(parsed.content).toBe(bug.content);

    const withUnknown = raw.replace('---\n', '---\ncustom_note: keep-me\n');
    const parsedUnknown = parseBug(withUnknown, 'bug-0001/bug.md');
    expect(parsedUnknown.data.custom_note).toBe('keep-me');
    const bodyBefore = parsedUnknown.content;
    const updated = updateFrontmatterFields(parsedUnknown.raw, { ...bugFrontmatterData({ ...parsedUnknown, status: 'confirmed' }) });
    expect(updated).toContain('custom_note: keep-me');
    expect(updated).toContain('status: confirmed');
    const reparsed = parseBug(updated, 'bug-0001/bug.md');
    expect(reparsed.content).toBe(bodyBefore);
  });

  it('reads/writes bug body sections and preserves other sections', () => {
    const sections = readBugSections(baseContent());
    expect(sections.reproSteps).toContain('打开订单列表');
    expect(isSectionFilled(sections.reproSteps)).toBe(true);
    expect(isSectionFilled(sections.rootCauseAnalysis)).toBe(false);
    const ea = readExpectedActual(sections.expectedActual);
    expect(ea).toMatchObject({ expected: '导出成功返回 CSV', actual: '10 秒后超时', filled: true });
    expect(readExpectedActual('- 期望：\n- 实际：').filled).toBe(false);
    expect(renderExpectedActual('成功', '失败')).toBe('- 期望：成功\n- 实际：失败');

    const next = updateBugSections(baseContent(), {
      rootCauseAnalysis: '大结果集一次性序列化导致超时',
      fixPlan: '分批流式导出并补充回归测试',
      expectedActual: renderExpectedActual('成功', '超时'),
    });
    const s2 = readBugSections(next);
    expect(s2.rootCauseAnalysis).toBe('大结果集一次性序列化导致超时');
    expect(s2.fixPlan).toBe('分批流式导出并补充回归测试');
    expect(s2.reproSteps).toContain('打开订单列表');
    expect(readExpectedActual(s2.expectedActual)).toMatchObject({ expected: '成功', actual: '超时' });
    expect(next).toContain(`## ${BUG_SECTION_HEADINGS.phenomenon}`);
    expect(defaultBugContent('标题')).toContain('# 标题');
  });
});

describe('bug state machine', () => {
  it('allows expected actions per status and hotfix skips analyze', () => {
    const b = (status: any, fixMode: any = 'standard') => ({ status, fixMode });
    expect(canPerformBug(b('new'), 'save').ok).toBe(true);
    expect(canPerformBug(b('new'), 'confirm').ok).toBe(true);
    expect(canPerformBug(b('new'), 'analyze').ok).toBe(false);
    expect(canPerformBug(b('confirmed'), 'analyze').ok).toBe(true);
    expect(canPerformBug(b('confirmed'), 'split').ok).toBe(true);
    expect(canPerformBug(b('confirmed'), 'start').ok).toBe(false);
    expect(canPerformBug(b('analyzing'), 'start').ok).toBe(true);
    expect(canPerformBug(b('fixing'), 'submitVerify').ok).toBe(true);
    expect(canPerformBug(b('verifying'), 'mergeBranch').ok).toBe(true);
    expect(canPerformBug(b('verifying'), 'close').ok).toBe(true);
    expect(canPerformBug(b('verifying'), 'reopen').ok).toBe(false);
    expect(canPerformBug(b('closed'), 'reopen').ok).toBe(true);
    expect(canPerformBug(b('rejected'), 'reopen').ok).toBe(true);
    expect(canPerformBug(b('wontfix'), 'reopen').ok).toBe(true);
    expect(canPerformBug(b('duplicate'), 'reopen').ok).toBe(false);
    expect(canPerformBug(b('fixing'), 'save').ok).toBe(false);
    // hotfix
    expect(canPerformBug(b('confirmed', 'hotfix'), 'analyze').ok).toBe(false);
    expect(canPerformBug(b('confirmed', 'hotfix'), 'start').ok).toBe(true);
    expect(canPerformBug(b('fixing', 'hotfix'), 'submitVerify').ok).toBe(true);
  });

  it('computes progress from done + human verified cards', () => {
    expect(computeBugProgress([{ status: 'done', humanVerified: true }, { status: 'ready', humanVerified: false }])).toEqual({
      total: 2,
      done: 1,
      verified: 1,
      percent: 50,
    });
    expect(computeBugProgress([])).toEqual({ total: 0, done: 0, verified: 0, percent: 0 });
  });
});

describe('bug rules B001–B006', () => {
  it('B001 base info completeness', () => {
    expect(bugRulesFor(['B001'], makeBug())).toEqual([]);
    const missing = bugRulesFor(['B001'], makeBug({}, defaultBugContent('t')));
    expect(missing.map((f) => f.rule)).toEqual(['B001']);
    expect(missing[0].message).toContain('复现步骤');
    expect(runBugRules(makeBug({ environment: '' })).some((f) => f.rule === 'B001')).toBe(true);
  });

  it('B002 enums and hotfix severity restriction', () => {
    expect(bugRulesFor(['B002'], makeBug({ severity: 'S1', fixMode: 'hotfix' }))).toEqual([]);
    expect(bugRulesFor(['B002'], makeBug({ severity: 'S3', fixMode: 'hotfix' })).some((f) => f.message.includes('hotfix'))).toBe(true);
    expect(bugRulesFor(['B002'], makeBug({ severity: 'S9' as any })).length).toBeGreaterThan(0);
    expect(bugRulesFor(['B002'], makeBug({ fixMode: 'fast' as any })).some((f) => f.message.includes('fix_mode'))).toBe(true);
  });

  it('B003 confirm prerequisites (single-user: no owner required)', () => {
    expect(bugRulesFor(['B003'], makeBug())).toEqual([]);
    expect(bugRulesFor(['B003'], makeBug({ owner: '' }))).toEqual([]);
    const noRepro = updateBugSections(baseContent(), { reproSteps: '（待补充）' });
    expect(bugRulesFor(['B003'], makeBug({}, noRepro)).some((f) => f.message.includes('复现步骤'))).toBe(true);
    const noExpected = updateBugSections(baseContent(), { expectedActual: '- 期望：\n- 实际：' });
    expect(bugRulesFor(['B003'], makeBug({}, noExpected)).some((f) => f.message.includes('期望'))).toBe(true);
  });

  it('B004 start prerequisites: branch, bugfix card, repro/root cause/command, DAG, hotfix', () => {
    const ready = makeBug({ status: 'analyzing', branch: 'fix/bug-0001', reproVerified: true, rootCause: '一次序列化', reproCommand: 'pnpm test -- export' });
    expect(bugRulesFor(['B004'], ready, { cards: [validCard], branchExists: true })).toEqual([]);
    expect(bugRulesFor(['B004'], ready, { cards: [validCard], branchExists: false }).some((f) => f.message.includes('分支不存在'))).toBe(true);
    expect(bugRulesFor(['B004'], { ...ready, branch: null }, { cards: [validCard] }).some((f) => f.message.includes('分支'))).toBe(true);
    expect(bugRulesFor(['B004'], ready, { cards: [], branchExists: true }).some((f) => f.message.includes('修复'))).toBe(true);
    expect(
      bugRulesFor(['B004'], ready, { cards: [{ ...validCard, ok: false, issues: [{ rule: 'C015', level: 'error', message: 'x' }] }], branchExists: true }).some((f) =>
        f.message.includes('C008/C015'),
      ),
    ).toBe(true);
    expect(bugRulesFor(['B004'], { ...ready, reproVerified: false }, { cards: [validCard], branchExists: true }).some((f) => f.message.includes('repro_verified'))).toBe(true);
    expect(bugRulesFor(['B004'], { ...ready, rootCause: '' }, { cards: [validCard], branchExists: true }).some((f) => f.message.includes('根因'))).toBe(true);
    expect(bugRulesFor(['B004'], { ...ready, reproCommand: '' }, { cards: [validCard], branchExists: true }).some((f) => f.message.includes('repro_command'))).toBe(true);
    expect(
      bugRulesFor(['B004'], ready, {
        cards: [validCard],
        branchExists: true,
        dagIssues: [{ rule: 'BUG_DAG', level: 'error', message: '环' }],
      }).some((f) => f.message.includes('DAG')),
    ).toBe(true);
    // inactive in confirmed standard / fixing
    expect(bugRulesFor(['B004'], makeBug({ status: 'confirmed' }), { cards: [] })).toEqual([]);
    // hotfix: confirmed + branch + card with repro/regression flags
    const hot = makeBug({ status: 'confirmed', severity: 'S1', fixMode: 'hotfix', branch: 'fix/bug-0001' });
    expect(bugRulesFor(['B004'], hot, { cards: [validCard], branchExists: true })).toEqual([]);
    expect(
      bugRulesFor(['B004'], hot, { cards: [{ ...validCard, bodyIncludesRegression: false }], branchExists: true }).some((f) => f.message.includes('hotfix')),
    ).toBe(true);
  });

  it('B005 close gate', () => {
    const verifying = makeBug({
      status: 'verifying',
      branchMergedAt: '2026-12-20T12:00:00+08:00',
      acceptedBy: 'qa',
      fixedVersion: '1.4.3',
      rootCauseCategory: 'code',
    });
    const doneCard = { ...validCard, status: 'done', humanVerified: true, verifyPassed: true };
    expect(bugRulesFor(['B005'], verifying, { cards: [doneCard] })).toEqual([]);
    expect(bugRulesFor(['B005'], { ...verifying, branchMergedAt: null }, { cards: [doneCard] }).some((f) => f.message.includes('合并'))).toBe(true);
    // single-user mode: closing does not require an accepted_by field
    expect(bugRulesFor(['B005'], { ...verifying, acceptedBy: null }, { cards: [doneCard] })).toEqual([]);
    expect(bugRulesFor(['B005'], { ...verifying, fixedVersion: null }, { cards: [doneCard] }).some((f) => f.message.includes('修复版本'))).toBe(true);
    expect(bugRulesFor(['B005'], { ...verifying, rootCauseCategory: null }, { cards: [doneCard] }).some((f) => f.message.includes('根因分类'))).toBe(true);
    expect(bugRulesFor(['B005'], { ...verifying, rootCauseCategory: 'bad' as any }, { cards: [doneCard] }).some((f) => f.message.includes('非法'))).toBe(true);
    expect(bugRulesFor(['B005'], verifying, { cards: [{ ...doneCard, status: 'merged' }] }).some((f) => f.message.includes('未验收完毕'))).toBe(true);
    expect(bugRulesFor(['B005'], verifying, { cards: [{ ...doneCard, humanVerified: false }] }).some((f) => f.message.includes('人工验证'))).toBe(true);
    expect(bugRulesFor(['B005'], verifying, { cards: [{ ...doneCard, verifyPassed: false }] }).some((f) => f.message.includes('verify'))).toBe(true);
    expect(bugRulesFor(['B005'], verifying, { cards: [] }).some((f) => f.message.includes('关联修复任务卡'))).toBe(true);
    // inactive outside verifying
    expect(bugRulesFor(['B005'], makeBug({ status: 'closed' }), { cards: [] })).toEqual([]);
  });

  it('B006 reject/duplicate/wontfix reason and duplicate_of validation', () => {
    expect(bugRulesFor(['B006'], makeBug({ status: 'rejected', closeReason: '非缺陷' }), { reason: '非缺陷' })).toEqual([]);
    expect(bugRulesFor(['B006'], makeBug({ status: 'rejected' }), { reason: '' }).some((f) => f.message.includes('原因'))).toBe(true);
    expect(bugRulesFor(['B006'], makeBug({ status: 'duplicate', duplicateOf: 'bug-0002' }), { reason: '重复', otherBugIds: ['bug-0002'] })).toEqual([]);
    expect(bugRulesFor(['B006'], makeBug({ status: 'duplicate', duplicateOf: 'bug-0001' }), { reason: '重复', otherBugIds: ['bug-0002'] }).length).toBeGreaterThan(0);
    expect(bugRulesFor(['B006'], makeBug({ status: 'duplicate', duplicateOf: 'bug-0009' }), { reason: '重复', otherBugIds: ['bug-0002'] }).some((f) => f.message.includes('不存在'))).toBe(true);
    expect(bugRulesFor(['B006'], makeBug({ status: 'duplicate', duplicateOf: null }), { reason: '重复' }).some((f) => f.message.includes('duplicate_of'))).toBe(true);
  });
});
