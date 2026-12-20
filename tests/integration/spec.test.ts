import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeTempDir, cleanupDir, runCli, runCliJson, initGitRepo, writeFiles } from '../helpers/repo';

describe('integration: spec commands', () => {
  it('new --from → check → approve → revise → show --section', async () => {
    const dir = await makeTempDir('gl-i-spec-');
    try {
      runCli(dir, ['init']);
      writeFiles(dir, { 'rough.md': '运营希望导出订单 CSV，每天一次，内容要和列表一致。' });
      const nw = runCliJson(dir, ['spec', 'new', 'order-export', '--title', '订单列表导出 CSV', '--owner', 'stuart', '--from', 'rough.md']);
      expect(nw.res.status).toBe(0);
      expect(nw.json.ok).toBe(true);
      const specPath = path.join(dir, '.gatelane', 'specs', 'order-export.md');
      const draft = fs.readFileSync(specPath, 'utf8');
      expect(draft).toContain('status: draft');
      expect(draft).toContain('运营希望导出订单 CSV');
      expect(draft).toContain('待补充');

      // draft has placeholder sections → check exit 1
      const chk = runCliJson(dir, ['spec', 'check', 'order-export']);
      expect(chk.res.status).toBe(1);
      expect(chk.json.ok).toBe(false);
      expect(chk.json.issues.some((i: any) => i.rule === 'S003')).toBe(true);

      // approve rejected while check fails
      const badApprove = runCli(dir, ['spec', 'approve', 'order-export', '--by', 'stuart']);
      expect(badApprove.status).toBe(1);

      // fill unresolved question and make everything pass
      let okSpec = draft
        .replace('（待补充：目标/非目标、验收标准、边界与错误处理）', '')
        .replace('## 2. 目标 / 非目标\n### 目标\n- ...\n\n### 非目标（明确不做）\n- ...', '## 2. 目标 / 非目标\n### 目标\n- 按筛选条件导出 CSV 文件，表头固定\n### 非目标（明确不做）\n- 不做异步导出任务')
        .replace('- 场景 1：作为 <角色>，我希望 <行为>，以便 <价值>\n  - Given ... When ... Then ...', '- 场景 1：点击导出后返回 200 与 CSV，首行为固定表头字段')
        .replace('- 接口 / 字段 / 错误码 / 示例', '- GET /orders/export 返回 text/csv，错误码 EXPORT_FAILED')
        .replace('| 空输入 / 超长输入 / 无权限 / 依赖失败 / 重复提交 | ... |', '| 空结果 | 仅导出表头 |')
        .replace('（性能 / 安全 / 兼容 / 可观测性，按需）', '- 12000 条导出在 2 秒内完成')
        .replace('（受影响模块 / 数据变更 / 回滚方式）', '- 新增导出模块与路由挂载，风险集中在路由总表')
        .replace('（需要哪些自动化测试、手工验证、上线前检查）', '- 单元测试覆盖表头、分批、空结果与错误码');
      fs.writeFileSync(specPath, okSpec, 'utf8');
      const chk2 = runCliJson(dir, ['spec', 'check', 'order-export']);
      expect(chk2.res.status).toBe(0);
      expect(chk2.json.ok).toBe(true);

      const approve = runCliJson(dir, ['spec', 'approve', 'order-export', '--by', 'stuart']);
      expect(approve.res.status).toBe(0);
      const frozen = fs.readFileSync(specPath, 'utf8');
      expect(frozen).toContain('status: frozen');
      expect(frozen).toMatch(/version: 1\b/);
      expect(frozen).toContain('approved_by: stuart');

      // second approve rejected
      const again = runCli(dir, ['spec', 'approve', 'order-export', '--by', 'stuart']);
      expect(again.status).not.toBe(0);

      const revise = runCliJson(dir, ['spec', 'revise', 'order-export', '--note', '新增异步导出要求']);
      expect(revise.res.status).toBe(0);
      const revised = fs.readFileSync(specPath, 'utf8');
      expect(revised).toContain('status: changed');
      expect(revised).toMatch(/version: 2\b/);
      expect(revised).toContain('新增异步导出要求');

      const show = runCliJson(dir, ['spec', 'show', 'order-export', '--section', '4']);
      expect(show.res.status).toBe(0);
      expect(show.json.data.section.title).toContain('接口与数据契约');
      expect(show.json.data.section.content).toContain('GET /orders/export');

      const events = fs.readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      expect(events.some((e) => e.event === 'spec_approved' && e.data.spec === 'order-export')).toBe(true);
      expect(events.some((e) => e.event === 'spec_revised' && e.data.to_version === 2)).toBe(true);
    } finally {
      cleanupDir(dir);
    }
  });

  it('rejects invalid spec id and missing spec', async () => {
    const dir = await makeTempDir('gl-i-spec2-');
    try {
      const bad = runCli(dir, ['spec', 'new', 'Bad_ID']);
      expect(bad.status).toBe(2);
      const missing = runCli(dir, ['spec', 'show', 'nope']);
      expect(missing.status).toBe(2);
    } finally {
      cleanupDir(dir);
    }
  });
});
