import { stringify as stringifyYaml } from 'yaml';
import type { Acceptance, Card, RiskLevel, SizeLevel } from '../../core/model/card';
import type { Config } from '../../core/config/schema';
import type { RuleFinding } from '../../core/rules/registry';
import type { Bug } from '../../core/bug/model';
import { isSectionFilled, readBugSections } from '../../core/bug/model';
import { cardFileName, parseCard } from '../../core/card/parse';
import { checkCard } from '../../core/card/check';

export interface GenerateBugfixCardsInput {
  bug: Bug;
  existingCards: Card[];
  config: Config;
  specs: Record<string, { status: string; version: number }>;
  planText?: (cardId: string) => string | null;
  bugIds?: string[];
  /** Number of fix cards to generate (default 1). */
  count?: number;
  writeScope?: string[];
  verifyCommands?: string[];
  acceptance?: Acceptance[];
  /** Optional textual fix scope / notes appended to the fix plan section. */
  fixScope?: string;
  dependsOn?: string[];
  risk?: RiskLevel;
  size?: SizeLevel;
}

export interface GeneratedBugfixCard {
  id: string;
  title: string;
  raw: string;
  fileName: string;
  ok: boolean;
  issues: RuleFinding[];
}

function allocIds(existingIds: string[], count: number): string[] {
  const used = new Set(existingIds);
  const out: string[] = [];
  let n = 1;
  while (out.length < count) {
    const id = `B${n++}`;
    if (!used.has(id)) {
      used.add(id);
      out.push(id);
    }
  }
  return out;
}

function defaultRisk(bug: Bug): RiskLevel {
  return bug.severity === 'S4' ? 'low' : 'medium';
}

function buildCardBody(bug: Bug, opts: { title: string; verifyCommands: string[]; fixScope?: string; part?: { index: number; total: number } }): string {
  const sections = readBugSections(bug.content);
  const repro = isSectionFilled(sections.reproSteps) ? sections.reproSteps : '（复现步骤见缺陷单；请补充可重复执行的操作步骤）';
  const expectedActual = isSectionFilled(sections.expectedActual)
    ? sections.expectedActual
    : '- 期望：（待补充）\n- 实际：（待补充）';
  const rootCause = isSectionFilled(sections.rootCauseAnalysis)
    ? sections.rootCauseAnalysis
    : bug.rootCause.trim() || '（待补充根因分析）';
  const fixPlanBase = isSectionFilled(sections.fixPlan) ? sections.fixPlan : '（待补充修复与回归方案）';
  const fixPlan = [fixPlanBase, opts.fixScope?.trim() ? `\n### 修复范围说明\n\n${opts.fixScope.trim()}` : '']
    .filter(Boolean)
    .join('\n');
  const partLine =
    opts.part && opts.part.total > 1 ? `> 本缺陷拆分为 ${opts.part.total} 张修复卡，本卡为第 ${opts.part.index + 1} 张。\n\n` : '';
  return [
    `# ${opts.title}`,
    '',
    '## 缺陷来源',
    '',
    `- 缺陷单：\`${bug.id}\` ${bug.title}`,
    `- 严重级别：${bug.severity} ｜ 修复方式：${bug.fixMode} ｜ 影响版本：${bug.affectedVersion || '—'}`,
    '',
    partLine + '## 现象与影响',
    '',
    isSectionFilled(sections.phenomenon) ? sections.phenomenon : '（见缺陷单「现象与影响」）',
    '',
    '## 复现步骤',
    '',
    repro,
    '',
    '## 期望与实际',
    '',
    expectedActual,
    '',
    '## 根因分析',
    '',
    rootCause,
    '',
    '## 修复与回归方案',
    '',
    fixPlan,
    '',
    '## 回归测试',
    '',
    '- [ ] 将缺陷复现步骤转为自动化回归测试（补充/更新测试文件）',
    `- 回归命令：${opts.verifyCommands.map((c) => `\`${c}\``).join('、')}`,
    '- [ ] 回归测试在修复前失败、修复后通过，并随修复一起提交',
    '',
  ].join('\n');
}

/**
 * Generate bugfix task cards (pure planning + validation of the planned frontmatter/body).
 * Cards that fail C001–C015 are still returned (caller writes them so the human can fix in place).
 */
export function generateBugfixCards(input: GenerateBugfixCardsInput): GeneratedBugfixCard[] {
  const { bug } = input;
  const count = Math.max(1, Math.min(10, Math.floor(Number(input.count ?? 1) || 1)));
  const existingIds = input.existingCards.map((c) => c.id);
  const ids = allocIds(existingIds, count);
  const allIds = [...new Set([...existingIds, ...ids])];
  const ctxBugIds = [...new Set([bug.id, ...(input.bugIds ?? [])])];
  const scope = (input.writeScope ?? []).map((s) => s.trim()).filter(Boolean);
  const writeScope = scope.length ? scope : ['src/**', 'tests/**'];
  const verifyCmds = (input.verifyCommands ?? []).map((s) => s.trim()).filter(Boolean);
  const verifyCommands = verifyCmds.length ? verifyCmds : ['pnpm test'];
  const acceptance: Acceptance[] = input.acceptance?.length
    ? input.acceptance
    : [
        { id: 'AC1', text: `回归测试覆盖 ${bug.id} 复现场景并通过`, verify: 'cmd:0' },
        { id: 'AC2', text: `修复缺陷 ${bug.id} 并通过人工验证`, verify: 'manual' },
      ];
  const baseDeps = (input.dependsOn ?? []).filter((d) => existingIds.includes(d));
  const risk = input.risk ?? defaultRisk(bug);
  const size = input.size ?? 'M';
  const out: GeneratedBugfixCard[] = [];
  let prevId: string | null = null;

  ids.forEach((id, i) => {
    const title =
      count === 1 ? `修复缺陷 ${bug.id}：${bug.title}` : `修复缺陷 ${bug.id}：${bug.title}（${i + 1}/${count}）`;
    const dependsOn = prevId ? [prevId] : baseDeps;
    const body = buildCardBody(bug, {
      title,
      verifyCommands,
      fixScope: input.fixScope,
      part: count > 1 ? { index: i, total: count } : undefined,
    });
    const fm = {
      id,
      title,
      type: 'bugfix',
      status: 'backlog',
      risk,
      size,
      depends_on: dependsOn,
      write_scope: writeScope,
      read_only: [],
      contract_refs: [],
      acceptance,
      verify_commands: verifyCommands,
      out_of_scope: ['不修改与本次缺陷无关的模块', '不跳过回归测试与门禁'],
      estimated_files: 3,
      reviewer: null,
      bug: bug.id,
      requirement: null,
    };
    const raw = `---\n${stringifyYaml(fm).trimEnd()}\n---\n\n${body}`;
    const fileName = cardFileName({ id, title });
    const parsed = parseCard(raw, `cards/${fileName}`);
    const res = checkCard(
      parsed.card,
      {
        config: input.config,
        allCardIds: allIds,
        specs: input.specs,
        ...(input.planText ? { planText: input.planText } : {}),
        bugIds: ctxBugIds,
      },
      parsed.parseIssues,
    );
    out.push({
      id,
      title,
      raw,
      fileName,
      ok: res.ok,
      issues: res.issues,
    });
    prevId = id;
  });
  return out;
}
