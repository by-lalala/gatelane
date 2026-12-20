import { describe, it, expect } from 'vitest';
import { evaluateGate } from '../../../src/core/gate/engine';
import { renderGateMarkdown } from '../../../src/core/gate/report';
import { parseUnifiedDiff, buildDiffFiles } from '../../../src/core/gate/diff';
import { parseNameStatus } from '../../../src/adapters/git/git';
import { defaultConfig } from '../../../src/core/config/schema';
import type { Card } from '../../../src/core/model/card';
import type { DiffFile } from '../../../src/core/gate/diff';
import type { GateRuleContext } from '../../../src/core/rules/gate/rules';

const config = defaultConfig(); // scope/test/contract/evidence/secrets/protected/conflict block; debug/docs/size warn

function card(over: Partial<Card> = {}): Card {
  return {
    id: 'T2',
    title: 'Backend CSV export core',
    type: 'feature',
    status: 'in_progress',
    risk: 'medium',
    size: 'M',
    dependsOn: [],
    writeScope: ['src/features/order-export/exportCsv.ts', 'src/features/order-export/exportCsv.test.ts', 'src/server/routes/order-export.ts'],
    readOnly: [],
    contractRefs: [{ spec: 'order-export', version: 1 }],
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

function df(path: string, added: string[] = [], removed: string[] = [], status: DiffFile['status'] = 'M'): DiffFile {
  const addedLines = added.map((content, i) => ({ content, line: i + 1 }));
  const removedLines = removed.map((content, i) => ({ content, line: i + 1 }));
  return { path, status, added: addedLines, removed: removedLines, addedCount: addedLines.length, removedCount: removedLines.length };
}

function ctx(over: Partial<GateRuleContext> = {}): GateRuleContext {
  return {
    config,
    card: card(),
    head: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    base: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    files: [df('src/features/order-export/exportCsv.ts', ['export const a = 1;'])],
    contractRegistry: [],
    evidence: {
      card: 'T2',
      head_sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      branch: 'feat/t2',
      started_at: '',
      finished_at: '',
      passed: true,
      commands: [{ index: 0, cmd: 'npm test', exit_code: 0, duration_ms: 1, output_tail: '' }],
    },
    manual: { card: 'T2', confirmations: [{ ac: 'AC2', confirmed_by: 'stuart', confirmed_at: '2026-12-20T11:30:00+08:00' }] },
    specs: { 'order-export': { status: 'frozen', version: 1 } },
    skipVerifyCheck: false,
    contractCardScopes: [],
    ...over,
  };
}

function runRule(rule: string, c: GateRuleContext, opts: any = {}) {
  return evaluateGate(c, c.config, { onlyRules: [rule], ...opts });
}

describe('gate: G001–G012 hit & pass cases', () => {
  it('G012 bugfix requires regression test evidence', () => {
    const bugfix = card({ type: 'bugfix', verifyCommands: ['pnpm build'], body: '## 复现步骤\nx\n## 根因分析\ny\n## 回归测试\nz' });
    const hit = runRule('G012', ctx({ card: bugfix, files: [df('src/features/order-export/exportCsv.ts', ['x'])] }));
    expect(hit.block).toBe(1);
    expect(hit.report.violations.some((v) => v.rule === 'G012')).toBe(true);
    // test file touched satisfies G012
    const withTest = runRule('G012', ctx({ card: bugfix, files: [df('src/features/order-export/exportCsv.test.ts', ['it("regression", () => {})'])] }));
    expect(withTest.report.passed).toBe(true);
    // regression command + passed evidence satisfies G012
    const withCmd = runRule('G012', ctx({ card: card({ type: 'bugfix', verifyCommands: ['pnpm test -- tests/export.test.ts'] }), files: [df('src/features/order-export/exportCsv.ts', ['x'])] }));
    expect(withCmd.report.passed).toBe(true);
    // regression command without passed evidence does not satisfy
    const failedEvidence = runRule('G012', ctx({ card: card({ type: 'bugfix', verifyCommands: ['pnpm test'] }), evidence: { ...ctx().evidence!, passed: false } }));
    expect(failedEvidence.block).toBe(1);
    // non-bugfix unaffected
    expect(runRule('G012', ctx({ card: card({ type: 'feature', verifyCommands: ['pnpm build'] }) })).report.passed).toBe(true);
    // configurable downgrade
    const cfg = defaultConfig();
    cfg.gate.rules.bugfix_regression = 'warn';
    const warned = evaluateGate(ctx({ config: cfg, card: bugfix, files: [df('src/features/order-export/exportCsv.ts', ['x'])] }), cfg, { onlyRules: ['G012'] });
    expect(warned.block).toBe(0);
    expect(warned.warn).toBe(1);
  });

  it('G001 scope', () => {
    const hit = runRule('G001', ctx({ files: [df('src/pages/order-list/OrderListPage.tsx', ['x'])] }));
    expect(hit.block).toBe(1);
    expect(hit.report.violations[0].message).toContain('OrderListPage.tsx');
    expect(hit.report.passed).toBe(false);
    const implicit = runRule('G001', ctx({ files: [df('.gatelane/evidence/T2/manual.yaml', ['x'])] }));
    expect(implicit.block).toBe(0);
    expect(implicit.report.passed).toBe(true);
  });

  it('G002 test integrity: deleted test, skip markers, fewer cases, config change warn', () => {
    const deleted = runRule('G002', ctx({ files: [df('src/features/order-export/exportCsv.test.ts', [], ['it("a", () => {})'], 'D')] }));
    expect(deleted.report.violations.some((v) => v.message.includes('删除/改名'))).toBe(true);
    const skip = runRule('G002', ctx({ files: [df('src/features/order-export/exportCsv.test.ts', ['it.skip("a", () => {})'])] }));
    expect(skip.report.violations.some((v) => v.message.includes('.skip('))).toBe(true);
    const netLess = runRule('G002', ctx({ files: [df('src/features/order-export/exportCsv.test.ts', ['// todo'], ['it("a", () => {})', 'it("b", () => {})'])] }));
    expect(netLess.report.violations.some((v) => v.message.includes('少于删除数'))).toBe(true);
    const ok = runRule('G002', ctx({ files: [df('src/features/order-export/exportCsv.test.ts', ['it("new", () => {})'], ['it("old", () => {})'])] }));
    expect(ok.report.passed).toBe(true);
    const cfgFile = runRule('G002', ctx({ files: [df('vitest.config.ts', ['export default {}'])] }));
    expect(cfgFile.report.passed).toBe(true);
    expect(cfgFile.report.violations[0].effectiveLevel).toBe('warn');
    expect(cfgFile.report.violations[0].message).toContain('测试配置');
  });

  it('G003 contract integrity', () => {
    const contractFile = runRule('G003', ctx({ files: [df('src/types/orderExport.ts', ['export type A = 1'])] }));
    expect(contractFile.report.violations.some((v) => v.message.includes('契约文件'))).toBe(true);
    const okContractCard = runRule('G003', ctx({ card: card({ type: 'contract' }), files: [df('src/types/orderExport.ts', ['export type A = 1'])] }));
    expect(okContractCard.report.passed).toBe(true);
    const drift = runRule('G003', ctx({ specs: { 'order-export': { status: 'frozen', version: 2 } } }));
    expect(drift.report.violations.some((v) => v.message.includes('不一致'))).toBe(true);
    const changed = runRule('G003', ctx({ specs: { 'order-export': { status: 'changed', version: 1 } } }));
    expect(changed.report.violations.some((v) => v.message.includes('changed'))).toBe(true);
    const ok = runRule('G003', ctx());
    expect(ok.report.passed).toBe(true);
  });

  it('G004 evidence: missing verify, failed verify, head mismatch, manual AC missing, full pass', () => {
    const missing = runRule('G004', ctx({ evidence: null }));
    expect(missing.report.violations.some((v) => v.message.includes('缺少 evidence'))).toBe(true);
    const failed = runRule('G004', ctx({ evidence: { ...ctx().evidence!, passed: false } }));
    expect(failed.report.violations.some((v) => v.message.includes('verify 未通过'))).toBe(true);
    const stale = runRule('G004', ctx({ evidence: { ...ctx().evidence!, head_sha: 'cccc' } }));
    expect(stale.report.violations.some((v) => v.message.includes('head 与当前 HEAD 不匹配'))).toBe(true);
    expect(stale.report.evidence.fresh).toBe(false);
    const manualMissing = runRule('G004', ctx({ manual: null }));
    expect(manualMissing.report.violations.some((v) => v.message.includes('AC AC2 为 manual'))).toBe(true);
    expect(manualMissing.report.evidence.acMissing).toContain('AC2');
    const ok = runRule('G004', ctx());
    expect(ok.report.passed).toBe(true);
    expect(ok.report.evidence.acCovered).toEqual(['AC1', 'AC2']);
    const skipFresh = runRule('G004', ctx({ evidence: { ...ctx().evidence!, head_sha: 'cccc' }, skipVerifyCheck: true }));
    expect(skipFresh.report.passed).toBe(true);
  });

  it('G005 secrets masked, never echoed in full', () => {
    const secret = 'sk-1234567890abcdef1234567890';
    const hit = runRule('G005', ctx({ files: [df('src/features/order-export/exportCsv.ts', [`const apiKey = "${secret}";`])] }));
    expect(hit.block).toBe(1);
    const msg = hit.report.violations[0].message;
    expect(msg).toContain('***');
    expect(msg).not.toContain(secret);
    expect(JSON.stringify(hit.report)).not.toContain(secret);
    const ok = runRule('G005', ctx({ files: [df('src/features/order-export/exportCsv.ts', ['export const a = 1;'])] }));
    expect(ok.report.passed).toBe(true);
  });

  it('G006 debug residue (warn, strict escalates, config can raise to block)', () => {
    const hit = runRule('G006', ctx({ files: [df('src/features/order-export/exportCsv.ts', ['console.log("debug")'])] }));
    expect(hit.warn).toBe(1);
    expect(hit.report.passed).toBe(true);
    expect(runRule('G006', ctx({ files: [df('src/features/order-export/exportCsv.ts', ['console.log("debug")'])] }), { strict: true }).report.passed).toBe(false);
    const inTest = runRule('G006', ctx({ files: [df('src/features/order-export/exportCsv.test.ts', ['console.log("debug")'])] }));
    expect(inTest.warn).toBe(0);
    const cfg = { ...config, gate: { ...config.gate, rules: { ...config.gate.rules, debug_residue: 'block' as const } } };
    const raised = runRule('G006', ctx({ config: cfg, files: [df('src/features/order-export/exportCsv.ts', ['console.log("debug")'])] }));
    expect(raised.block).toBe(1);
  });

  it('G007 protected paths with implicit allow list', () => {
    const hit = runRule('G007', ctx({ files: [df('.github/workflows/ci.yml', ['on: push'])] }));
    expect(hit.block).toBe(1);
    const allowed = runRule('G007', ctx({ files: [df('.gatelane/evidence/T2/manual.yaml', ['confirmations: []'])] }));
    expect(allowed.report.passed).toBe(true);
  });

  it('G008 docs sync', () => {
    const hit = runRule('G008', ctx());
    expect(hit.warn).toBe(1);
    expect(hit.report.passed).toBe(true);
    const ok = runRule('G008', ctx({ files: [df('docs/order-export.md', ['doc'])] }));
    expect(ok.warn).toBe(0);
    const docsCard = runRule('G008', ctx({ card: card({ type: 'docs' }) }));
    expect(docsCard.warn).toBe(0);
  });

  it('G009 pr size', () => {
    const many = Array.from({ length: 11 }, (_, i) => df(`src/features/order-export/f${i}.ts`, ['x']));
    const hit = runRule('G009', ctx({ files: many }));
    expect(hit.warn).toBe(1);
    const lines = [df('src/features/order-export/exportCsv.ts', Array.from({ length: 501 }, () => 'x'))];
    expect(runRule('G009', ctx({ files: lines })).warn).toBe(1);
    expect(runRule('G009', ctx()).warn).toBe(0);
  });

  it('G010 conflict markers', () => {
    const hit = runRule('G010', ctx({ files: [df('src/features/order-export/exportCsv.ts', ['<<<<<<< HEAD', '======='])] }));
    expect(hit.block).toBe(2);
    expect(runRule('G010', ctx()).report.passed).toBe(true);
  });

  it('G011 contract consistency redefinition', () => {
    const registry = [{ kind: 'Type', symbol: 'OrderExportRow', owners: ['T1'] }];
    const hit = runRule('G011', ctx({ contractRegistry: registry, files: [df('src/features/order-export/types.ts', ['export interface OrderExportRow { id: string }'])] }));
    expect(hit.warn).toBe(1);
    expect(hit.report.violations[0].message).toContain('OrderExportRow');
    const owner = runRule('G011', ctx({ card: card({ id: 'T1' }), contractRegistry: registry, files: [df('src/features/order-export/types.ts', ['export interface OrderExportRow { id: string }'])] }));
    expect(owner.warn).toBe(0);
    const contractArea = runRule('G011', ctx({ contractRegistry: registry, files: [df('src/types/orderExport.ts', ['export interface OrderExportRow { id: string }'])] }));
    expect(contractArea.warn).toBe(0);
  });
});

describe('gate: engine, overrides, rendering, diff parsing', () => {
  it('override waives block rule and records waiver in report', () => {
    const c = ctx({ files: [df('src/pages/order-list/OrderListPage.tsx', ['x'])] });
    const blocked = evaluateGate(c, config, {});
    expect(blocked.report.passed).toBe(false);
    const waived = evaluateGate(c, config, { overrides: [{ rule: 'G001', reason: '确需改动', by: 'stuart' }] });
    expect(waived.block).toBe(0);
    expect(waived.report.passed).toBe(true);
    expect(waived.report.violations.find((v) => v.rule === 'G001')?.waived).toBe(true);
    expect(waived.report.waivers?.[0].reason).toBe('确需改动');
    const md = renderGateMarkdown(waived.report, { branch: 'feat/t2', baseLabel: 'main@bbbb', date: new Date('2026-12-20T11:35:00+08:00') });
    expect(md).toContain('# Gate Report · T2 · feat/t2');
    expect(md).toContain('已豁免');
    expect(md).toContain('## 豁免记录');
  });

  it('advisory never blocks; strict escalates warn to block', () => {
    const cfg = { ...config, gate: { ...config.gate, rules: { ...config.gate.rules, docs_sync: 'advisory' as const } } };
    const adv = evaluateGate(ctx({ config: cfg, files: [df('docs/x.md', ['x'])] }), cfg, { onlyRules: ['G008'] });
    expect(adv.report.passed).toBe(true);
    const c = ctx({ files: [df('src/features/order-export/exportCsv.ts', ['console.log(1)'])] });
    expect(evaluateGate(c, config, { onlyRules: ['G006'] }).report.passed).toBe(true);
    expect(evaluateGate(c, config, { onlyRules: ['G006'], strict: true }).report.passed).toBe(false);
  });

  it('parses unified diff into added/removed lines and merges name-status', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 111..222 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,3 +1,4 @@',
      ' line1',
      '-old line',
      '+new line',
      '+it("case", () => {})',
      ' line3',
    ].join('\n');
    const parsed = parseUnifiedDiff(diff);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].path).toBe('src/a.ts');
    expect(parsed[0].added.map((l) => l.content)).toEqual(['new line', 'it("case", () => {})']);
    expect(parsed[0].added[0].line).toBe(2);
    expect(parsed[0].removed.map((l) => l.content)).toEqual(['old line']);
    const files = buildDiffFiles(parseNameStatus('M\tsrc/a.ts\nA\tsrc/b.ts\n'), diff);
    expect(files).toHaveLength(2);
    expect(files[0].addedCount).toBe(2);
    expect(files[1].addedCount).toBe(0);
  });
});
