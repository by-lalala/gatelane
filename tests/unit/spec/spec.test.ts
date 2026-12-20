import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseSpec, parseSections } from '../../../src/core/spec/parse';
import { checkSpec } from '../../../src/core/spec/check';
import { buildApprovedSpec, canApprove } from '../../../src/core/spec/approve';
import { buildRevisedSpec } from '../../../src/core/spec/revise';
import { defaultConfig } from '../../../src/core/config/schema';
import { fixtureDir } from '../../helpers/repo';

const config = defaultConfig();
const fixtureSpecRaw = fs.readFileSync(path.join(fixtureDir, '.gatelane', 'specs', 'order-export.md'), 'utf8');

function makeSpec(body: string, fm: Record<string, string> = {}): string {
  const front = ['---', 'id: demo', 'title: 演示', 'version: 0', 'status: draft', 'owner: tester', 'approved_by: null', 'approved_at: null', ...Object.entries(fm).map(([k, v]) => `${k}: ${v}`), '---', ''].join('\n');
  return front + body;
}

const GOOD_BODY = [
  '## 1. 背景与问题',
  '运营每天要导出一份订单表，目前只能手工复制，耗时且容易漏行，需要一个可重复执行的导出通道。',
  '## 2. 目标 / 非目标',
  '### 目标',
  '- 按筛选条件导出 CSV 文件',
  '### 非目标（明确不做）',
  '- 不做邮件通知',
  '## 3. 用户场景与验收标准',
  '- 场景 1：点击导出后返回 200 与 CSV，首行为固定表头字段',
  '## 4. 接口与数据契约',
  '- GET /orders/export 返回 text/csv',
  '## 5. 边界与错误处理',
  '| 情况 | 期望行为 |',
  '| --- | --- |',
  '| 空结果 | 仅导出表头字段 |',
  '## 6. 非功能性要求',
  '- 12000 条导出在 2 秒内完成',
  '## 7. 影响范围与风险',
  '- 新增导出模块与路由挂载，风险集中在共享路由总表',
  '## 8. 验证计划',
  '- 单元测试覆盖表头、分批、空结果与错误码映射',
  '## 9. 待确认问题',
  '无',
  '## 10. 变更记录',
  '- 2026-12-20: 初版',
].join('\n');

describe('spec: parse & S rules', () => {
  it('parses sections with numbers and finds fixture spec clean', () => {
    const spec = parseSpec(fixtureSpecRaw, 'order-export.md');
    expect(spec.id).toBe('order-export');
    expect(spec.status).toBe('frozen');
    expect(spec.sections.length).toBeGreaterThanOrEqual(10);
    const res = checkSpec(spec, config);
    expect(res.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(res.ok).toBe(true);
    expect(parseSections('## 1. A\nx\n### sub\ny\n## 2. B\nz')[0].title).toBe('A');
  });

  it('S001 missing required section', () => {
    const spec = parseSpec(makeSpec(GOOD_BODY.replace(/## 5\. 边界与错误处理[\s\S]*?(?=## 6\.)/, '')), 'demo.md');
    const res = checkSpec(spec, config);
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.rule === 'S001' && i.message.includes('边界与错误处理'))).toBe(true);
  });

  it('S002 unresolved questions block freeze', () => {
    const spec = parseSpec(makeSpec(GOOD_BODY.replace('## 9. 待确认问题\n无', '## 9. 待确认问题\n- 导出上限是多少？\n- 是否需要异步？')), 'demo.md');
    const res = checkSpec(spec, config);
    const f = res.issues.find((i) => i.rule === 'S002');
    expect(f?.level).toBe('error');
    expect(f?.message).toContain('2');
  });

  it('S003 placeholder/too-short warning', () => {
    const spec = parseSpec(makeSpec(GOOD_BODY.replace('## 8. 验证计划\n- 单元测试覆盖表头、分批、空结果与错误码映射', '## 8. 验证计划\n（待补充）')), 'demo.md');
    const res = checkSpec(spec, config);
    expect(res.issues.some((i) => i.rule === 'S003' && i.level === 'warn')).toBe(true);
    expect(res.ok).toBe(true);
  });

  it('S004 subjective acceptance criteria or none', () => {
    const vague = parseSpec(makeSpec(GOOD_BODY.replace('- 场景 1：点击导出后返回 200 与 CSV，首行为固定表头字段', '- 场景 1：导出体验流畅')), 'demo.md');
    expect(checkSpec(vague, config).issues.some((i) => i.rule === 'S004' && i.message.includes('流畅'))).toBe(true);
    const none = parseSpec(makeSpec(GOOD_BODY.replace('- 场景 1：点击导出后返回 200 与 CSV，首行为固定表头字段', '场景描述没有列表')), 'demo.md');
    expect(checkSpec(none, config).issues.some((i) => i.rule === 'S004' && i.message.includes('至少 1 条'))).toBe(true);
  });

  it('S005 goals and non-goals non-empty', () => {
    const spec = parseSpec(makeSpec(GOOD_BODY.replace('### 非目标（明确不做）\n- 不做邮件通知', '### 非目标（明确不做）\n- ...')), 'demo.md');
    const res = checkSpec(spec, config);
    expect(res.issues.some((i) => i.rule === 'S005')).toBe(true);
  });
});

describe('spec: approve & revise', () => {
  it('approve freezes version 1 and only allows draft/reviewed', () => {
    const raw = makeSpec(GOOD_BODY);
    expect(canApprove('draft')).toBe(true);
    expect(canApprove('frozen')).toBe(false);
    expect(canApprove('changed')).toBe(false);
    const now = new Date('2026-12-20T10:30:00+08:00');
    const res = buildApprovedSpec(raw, 'stuart', now);
    expect(res.version).toBe(1);
    const parsed = parseSpec(res.raw, 'demo.md');
    expect(parsed.status).toBe('frozen');
    expect(parsed.approvedBy).toBe('stuart');
    expect(parsed.version).toBe(1);
  });

  it('revise bumps version, sets changed and appends change log', () => {
    const frozen = buildApprovedSpec(makeSpec(GOOD_BODY), 'stuart').raw;
    const revised = buildRevisedSpec(frozen, '新增异步导出要求', new Date('2026-12-21T09:00:00+08:00'));
    expect(revised.fromVersion).toBe(1);
    expect(revised.toVersion).toBe(2);
    const parsed = parseSpec(revised.raw, 'demo.md');
    expect(parsed.version).toBe(2);
    expect(parsed.status).toBe('changed');
    expect(parsed.body).toContain('- v2 (2026-12-21): 新增异步导出要求');
  });
});
