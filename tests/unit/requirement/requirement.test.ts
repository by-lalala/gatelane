import { describe, it, expect } from 'vitest';
import { nextRequirementId, parseRequirement, serializeRequirement, isValidRequirementId } from '../../../src/core/requirement/parse';
import { canPerform, checkRequirementComplete, computeRequirementProgress, effectiveStatus, stepStates } from '../../../src/core/requirement/status';
import { optimizeRequirementBuiltin, buildOptimizePrompt, aiOptimizerLabel } from '../../../src/core/requirement/optimize';
import { buildSplitPacket, BUILTIN_SPLIT_INSTRUCTIONS } from '../../../src/core/requirement/split';
import { prepareRequirementCards, previewSplitResult, extractCardBlocks } from '../../../src/core/requirement/cards';
import { parseWorkspaceConfig } from '../../../src/core/workspace/schema';
import { defaultConfig } from '../../../src/core/config/schema';
import type { Card } from '../../../src/core/model/card';
import { normalizeRequirementDdl, type RequirementMeta } from '../../../src/core/requirement/model';

function meta(over: Partial<RequirementMeta> = {}): RequirementMeta {
  return {
    id: 'req-0001',
    title: '订单导出支持状态筛选',
    project: 'order-service',
    status: 'draft',
    owner: 'tester',
    createdAt: '2026-12-20T10:00:00+08:00',
    updatedAt: '2026-12-20T10:00:00+08:00',
    aiState: 'none',
    ...over,
  };
}

describe('requirement: parse & id', () => {
  it('increments requirement ids in req-NNNN form', () => {
    expect(nextRequirementId([])).toBe('req-0001');
    expect(nextRequirementId(['req-0001', 'req-0007'])).toBe('req-0008');
    expect(isValidRequirementId('req-0012')).toBe(true);
    expect(isValidRequirementId('req-1')).toBe(false);
    expect(isValidRequirementId('../evil')).toBe(false);
  });

  it('round-trips requirement markdown through serialize/parse', () => {
    const m = meta({ aiState: 'done', aiOptimizer: 'builtin', aiOptimizedAt: '2026-12-20T11:00:00+08:00', status: 'ai_review', sourceName: 'draft.md' });
    const raw = serializeRequirement(m, '# 标题\n\n正文 **内容**\n');
    const parsed = parseRequirement(raw, '.gatelane/requirements/req-0001/requirement.md');
    expect(parsed.id).toBe('req-0001');
    expect(parsed.title).toBe(m.title);
    expect(parsed.status).toBe('ai_review');
    expect(parsed.aiState).toBe('done');
    expect(parsed.aiOptimizer).toBe('builtin');
    expect(parsed.sourceName).toBe('draft.md');
    expect(parsed.content).toContain('正文 **内容**');
  });

  it('normalizes manually entered DDL (deadline) values and round-trips the ddl frontmatter field', () => {
    expect(normalizeRequirementDdl(null)).toBeNull();
    expect(normalizeRequirementDdl('')).toBeNull();
    expect(normalizeRequirementDdl('   ')).toBeNull();
    expect(normalizeRequirementDdl(' 2026-12-31 ')).toBe('2026-12-31');
    expect(normalizeRequirementDdl('2026-12-31 18:05')).toBe('2026-12-31 18:05');
    expect(normalizeRequirementDdl('2026-12-31T18:05')).toBe('2026-12-31 18:05');
    expect(() => normalizeRequirementDdl('2026-02-30')).toThrow(/DDL/);
    expect(() => normalizeRequirementDdl('2026/12/31')).toThrow(/DDL/);
    expect(() => normalizeRequirementDdl('2026-12-31 25:00')).toThrow(/DDL/);

    const raw = serializeRequirement(meta({ ddl: '2026-12-31 18:00' }), '# 标题\n');
    expect(raw).toContain('ddl:');
    const parsed = parseRequirement(raw, '.gatelane/requirements/req-0001/requirement.md');
    expect(parsed.ddl).toBe('2026-12-31 18:00');
    const noDdl = parseRequirement(serializeRequirement(meta(), '# 标题\n'), '.gatelane/requirements/req-0001/requirement.md');
    expect(noDdl.ddl).toBeNull();
  });
});

describe('requirement: state machine & progress', () => {
  it('canPerform enforces the draft → AI 优化 → 确认 → 任务拆分 → 开发中 pipeline', () => {
    const draft = meta();
    expect(canPerform(draft, 'save').ok).toBe(true);
    expect(canPerform(draft, 'ai-optimize').ok).toBe(true);
    expect(canPerform(draft, 'confirm').ok).toBe(false);
    expect(canPerform(draft, 'confirm').reason).toContain('AI 优化');
    expect(canPerform(draft, 'split').ok).toBe(false);
    expect(canPerform(draft, 'split').reason).toContain('人工确认');
    expect(canPerform(draft, 'import-cards').ok).toBe(false);
    expect(canPerform(draft, 'start').ok).toBe(false);

    const running = meta({ status: 'ai_review', aiState: 'running' });
    expect(canPerform(running, 'save').ok).toBe(false);
    expect(canPerform(running, 'ai-optimize').ok).toBe(false);
    expect(canPerform(running, 'confirm').ok).toBe(false);

    const review = meta({ status: 'ai_review', aiState: 'done' });
    expect(canPerform(review, 'save').ok).toBe(true);
    expect(canPerform(review, 'ai-optimize').ok).toBe(true);
    expect(canPerform(review, 'confirm').ok).toBe(true);
    expect(canPerform(review, 'split').ok).toBe(false);

    const confirmed = meta({ status: 'confirmed', aiState: 'done' });
    expect(canPerform(confirmed, 'save').ok).toBe(false);
    expect(canPerform(confirmed, 'split').ok).toBe(true);
    expect(canPerform(confirmed, 'import-cards').ok).toBe(false);

    const splitting = meta({ status: 'splitting', aiState: 'done' });
    expect(canPerform(splitting, 'submit-split').ok).toBe(true);
    expect(canPerform(splitting, 'import-cards').ok).toBe(true);
    expect(canPerform(splitting, 'start').ok).toBe(true);
    expect(canPerform(splitting, 'split').ok).toBe(false);
    expect(canPerform(draft, 'submit-split').ok).toBe(false);

    const developing = meta({ status: 'developing', aiState: 'done' });
    expect(canPerform(developing, 'start').ok).toBe(false);
    expect(canPerform(developing, 'save').ok).toBe(false);
    expect(canPerform(developing, 'complete').ok).toBe(true);
    expect(canPerform(splitting, 'complete').ok).toBe(false);
    expect(canPerform(draft, 'complete').ok).toBe(false);
  });

  it('counts only 验收完毕 (done) cards as done; requirement is not auto-completed', () => {
    const linked = [{ status: 'merged' }, { status: 'in_progress' }, { status: 'blocked' }, { status: 'ready' }];
    const p = computeRequirementProgress(linked);
    // merged awaits acceptance, so it counts as in-progress rather than done
    expect(p).toMatchObject({ total: 4, done: 0, inProgress: 2, blocked: 1, todo: 1, percent: 0, allDone: false });
    expect(effectiveStatus(meta({ status: 'developing' }), linked)).toBe('developing');
    const mixed = [{ status: 'done' }, { status: 'merged' }, { status: 'reviewed' }];
    expect(computeRequirementProgress(mixed)).toMatchObject({ total: 3, done: 1, inProgress: 2, percent: 33, allDone: false });
    const doneAll = [{ status: 'done' }, { status: 'done' }];
    expect(computeRequirementProgress(doneAll)).toMatchObject({ done: 2, percent: 100, allDone: true });
    // no auto promotion: human must confirm 开发完毕 explicitly
    expect(effectiveStatus(meta({ status: 'developing' }), doneAll)).toBe('developing');
    expect(effectiveStatus(meta({ status: 'completed' }), doneAll)).toBe('completed');
    expect(computeRequirementProgress([])).toMatchObject({ total: 0, percent: 0, allDone: false });
  });

  it('checkRequirementComplete requires every card done AND human-verified', () => {
    expect(checkRequirementComplete([])).toMatchObject({ ok: false });
    expect(checkRequirementComplete([]).blockers[0]).toContain('没有关联任务卡');
    const notDone = checkRequirementComplete([{ id: 'R1', status: 'merged', humanVerified: false }]);
    expect(notDone.ok).toBe(false);
    expect(notDone.blockers[0]).toContain('尚未验收完毕');
    const noHuman = checkRequirementComplete([
      { id: 'R1', status: 'done', humanVerified: true },
      { id: 'R2', status: 'done', humanVerified: false },
    ]);
    expect(noHuman.ok).toBe(false);
    expect(noHuman.blockers).toHaveLength(1);
    expect(noHuman.blockers[0]).toContain('R2');
    expect(noHuman.blockers[0]).toContain('人工验证');
    expect(checkRequirementComplete([
      { id: 'R1', status: 'done', humanVerified: true },
      { id: 'R2', status: 'done', humanVerified: true },
    ])).toEqual({ ok: true, blockers: [] });
  });

  it('stepStates marks completed steps and current step', () => {
    const steps = stepStates('splitting');
    expect(steps.map((s) => s.label)).toEqual(['草稿', 'AI 优化', '已确认', '任务拆分', '开发中', '开发完毕']);
    expect(steps.map((s) => (s.active ? s.key : s.done ? 'done' : '-')))
      .toEqual(['done', 'done', 'done', 'splitting', '-', '-']);
  });
});

describe('requirement: builtin AI optimizer & split packet', () => {
  const draft = ['# 订单导出增强', '', '支持按状态筛选后导出 CSV。', '- 新增筛选参数 status', '- 导出接口兼容旧调用'].join('\n');

  it('fills all canonical sections, preserves original points, is deterministic and reviewable', () => {
    const out1 = optimizeRequirementBuiltin({ title: '订单导出增强', project: 'order-service', projectName: '订单服务', content: draft });
    const out2 = optimizeRequirementBuiltin({ title: '订单导出增强', project: 'order-service', projectName: '订单服务', content: draft });
    expect(out1).toBe(out2);
    expect(out1.startsWith('# 订单导出增强')).toBe(true);
    expect(out1).toContain('AI 优化补充');
    expect(out1).toContain('请人工审阅');
    for (const h of ['## 背景与问题', '## 目标', '## 非目标', '## 功能范围（用户故事）', '## 验收标准', '## 边界与异常', '## 待确认问题']) {
      expect(out1).toContain(h);
      expect(out1.split(h).length - 1).toBe(1);
    }
    expect(out1).toContain('新增筛选参数 status');
    expect(out1).toContain('导出接口兼容旧调用');
    expect(out1).toContain('订单服务（order-service）');
    expect(out1).toContain('Given');
  });

  it('keeps existing sections and only fills missing/placeholder ones', () => {
    const existing = ['# 订单导出增强', '', '## 背景与问题', '运营每天对账需要按状态筛选订单，目前只能手工筛选后复制。', '', '## 验收标准', '- Given 有导出权限 When 选择状态并导出 Then 返回的 CSV 仅包含该状态订单'].join('\n');
    const out = optimizeRequirementBuiltin({ title: '订单导出增强', project: 'order-service', content: existing });
    expect(out).toContain('运营每天对账需要按状态筛选订单');
    expect(out).toContain('Given 有导出权限 When 选择状态并导出');
    expect(out.split('## 背景与问题').length - 1).toBe(1);
    expect(out).toContain('## 非目标');
    expect(out).toContain('## 待确认问题');
  });

  it('buildOptimizePrompt includes the requirement & hard constraints', () => {
    const prompt = buildOptimizePrompt({ title: '订单导出增强', project: 'order-service', content: draft });
    expect(prompt).toContain('订单导出增强');
    expect(prompt).toContain('order-service');
    expect(prompt).toContain('Given/When/Then');
    expect(prompt).toContain('新增筛选参数 status');
    expect(aiOptimizerLabel('builtin')).toContain('内置');
    expect(aiOptimizerLabel('command')).toContain('外部');
  });

  it('buildSplitPacket embeds requirement, project folder, constraints and import instructions', () => {
    const packet = buildSplitPacket({
      meta: { id: 'req-0001', title: '订单导出增强', project: 'order-service' },
      content: '# 订单导出增强\n\n确认后的需求正文',
      projectFolder: 'projects/order-service',
      projectName: '订单服务',
    });
    expect(packet).toContain('# 拆卡指令包 · 订单导出增强（req-0001）');
    expect(packet).toContain('projects/order-service');
    expect(packet).toContain('确认后的需求正文');
    expect(packet).toContain(BUILTIN_SPLIT_INSTRUCTIONS.split('\n')[0]);
    expect(packet).toContain('requirement: req-0001');
    expect(packet).toContain('gatelane requirement import-cards req-0001');
    expect(packet).toContain('projects/order-service/.gatelane/cards');
    // requirement-specific instructions: use the confirmed requirement (not specs) and write split-result.md
    expect(packet).toContain('输入就是本指令包中「需求文档（已确认）」的完整内容');
    expect(packet).toContain('split-result.md');
    expect(packet).not.toContain('输入是冻结后的规格');
    expect(packet).not.toContain('gatelane card import <file> --dry-run');
    expect(packet).toContain('不要用 bugfix');
    const withIds = buildSplitPacket({
      meta: { id: 'req-0001', title: 'T', project: 'p' },
      content: 'c',
      projectFolder: 'p',
      existingCardIds: ['T1', 'T2'],
    });
    expect(withIds).toContain('## 项目已有任务卡 ID（新卡 ID 必须避开，不可复用）');
    expect(withIds).toContain('T1、T2');
    const withTpl = buildSplitPacket({
      meta: { id: 'req-0001', title: 'T', project: 'p' },
      content: 'c',
      projectFolder: 'p',
      promptTemplate: 'CUSTOM TEMPLATE CONTENT',
    });
    expect(withTpl).toContain('CUSTOM TEMPLATE CONTENT');
  });
});

describe('requirement: card import validation', () => {
  const config = defaultConfig();
  const mkCardBlock = (id: string, extra: string[] = []): string =>
    ['---', `id: ${id}`, `title: Card ${id}`, 'type: feature', 'status: backlog', 'risk: low', 'size: S', `depends_on: []`, 'write_scope:', `  - src/${id.toLowerCase()}/**`, 'acceptance:', '  - id: AC1', '    text: "返回 200 且包含 status 列"', '    verify: "cmd:0"', 'verify_commands:', '  - npm test', 'out_of_scope:', '  - 不改前端', ...extra, '---', '', '## 目标与背景', '正文', ''].join('\n');

  function baseCard(id: string, requirement: string | null): Card {
    return {
      id,
      title: `Card ${id}`,
      type: 'feature',
      status: 'backlog',
      risk: 'low',
      size: 'S',
      dependsOn: [],
      writeScope: [`src/${id.toLowerCase()}/**`],
      readOnly: [],
      contractRefs: [],
      acceptance: [{ id: 'AC1', text: '返回 200', verify: 'cmd:0' }],
      verifyCommands: ['npm test'],
      outOfScope: ['x'],
      estimatedFiles: 2,
      reviewer: null,
      requirement,
      plan: { required: false },
      body: '',
      filePath: '',
      rawData: {},
    };
  }

  it('attaches requirement field and passes valid multi-card markdown', () => {
    const md = [mkCardBlock('R1'), mkCardBlock('R2').replace('depends_on: []', 'depends_on: [R1]')].join('\n');
    const res = prepareRequirementCards({ raw: md, requirementId: 'req-0001', projectCards: [], config, specs: {} });
    expect(res.errors).toBe(0);
    expect(res.cards).toHaveLength(2);
    expect(res.cards[0].ok).toBe(true);
    expect(res.cards[0].card.requirement).toBe('req-0001');
    expect(res.cards[0].raw).toContain('requirement: req-0001');
    expect(res.cards[1].card.dependsOn).toEqual(['R1']);
    expect(res.cards[0].isUpdate).toBe(false);
  });

  it('rejects conflicting requirement field, id collision with other requirement, and vague AC', () => {
    const conflicting = mkCardBlock('R1', ['requirement: req-0099']);
    const res1 = prepareRequirementCards({ raw: conflicting, requirementId: 'req-0001', projectCards: [], config, specs: {} });
    expect(res1.errors).toBeGreaterThan(0);
    expect(res1.issues.some((i) => i.rule === 'IMPORT' && i.message.includes('不一致'))).toBe(true);

    const res2 = prepareRequirementCards({ raw: mkCardBlock('R1'), requirementId: 'req-0001', projectCards: [baseCard('R1', 'req-0002')], config, specs: {} });
    expect(res2.errors).toBeGreaterThan(0);
    expect(res2.issues.some((i) => i.rule === 'IMPORT' && i.message.includes('已被项目中的其他任务占用'))).toBe(true);

    const vague = mkCardBlock('R9').replace('返回 200 且包含 status 列', '体验流畅');
    const res3 = prepareRequirementCards({ raw: vague, requirementId: 'req-0001', projectCards: [], config, specs: {} });
    expect(res3.errors).toBeGreaterThan(0);
    expect(res3.issues.some((i) => i.rule === 'C003')).toBe(true);

    const empty = prepareRequirementCards({ raw: 'nothing here', requirementId: 'req-0001', projectCards: [], config, specs: {} });
    expect(empty.errors).toBe(1);
    expect(empty.issues[0].rule).toBe('IMPORT');
  });

  it('allows overwriting an existing card that belongs to the same requirement', () => {
    const res = prepareRequirementCards({
      raw: mkCardBlock('R1'),
      requirementId: 'req-0001',
      projectCards: [baseCard('R1', 'req-0001')],
      config,
      specs: {},
    });
    expect(res.errors).toBe(0);
    expect(res.cards[0].isUpdate).toBe(true);
  });

  it('previews split-result candidates without mutating project: collisions, vague AC and duplicate ids are flagged', () => {
    const md = [mkCardBlock('R1'), mkCardBlock('R2').replace('返回 200 且包含 status 列', '体验流畅')].join('\n');
    const preview = previewSplitResult({
      raw: md,
      requirementId: 'req-0001',
      projectCards: [baseCard('R1', 'req-0002')],
      config,
      specs: {},
    });
    expect(preview.candidates).toHaveLength(2);
    expect(preview.okCount).toBe(0);
    expect(preview.errors).toBe(2);
    expect(preview.candidates[0]).toMatchObject({ id: 'R1', ok: false, acceptanceCount: 1 });
    expect(preview.candidates[0].issues.some((i) => i.rule === 'IMPORT' && i.message.includes('已被项目中的其他任务占用'))).toBe(true);
    // candidate markdown is the raw block from split-result (requirement field injected only on import)
    expect(preview.candidates[0].markdown).not.toContain('requirement: req-0001');
    expect(preview.candidates[1].ok).toBe(false);
    expect(preview.candidates[1].issues.some((i) => i.rule === 'C003')).toBe(true);

    const dup = previewSplitResult({
      raw: [mkCardBlock('R9'), mkCardBlock('R9')].join('\n'),
      requirementId: 'req-0001',
      projectCards: [],
      config,
      specs: {},
    });
    expect(dup.candidates.every((c) => !c.ok)).toBe(true);
    expect(dup.issues.some((i) => i.rule === 'IMPORT' && i.message.includes('重复'))).toBe(true);

    expect(extractCardBlocks('no cards here')).toEqual([]);
    const empty = previewSplitResult({ raw: 'nothing', requirementId: 'req-0001', projectCards: [], config, specs: {} });
    expect(empty.candidates).toEqual([]);
    expect(empty.errors).toBe(1);
  });
});

describe('workspace: schema parsing', () => {
  it('defaults when empty and parses roots / ai config', () => {
    const empty = parseWorkspaceConfig(null, 'demo');
    expect(empty.ok).toBe(true);
    expect(empty.config).toMatchObject({ name: 'demo', includeSelf: true, projectsRoot: [], ai: { command: '', timeoutSeconds: 180 } });

    const raw = ['version: 1', 'name: 我的研发工作台', 'projects_root: [".", "examples"]', 'include_self: false', 'ai:', '  command: "node optimize.mjs {input} {output}"', '  timeout_seconds: 60', 'projects:', '  - id: alpha', '    path: projects/alpha'].join('\n');
    const parsed = parseWorkspaceConfig(raw, 'ws');
    expect(parsed.ok).toBe(true);
    expect(parsed.config.name).toBe('我的研发工作台');
    expect(parsed.config.projectsRoot).toEqual(['.', 'examples']);
    expect(parsed.config.includeSelf).toBe(false);
    expect(parsed.config.ai).toEqual({ command: 'node optimize.mjs {input} {output}', timeoutSeconds: 60 });
    expect(parsed.config.projects).toEqual([{ id: 'alpha', path: 'projects/alpha' }]);

    const single = parseWorkspaceConfig('projects_root: examples', 'ws');
    expect(single.config.projectsRoot).toEqual(['examples']);

    const bad = parseWorkspaceConfig('ai:\n  timeout_seconds: 1\nunknown: 1\n', 'ws');
    expect(bad.ok).toBe(false);
    expect(bad.issues.some((i) => i.rule === 'WORKSPACE')).toBe(true);
  });
});
