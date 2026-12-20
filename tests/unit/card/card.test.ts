import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { Card } from '../../../src/core/model/card';
import { runCardRules, computePlanRequired } from '../../../src/core/rules/card/rules';
import { checkCard } from '../../../src/core/card/check';
import { parseCard, cardFileName, sha256Hex } from '../../../src/core/card/parse';
import { splitCardBlocks } from '../../../src/core/card/import';
import { defaultConfig } from '../../../src/core/config/schema';
import { fixtureDir } from '../../helpers/repo';

const config = defaultConfig();
const specs = { 'order-export': { status: 'frozen', version: 1 } };

function makeCard(over: Partial<Card> = {}, rawData: Record<string, any> = {}): Card {
  const base: Card = {
    id: 'T1',
    title: 'Demo card',
    type: 'feature',
    status: 'backlog',
    risk: 'low',
    size: 'M',
    dependsOn: [],
    writeScope: ['src/a.ts'],
    readOnly: [],
    contractRefs: [],
    acceptance: [{ id: 'AC1', text: '返回 200 并写入一条记录', verify: 'cmd:0' }],
    verifyCommands: ['npm test'],
    outOfScope: ['不改前端'],
    estimatedFiles: 2,
    reviewer: null,
    plan: { required: false },
    body: '## 目标与背景\n...\n',
    filePath: 'cards/T1-demo.md',
    rawData: {
      id: 'T1',
      title: 'Demo card',
      type: 'feature',
      status: 'backlog',
      risk: 'low',
      size: 'M',
      acceptance: [{}],
      verify_commands: ['npm test'],
      out_of_scope: ['不改前端'],
      ...rawData,
    },
  };
  return { ...base, ...over };
}

function ruleIds(card: Card, opts: { planText?: string; allCardIds?: string[]; specs?: any; bugIds?: string[] } = {}): string[] {
  return runCardRules(card, {
    config,
    allCardIds: opts.allCardIds ?? ['T1', 'T2'],
    specs: opts.specs ?? specs,
    planText: opts.planText ?? null,
    ...(opts.bugIds ? { bugIds: opts.bugIds } : {}),
  }).map((f) => f.rule);
}

describe('card rules C001–C014', () => {
  it('clean card has no findings', () => {
    expect(ruleIds(makeCard())).toEqual([]);
  });

  it('C001 required fields and types', () => {
    const c = makeCard({}, { verify_commands: undefined, type: 'unknown' });
    const ids = ruleIds(c);
    expect(ids).toContain('C001');
    expect(ids.filter((x) => x === 'C001').length).toBeGreaterThanOrEqual(2);
  });

  it('C002 AC count bounds', () => {
    const eight = Array.from({ length: 8 }, (_, i) => ({ id: `AC${i + 1}`, text: '返回 200', verify: 'cmd:0' }));
    expect(ruleIds(makeCard({ acceptance: eight }))).toContain('C002');
    expect(ruleIds(makeCard({ acceptance: [] }))).toContain('C002');
  });

  it('C003 AC text, vague words and verify refs', () => {
    expect(ruleIds(makeCard({ acceptance: [{ id: 'AC1', text: '体验流畅', verify: 'cmd:0' }] }))).toContain('C003');
    expect(ruleIds(makeCard({ acceptance: [{ id: 'AC1', text: '返回 200', verify: 'cmd:9' }] }))).toContain('C003');
    expect(ruleIds(makeCard({ acceptance: [{ id: 'AC1', text: '返回 200', verify: 'bad' }] }))).toContain('C003');
    expect(ruleIds(makeCard({ acceptance: [{ id: 'AC1', text: '返回 200', verify: 'manual' }] }))).not.toContain('C003');
  });

  it('C004 out_of_scope must not be empty', () => {
    expect(ruleIds(makeCard({ outOfScope: [] }))).toContain('C004');
  });

  it('C005 write_scope and verify_commands for implementation cards', () => {
    expect(ruleIds(makeCard({ writeScope: [] }))).toContain('C005');
    expect(ruleIds(makeCard({ verifyCommands: [] }))).toContain('C005');
    expect(ruleIds(makeCard({ type: 'docs', writeScope: [], verifyCommands: [] }))).not.toContain('C005');
  });

  it('C006 dependency exists and not self', () => {
    expect(ruleIds(makeCard({ dependsOn: ['T9'] }))).toContain('C006');
    expect(ruleIds(makeCard({ dependsOn: ['T1'] }))).toContain('C006');
    expect(ruleIds(makeCard({ dependsOn: ['T2'] }))).not.toContain('C006');
  });

  it('C007 contract refs must be frozen and version-matched', () => {
    expect(ruleIds(makeCard({ contractRefs: [{ spec: 'order-export', version: 2 }] }))).toContain('C007');
    expect(ruleIds(makeCard({ contractRefs: [{ spec: 'missing', version: 1 }] }))).toContain('C007');
    expect(ruleIds(makeCard({ contractRefs: [{ spec: 'draft-spec', version: 1 }] }), { specs: { 'draft-spec': { status: 'draft', version: 1 } } })).toContain('C007');
    expect(ruleIds(makeCard({ contractRefs: [{ spec: 'order-export', version: 1 }] }))).not.toContain('C007');
  });

  it('C008 bugfix needs 复现步骤 and 回归测试', () => {
    const c = makeCard({ type: 'bugfix', body: '## 目标与背景\n修复问题' });
    expect(ruleIds(c).filter((x) => x === 'C008').length).toBe(2);
    const ok = makeCard({ type: 'bugfix', body: '## 复现步骤\n1. ...\n## 回归测试\n- test' });
    expect(ruleIds(ok)).not.toContain('C008');
  });

  it('C015 bugfix links an existing bug, no requirement conflict, root cause + regression test', () => {
    const body = '## 复现步骤\n1. ...\n## 根因分析\nx\n## 回归测试\n- test';
    const valid = makeCard({ type: 'bugfix', body, bug: 'bug-0001' });
    expect(ruleIds(valid, { bugIds: ['bug-0001'] })).not.toContain('C015');
    // missing bug
    expect(ruleIds(makeCard({ type: 'bugfix', body }))).toContain('C015');
    // nonexistent bug when bugIds context is provided
    expect(ruleIds(makeCard({ type: 'bugfix', body, bug: 'bug-0009' }), { bugIds: ['bug-0001'] })).toContain('C015');
    // cannot set requirement and bug together
    expect(ruleIds(makeCard({ type: 'bugfix', body, bug: 'bug-0001', requirement: 'req-0001' }), { bugIds: ['bug-0001'] })).toContain('C015');
    // missing root cause / regression test keyword
    expect(ruleIds(makeCard({ type: 'bugfix', body: '## 复现步骤\n1. ...', bug: 'bug-0001' }), { bugIds: ['bug-0001'] }).filter((x) => x === 'C015').length).toBeGreaterThanOrEqual(2);
    // non-bugfix card with bug field is rejected
    expect(ruleIds(makeCard({ bug: 'bug-0001' }), { bugIds: ['bug-0001'] })).toContain('C015');
    // parser reads bug field
    const parsed = parseCard('---\nid: B1\ntitle: fix\ntype: bugfix\nbug: bug-0001\n---\nbody', 'cards/B1-fix.md');
    expect(parsed.card.bug).toBe('bug-0001');
  });

  it('C009 refactor needs 行为不变 and 测试保护', () => {
    expect(ruleIds(makeCard({ type: 'refactor', body: 'nothing' })).filter((x) => x === 'C009').length).toBe(2);
    expect(ruleIds(makeCard({ type: 'refactor', body: '行为不变，由现有测试保护：测试保护覆盖' }))).not.toContain('C009');
  });

  it('C010 high risk requires reviewer', () => {
    expect(ruleIds(makeCard({ risk: 'high', reviewer: null }))).toContain('C010');
    expect(ruleIds(makeCard({ risk: 'high', reviewer: 'stuart' }))).not.toContain('C010');
  });

  it('C011 spike must not declare writes or deploy commands', () => {
    expect(ruleIds(makeCard({ type: 'spike', writeScope: ['src/a.ts'] }))).toContain('C011');
    expect(ruleIds(makeCard({ type: 'spike', writeScope: [], verifyCommands: ['npm run deploy'] }))).toContain('C011');
    expect(ruleIds(makeCard({ type: 'spike', writeScope: [], verifyCommands: ['npm test'] }))).not.toContain('C011');
  });

  it('C012 warns on large size / estimated files', () => {
    expect(ruleIds(makeCard({ size: 'L' }))).toContain('C012');
    expect(ruleIds(makeCard({ estimatedFiles: 12 }))).toContain('C012');
  });

  it('C013 plan file paths outside write_scope warn', () => {
    expect(ruleIds(makeCard(), { planText: '修改文件：src/other/file.ts' })).toContain('C013');
    expect(ruleIds(makeCard(), { planText: '修改文件：src/a.ts' })).not.toContain('C013');
  });

  it('C014 size S granularity self-consistency', () => {
    const acs = Array.from({ length: 4 }, (_, i) => ({ id: `AC${i + 1}`, text: '返回 200', verify: 'cmd:0' }));
    expect(ruleIds(makeCard({ size: 'S', acceptance: acs }))).toContain('C014');
    expect(ruleIds(makeCard({ size: 'S', acceptance: acs.slice(0, 2), writeScope: ['src/a.ts'] }))).not.toContain('C014');
  });
});

describe('card: plan.required, parse, import', () => {
  it('computePlanRequired follows plan.mode', () => {
    expect(computePlanRequired({ type: 'contract', risk: 'low' }, config)).toBe(true);
    expect(computePlanRequired({ type: 'feature', risk: 'high' }, config)).toBe(true);
    expect(computePlanRequired({ type: 'feature', risk: 'medium' }, config)).toBe(false);
    expect(computePlanRequired({ type: 'feature', risk: 'low' }, { ...config, plan: { mode: 'always' } })).toBe(true);
    expect(computePlanRequired({ type: 'contract', risk: 'high' }, { ...config, plan: { mode: 'never' } })).toBe(false);
  });

  it('parses fixture cards and passes checkCard', () => {
    const raw = fs.readFileSync(path.join(fixtureDir, '.gatelane', 'cards', 'T2-order-export-backend.md'), 'utf8');
    const parsed = parseCard(raw, 'T2-order-export-backend.md');
    expect(parsed.card.id).toBe('T2');
    expect(parsed.card.dependsOn).toEqual(['T1']);
    expect(parsed.card.contractRefs).toEqual([{ spec: 'order-export', version: 1 }]);
    expect(parsed.hash).toBe(sha256Hex(raw));
    const res = checkCard(parsed.card, { config, allCardIds: ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'], specs }, parsed.parseIssues);
    expect(res.ok).toBe(true);
    expect(res.planRequired).toBe(false);
    expect(cardFileName({ id: 'T2', title: 'Backend CSV export core' })).toBe('T2-backend-csv-export-core.md');
  });

  it('splits multi-card markdown blocks from split-cards output', () => {
    const md = [
      '# 拆卡结果',
      '---',
      'id: T1',
      'title: 契约',
      'type: contract',
      '---',
      '## 目标与背景',
      '契约正文',
      '---',
      'id: T2',
      'title: 实现',
      'type: feature',
      '---',
      '## 目标与背景',
      '实现正文',
      '## 依赖分层',
      '- Wave 1: T1',
    ].join('\n');
    const blocks = splitCardBlocks(md);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].data.id).toBe('T1');
    expect(blocks[1].data.id).toBe('T2');
    expect(blocks[0].block).toContain('契约正文');
    expect(blocks[1].block).not.toContain('依赖分层');
    const parsed = parseCard(blocks[1].block, 'cards/T2-impl.md');
    expect(parsed.card.id).toBe('T2');
    expect(parsed.card.body).toContain('实现正文');
  });
});
