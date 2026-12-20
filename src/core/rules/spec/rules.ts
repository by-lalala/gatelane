import { registry, finding, runRule, type Rule, type RuleFinding } from '../registry';
import type { Spec, SpecSection } from '../../model/spec';
import type { Config } from '../../config/schema';
import { charCount, findVagueWord, isPlaceholder } from '../text';

export interface SpecRuleContext {
  spec: Spec;
  config: Config;
}

export const REQUIRED_SPEC_SECTIONS = [
  '背景与问题',
  '目标 / 非目标',
  '用户场景与验收标准',
  '边界与错误处理',
  '验证计划',
];

function sectionByKeyword(sections: SpecSection[], kw: string): SpecSection | null {
  return sections.find((s) => s.title.includes(kw)) ?? null;
}

function sectionContent(spec: Spec, kw: string): string {
  const s = spec.sections.find((x) => x.title.includes(kw));
  return s ? s.content : '';
}

function cleanEmptyMarkers(content: string): string {
  return content
    .replace(/[（(]\s*无\s*[）)]/g, '')
    .replace(/^\s*[-*]?\s*无\s*$/gm, '')
    .replace(/\s+/g, '')
    .trim();
}

export const specRules: Rule<SpecRuleContext>[] = [
  {
    id: 'S001',
    scope: 'spec',
    level: 'error',
    title: '必需章节存在',
    check({ spec }): RuleFinding[] {
      const out: RuleFinding[] = [];
      for (const kw of REQUIRED_SPEC_SECTIONS) {
        const found = spec.sections.some((s) => s.title.includes(kw.replace(/\s+/g, '')) || s.title.replace(/\s+/g, '').includes(kw.replace(/\s+/g, '')));
        if (!found) {
          out.push(
            finding('S001', 'error', `缺少章节「${kw}」`, {
              target: spec.id,
              hint: `按规格模板补齐「## ${kw}」章节`,
            }),
          );
        }
      }
      return out;
    },
  },
  {
    id: 'S002',
    scope: 'spec',
    level: 'error',
    title: '待确认问题为空',
    check({ spec }): RuleFinding[] {
      const sec = spec.sections.find((s) => s.title.includes('待确认问题'));
      if (!sec) return [];
      const cleaned = cleanEmptyMarkers(sec.content);
      if (!cleaned) return [];
      const items = sec.content
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && /^([-*]|\d+[.)])\s*/.test(l));
      const count = items.length || 1;
      return [
        finding('S002', 'error', `仍有 ${count} 个待确认问题未解决，先确认再冻结`, {
          target: spec.id,
          hint: '与需求方确认后清空「待确认问题」章节或写「无」',
        }),
      ];
    },
  },
  {
    id: 'S003',
    scope: 'spec',
    level: 'warn',
    title: '必需章节非占位',
    check({ spec }): RuleFinding[] {
      const out: RuleFinding[] = [];
      for (const kw of REQUIRED_SPEC_SECTIONS) {
        const sec = spec.sections.find((s) => s.title.includes(kw));
        if (!sec) continue;
        const content = sec.content.trim();
        if (isPlaceholder(content) || charCount(content) < 20) {
          out.push(
            finding('S003', 'warn', `章节「${sec.title}」疑似占位，请补充`, {
              target: spec.id,
              hint: '至少写清场景、边界与可验证的判定方式',
            }),
          );
        }
      }
      return out;
    },
  },
  {
    id: 'S004',
    scope: 'spec',
    level: 'error',
    title: '验收标准可判定',
    check({ spec, config }): RuleFinding[] {
      const out: RuleFinding[] = [];
      const sec = spec.sections.find((s) => s.title.includes('验收标准'));
      const content = sec ? sec.content : '';
      const bullets = content.split(/\r?\n/).filter((l) => /^\s*([-*]|\d+[.)])\s+\S/.test(l));
      if (bullets.length === 0) {
        out.push(
          finding('S004', 'error', '验收标准至少 1 条', {
            target: spec.id,
            hint: '按 Given ... When ... Then ... 写出可判定的验收标准',
          }),
        );
      }
      const vague = findVagueWord(content, config.spec.vague_words);
      if (vague) {
        out.push(
          finding('S004', 'error', `验收标准含「${vague}」，无法判定，请改为可观察结果`, {
            target: spec.id,
            hint: `把「${vague}」改写为命令、数值或状态等可验证描述`,
          }),
        );
      }
      return out;
    },
  },
  {
    id: 'S005',
    scope: 'spec',
    level: 'error',
    title: '目标与非目标非空',
    check({ spec }): RuleFinding[] {
      const out: RuleFinding[] = [];
      const content = sectionContent(spec, '目标');
      const lines = content.split(/\r?\n/);
      const subs: { title: string; content: string }[] = [];
      let cur: { title: string; content: string } | null = null;
      for (const line of lines) {
        const m = line.match(/^###\s+(.+?)\s*$/);
        if (m) {
          if (cur) subs.push(cur);
          cur = { title: m[1], content: '' };
        } else if (cur) {
          cur.content += line + '\n';
        } else if (line.trim()) {
          // bullets before any ### belong to 目标
          cur = { title: '目标', content: line + '\n' };
        }
      }
      if (cur) subs.push(cur);
      const goal = subs.find((s) => s.title.includes('目标') && !s.title.includes('非目标'));
      const nonGoal = subs.find((s) => s.title.includes('非目标'));
      const emptyBlock = (content: string): boolean => {
        const lines = content
          .split(/\r?\n/)
          .map((l) => l.replace(/^\s*[-*]\s*/, '').trim())
          .filter(Boolean);
        return lines.length === 0 || lines.every((l) => isPlaceholder(l));
      };
      if (!goal || emptyBlock(goal.content)) {
        out.push(finding('S005', 'error', '未填写目标', { target: spec.id, hint: '在「### 目标」下写出本版本要达成的结果' }));
      }
      if (!nonGoal || emptyBlock(nonGoal.content)) {
        out.push(
          finding('S005', 'error', '未填写非目标（明确不做什么）', {
            target: spec.id,
            hint: '在「### 非目标（明确不做）」下写出明确不做的范围',
          }),
        );
      }
      return out;
    },
  },
];

registry.registerAll(specRules as Rule[]);

export function runSpecRules(spec: Spec, config: Config): RuleFinding[] {
  const ctx: SpecRuleContext = { spec, config };
  const out: RuleFinding[] = [];
  for (const r of specRules) out.push(...runRule(r, ctx));
  return out;
}
