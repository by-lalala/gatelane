import { describe, expect, it } from 'vitest';
import {
  SKILL_ID_RE,
  defaultSkillBody,
  normalizeSkillTags,
  parseSkillMarkdown,
  serializeSkillMarkdown,
  skillPreview,
  slugifySkillId,
  toSkillSummary,
  validateSkillDraft,
  type Skill,
} from '../../../src/core/skills/model';
import {
  buildSkillAiPrompt,
  distillSkillBuiltin,
  optimizeSkillBuiltin,
  type SkillSourceExcerpt,
} from '../../../src/core/skills/ai';

describe('skills core: model, parse/serialize, validation', () => {
  const now = '2026-12-20T15:00:00+08:00';
  const sample: Skill = {
    id: 'order-export-test',
    name: '订单导出自测流程',
    description: '订单导出功能的自测与验收步骤',
    tags: ['export', 'testing'],
    source: 'distilled',
    sources: ['req-0002', 'R1', 'R2'],
    createdAt: now,
    updatedAt: now,
    body: '# 订单导出自测流程\n\n## 步骤\n1. 运行测试\n\n## 检查清单\n- [ ] 通过\n',
  };

  it('parse / serialize round-trips metadata and body', () => {
    const md = serializeSkillMarkdown(sample);
    expect(md).toContain('id: order-export-test');
    expect(md).toContain('source: distilled');
    expect(md).toContain('updated_at:');
    const parsed = parseSkillMarkdown(md);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skill).toEqual(sample);
  });

  it('parseSkillMarkdown handles fallback id, missing/invalid ids and broken frontmatter', () => {
    const noFm = parseSkillMarkdown('# 纯正文\n\n步骤', { fallbackId: 'plain-skill' });
    expect(noFm.ok).toBe(true);
    if (noFm.ok) {
      expect(noFm.skill.id).toBe('plain-skill');
      expect(noFm.skill.name).toBe('plain-skill');
      expect(noFm.skill.source).toBe('manual');
      expect(noFm.skill.body).toContain('纯正文');
    }
    expect(parseSkillMarkdown('# no id').ok).toBe(false);
    expect(parseSkillMarkdown('---\nid: Bad_ID\n---\n\nbody').ok).toBe(false);
    expect(parseSkillMarkdown('---\nid: [broken\n---\n\nbody').ok).toBe(false);
    const unclosed = parseSkillMarkdown('---\nid: x\nname: n\n');
    expect(unclosed.ok).toBe(false);
    if (!unclosed.ok) expect(unclosed.error).toContain('缺少结束标记');
  });

  it('slugifySkillId / normalizeSkillTags / skillPreview / summary helpers', () => {
    expect(slugifySkillId('Order Export Flow!!')).toBe('order-export-flow');
    expect(slugifySkillId('订单导出流程')).toBe('skill');
    expect(slugifySkillId('  ')).toBe('skill');
    expect(normalizeSkillTags('a, b，a,  c ')).toEqual(['a', 'b', 'c']);
    expect(normalizeSkillTags(['x', 'x', 'y'])).toEqual(['x', 'y']);
    expect(skillPreview('# 标题\n\n- 步骤 **加粗** `code`')).toContain('标题');
    expect(skillPreview('# 标题\n\n- 步骤 **加粗** `code`')).not.toContain('#');
    const sum = toSkillSummary(sample);
    expect(sum.preview).toContain('订单导出自测流程');
    expect(sum.bodyLength).toBe(sample.body.length);
    expect(sum.sources).toEqual(['req-0002', 'R1', 'R2']);
    expect(SKILL_ID_RE.test('a')).toBe(true);
    expect(SKILL_ID_RE.test('1bad')).toBe(false);
    expect(defaultSkillBody('演示', '描述')).toContain('## 步骤');
  });

  it('validateSkillDraft accepts valid input and reports SKILL issues', () => {
    const ok = validateSkillDraft({ id: 'good-id', name: '好 Skill', description: ' desc ', tags: 'a,b', body: '# body' });
    expect(ok.ok).toBe(true);
    expect(ok.normalized).toEqual({ id: 'good-id', name: '好 Skill', description: 'desc', tags: ['a', 'b'], body: '# body\n' });

    const autoId = validateSkillDraft({ name: 'Order Export Flow', body: '# ok' });
    expect(autoId.ok).toBe(true);
    expect(autoId.normalized.id).toBe('order-export-flow');

    const emptyName = validateSkillDraft({ name: '  ', body: '# ok' });
    expect(emptyName.ok).toBe(false);
    expect(emptyName.issues.some((i) => i.rule === 'SKILL' && i.message.includes('名称'))).toBe(true);

    const badId = validateSkillDraft({ id: 'Bad_ID', name: 'x', body: '# ok' });
    expect(badId.ok).toBe(false);
    expect(badId.issues.some((i) => i.message.includes('Skill ID 非法'))).toBe(true);

    const emptyBody = validateSkillDraft({ id: 'x', name: 'x', body: '   ' });
    expect(emptyBody.ok).toBe(false);
    expect(emptyBody.issues.some((i) => i.message.includes('正文不能为空'))).toBe(true);
  });
});

describe('skills core: prompt & built-in AI draft', () => {
  const sources: SkillSourceExcerpt[] = [
    {
      kind: 'requirement',
      id: 'req-0002',
      title: '订单导出需求',
      markdown: '# 订单导出需求\n\n## 目标\n- 支持导出 CSV\n- 验收：返回 200 且包含 status 字段\n',
    },
    {
      kind: 'card',
      id: 'R1',
      title: '导出后端接口',
      markdown: [
        '---',
        'id: R1',
        'type: feature',
        'risk: medium',
        'size: S',
        'write_scope:',
        '  - src/export/**',
        'acceptance:',
        '  - id: AC1',
        '    text: "返回 200 且响应包含 status 字段"',
        '    verify: "cmd:0"',
        'verify_commands:',
        '  - npm test',
        'out_of_scope:',
        '  - 不改前端',
        '---',
        '',
        '## 目标与背景',
        '实现导出接口',
        '',
      ].join('\n'),
    },
  ];

  it('buildSkillAiPrompt includes output format, instruction and source material', () => {
    const p = buildSkillAiPrompt({
      mode: 'distill',
      projectName: 'demo',
      instruction: '突出验收标准',
      sources,
    });
    expect(p).toContain('SKILL.md');
    expect(p).toContain('突出验收标准');
    expect(p).toContain('[需求] req-0002 · 订单导出需求');
    expect(p).toContain('[任务卡] R1 · 导出后端接口');
    expect(p).toContain('返回 200 且响应包含 status 字段');
  });

  it('distillSkillBuiltin produces a structured draft from requirement + card sources', () => {
    const d = distillSkillBuiltin({ mode: 'distill', sources, projectName: 'demo', instruction: '突出验收标准' });
    expect(d.name).toContain('订单导出需求');
    expect(d.tags).toContain('distilled');
    expect(d.body).toContain('## 来源清单');
    expect(d.body).toContain('req-0002');
    expect(d.body).toContain('R1');
    expect(d.body).toContain('支持导出 CSV');
    expect(d.body).toContain('AC1：返回 200 且响应包含 status 字段');
    expect(d.body).toContain('src/export/**');
    expect(d.body).toContain('不改前端');
    expect(d.body).toContain('突出验收标准');
    expect(d.body).toContain('## 检查清单');
    expect(d.note).toContain('内置');

    const named = distillSkillBuiltin({ mode: 'distill', sources: [], name: '自定义名', description: '描述' });
    expect(named.name).toBe('自定义名');
    expect(named.description).toBe('描述');
  });

  it('optimizeSkillBuiltin keeps original body and fills missing sections + instruction', () => {
    const original = '# 已有 Skill\n\n## 步骤\n1. 保留这一步\n';
    const r = optimizeSkillBuiltin({
      mode: 'optimize',
      name: '已有 Skill',
      description: '描述',
      tags: ['t1'],
      body: original,
      instruction: '补充失败回滚',
    });
    expect(r.body).toContain('保留这一步');
    expect(r.body).toContain('## 何时使用');
    expect(r.body).toContain('## 检查清单');
    expect(r.body).toContain('## 补充优化说明（AI 建议）');
    expect(r.body).toContain('补充失败回滚');
    expect(r.tags).toEqual(['t1']);
    expect(r.note).toContain('内置');

    const empty = optimizeSkillBuiltin({ mode: 'optimize', instruction: '写一个完整流程' });
    expect(empty.name).toBe('AI 优化 Skill');
    expect(empty.body).toContain('# AI 优化 Skill');
    expect(empty.body).toContain('## 步骤');
  });
});
