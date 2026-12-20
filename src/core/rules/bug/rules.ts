import { registry, finding, runRule, type Rule, type RuleFinding } from '../registry';
import type { Bug } from '../../bug/model';
import {
  BUG_FIX_MODES,
  BUG_ROOT_CAUSE_CATEGORIES,
  BUG_SEVERITIES,
  isSectionFilled,
  readBugSections,
  readExpectedActual,
} from '../../bug/model';

export interface BugCardSummary {
  id: string;
  type: string;
  status: string;
  ok: boolean;
  humanVerified: boolean;
  verifyPassed: boolean;
  bodyIncludesRepro?: boolean;
  bodyIncludesRegression?: boolean;
  issues: RuleFinding[];
}

export interface BugRuleContext {
  bug: Bug;
  cards?: BugCardSummary[];
  branchExists?: boolean | null;
  dagIssues?: RuleFinding[];
  otherBugIds?: string[];
  /** Reason supplied to reject / duplicate / wontfix before the status changes. */
  reason?: string;
}

function baseInfoIssues(bug: Bug): string[] {
  const missing: string[] = [];
  const sections = readBugSections(bug.content);
  const ea = readExpectedActual(sections.expectedActual);
  if (!bug.title.trim()) missing.push('标题');
  if (!bug.project.trim()) missing.push('项目');
  if (!bug.environment.trim()) missing.push('环境（environment）');
  if (!String(bug.severity ?? '').trim()) missing.push('严重级别（severity）');
  if (!isSectionFilled(sections.reproSteps)) missing.push('复现步骤');
  if (!ea.filled) missing.push('期望与实际（期望 / 实际）');
  return missing;
}

const bugRules: Rule<BugRuleContext>[] = [
  {
    id: 'B001',
    scope: 'bug',
    level: 'error',
    title: '缺陷基本信息齐全',
    check({ bug }): RuleFinding[] {
      const missing = baseInfoIssues(bug);
      if (!missing.length) return [];
      return [
        finding('B001', 'error', `缺陷基本信息不完整：缺少 ${missing.join('、')}`, {
          target: bug.id,
          hint: '补齐标题、项目、环境、严重级别、复现步骤与期望/实际结果',
        }),
      ];
    },
  },
  {
    id: 'B002',
    scope: 'bug',
    level: 'error',
    title: '严重级别与修复方式合法',
    check({ bug }): RuleFinding[] {
      const out: RuleFinding[] = [];
      if (!(BUG_SEVERITIES as string[]).includes(String(bug.severity))) {
        out.push(
          finding('B002', 'error', `severity 取值非法：${String(bug.severity ?? '(空)')}`, {
            target: bug.id,
            hint: `可选值：${BUG_SEVERITIES.join(' / ')}`,
          }),
        );
      }
      if (!(BUG_FIX_MODES as string[]).includes(String(bug.fixMode))) {
        out.push(
          finding('B002', 'error', `fix_mode 取值非法：${String(bug.fixMode ?? '(空)')}`, {
            target: bug.id,
            hint: '可选值：standard / hotfix',
          }),
        );
      }
      if (bug.fixMode === 'hotfix' && !['S1', 'S2'].includes(String(bug.severity))) {
        out.push(
          finding('B002', 'error', `hotfix 仅允许 S1/S2 缺陷（当前 ${String(bug.severity)}）`, {
            target: bug.id,
            hint: '调整严重级别为 S1/S2，或将 fix_mode 改为 standard',
          }),
        );
      }
      return out;
    },
  },
  {
    id: 'B003',
    scope: 'bug',
    level: 'error',
    title: '确认前分诊信息齐全',
    check({ bug }): RuleFinding[] {
      const out: RuleFinding[] = [];
      const sections = readBugSections(bug.content);
      const ea = readExpectedActual(sections.expectedActual);
      if (!isSectionFilled(sections.reproSteps)) {
        out.push(finding('B003', 'error', '确认前必须补齐复现步骤', { target: bug.id, hint: '在「复现步骤」区块填写可复现步骤' }));
      }
      if (!ea.filled) {
        out.push(finding('B003', 'error', '确认前必须补齐期望结果与实际结果', { target: bug.id, hint: '在「期望与实际」区块填写期望与实际结果' }));
      }
      return out;
    },
  },
  {
    id: 'B004',
    scope: 'bug',
    level: 'error',
    title: '开始修复前置条件',
    check(ctx): RuleFinding[] {
      const { bug } = ctx;
      const active = bug.status === 'analyzing' || (bug.status === 'confirmed' && bug.fixMode === 'hotfix');
      if (!active) return [];
      const out: RuleFinding[] = [];
      if (!String(bug.branch ?? '').trim()) {
        out.push(
          finding('B004', 'error', '尚未关联修复分支，不能开始修复', {
            target: bug.id,
            hint: '在缺陷详情「分支管理」中新建或选择修复分支',
          }),
        );
      } else if (ctx.branchExists === false) {
        out.push(
          finding('B004', 'error', `关联的修复分支不存在：${bug.branch}`, {
            target: bug.id,
            hint: '重新选择或新建修复分支后重试',
          }),
        );
      }
      const cards = ctx.cards ?? [];
      const validCards = cards.filter(
        (c) =>
          c.type === 'bugfix' &&
          c.ok &&
          !c.issues.some((i) => i.level === 'error' && (i.rule === 'C008' || i.rule === 'C015')),
      );
      if (!validCards.length) {
        out.push(
          finding(
            'B004',
            'error',
            cards.length
              ? '缺少校验通过（含 C008/C015）的 bugfix 修复卡'
              : '尚未生成/关联修复任务卡',
            {
              target: bug.id,
              hint: '执行 bug split 生成 bugfix 修复卡，并在任务卡中修正校验错误',
            },
          ),
        );
      }
      const dagErrors = (ctx.dagIssues ?? []).filter((i) => i.level === 'error');
      for (const d of dagErrors) {
        out.push(finding('B004', 'error', `缺陷 DAG 校验未通过：${d.message}`, { target: d.target ?? bug.id, hint: d.hint ?? '打开缺陷 DAG 编辑器修正后重试' }));
      }
      if (bug.fixMode === 'hotfix') {
        const hotfixReady =
          validCards.length > 0 &&
          validCards.every((c) => c.bodyIncludesRepro !== false && c.bodyIncludesRegression !== false);
        if (validCards.length && !hotfixReady) {
          out.push(
            finding('B004', 'error', 'hotfix 修复卡必须包含失败复现说明与回归测试说明', {
              target: bug.id,
              hint: '在修复卡正文补充「## 复现步骤」与「## 回归测试」后再开始修复',
            }),
          );
        }
      } else {
        if (!bug.reproVerified) {
          out.push(
            finding('B004', 'error', '标准流程开始修复前必须完成复现并记录失败回归用例（repro_verified=true）', {
              target: bug.id,
              hint: '在「根因与修复方案」中勾选已复现，并填写 repro_command',
            }),
          );
        }
        if (!bug.rootCause.trim()) {
          out.push(
            finding('B004', 'error', '缺少根因分析（root_cause）', {
              target: bug.id,
              hint: '在「根因与修复方案」中填写根因分析',
            }),
          );
        }
        if (!bug.reproCommand.trim()) {
          out.push(
            finding('B004', 'error', '缺少失败回归测试/复现命令（repro_command）', {
              target: bug.id,
              hint: '填写可重复执行的复现命令，例如 pnpm test -- tests/foo.test.ts',
            }),
          );
        }
      }
      return out;
    },
  },
  {
    id: 'B005',
    scope: 'bug',
    level: 'error',
    title: '关闭门禁',
    check(ctx): RuleFinding[] {
      const { bug } = ctx;
      if (bug.status !== 'verifying') return [];
      const out: RuleFinding[] = [];
      const cards = ctx.cards ?? [];
      if (!cards.length) {
        out.push(finding('B005', 'error', '尚未关联修复任务卡，不能关闭缺陷', { target: bug.id, hint: '先生成并完成修复任务卡' }));
      }
      const notDone = cards.filter((c) => c.status !== 'done');
      if (notDone.length) {
        out.push(
          finding('B005', 'error', `存在未验收完毕的关联任务卡：${notDone.map((c) => c.id).join('、')}`, {
            target: bug.id,
            hint: '所有关联卡必须到达「验收完毕」（done）状态',
          }),
        );
      }
      const notVerified = cards.filter((c) => c.status === 'done' && !c.humanVerified);
      if (notVerified.length) {
        out.push(
          finding('B005', 'error', `关联任务卡缺少人工验证：${notVerified.map((c) => c.id).join('、')}`, {
            target: bug.id,
            hint: '每张修复卡完成前必须有人工验证记录',
          }),
        );
      }
      const noVerify = cards.filter((c) => !c.verifyPassed);
      if (noVerify.length) {
        out.push(
          finding('B005', 'error', `关联任务卡缺少通过的 verify 证据：${noVerify.map((c) => c.id).join('、')}`, {
            target: bug.id,
            hint: '对关联卡运行 gatelane verify 并确保 verify.json passed=true',
          }),
        );
      }
      if (!bug.branchMergedAt) {
        out.push(
          finding('B005', 'error', '修复分支尚未合并（branch_merged_at 为空）', {
            target: bug.id,
            hint: '先在「分支管理」中执行合并分支（bug merge-branch）',
          }),
        );
      }
      if (!String(bug.fixedVersion ?? '').trim()) {
        out.push(finding('B005', 'error', '缺少修复版本（fixed_version）', { target: bug.id, hint: '关闭缺陷时填写修复版本 --fixed-version <v>' }));
      }
      if (!bug.rootCauseCategory) {
        out.push(
          finding('B005', 'error', '缺少根因分类（root_cause_category）', {
            target: bug.id,
            hint: `关闭缺陷时填写根因分类（${BUG_ROOT_CAUSE_CATEGORIES.join(' / ')}）`,
          }),
        );
      } else if (!(BUG_ROOT_CAUSE_CATEGORIES as string[]).includes(String(bug.rootCauseCategory))) {
        out.push(
          finding('B005', 'error', `根因分类非法：${String(bug.rootCauseCategory)}`, {
            target: bug.id,
            hint: `可选值：${BUG_ROOT_CAUSE_CATEGORIES.join(' / ')}`,
          }),
        );
      }
      return out;
    },
  },
  {
    id: 'B006',
    scope: 'bug',
    level: 'error',
    title: '拒绝 / 重复 / 暂不修复需原因',
    check(ctx): RuleFinding[] {
      const { bug } = ctx;
      if (!['rejected', 'duplicate', 'wontfix'].includes(bug.status)) return [];
      const out: RuleFinding[] = [];
      const reason = String(ctx.reason ?? bug.closeReason ?? '').trim();
      if (!reason) {
        out.push(finding('B006', 'error', '标记拒绝 / 重复 / 暂不修复必须填写原因', { target: bug.id, hint: '提供 --reason "<原因>"' }));
      }
      if (bug.status === 'duplicate') {
        const of = String(bug.duplicateOf ?? '').trim();
        if (!of) {
          out.push(finding('B006', 'error', '标记重复必须指定主缺陷（duplicate_of）', { target: bug.id, hint: '使用 --of <bug-id> 指定存在的其他缺陷' }));
        } else if (of === bug.id) {
          out.push(finding('B006', 'error', 'duplicate_of 不能指向自身', { target: bug.id, hint: '指定其他有效缺陷 ID' }));
        } else if (ctx.otherBugIds && !ctx.otherBugIds.includes(of)) {
          out.push(finding('B006', 'error', `duplicate_of 指向的缺陷不存在：${of}`, { target: bug.id, hint: '确认主缺陷 ID 后重试' }));
        }
      }
      return out;
    },
  },
];

registry.registerAll(bugRules as Rule[]);

export function runBugRules(bug: Bug, ctx: Omit<BugRuleContext, 'bug'> = {}): RuleFinding[] {
  const full: BugRuleContext = { bug, ...ctx };
  const out: RuleFinding[] = [];
  for (const r of bugRules) out.push(...runRule(r, full));
  return out;
}

export function bugRulesFor(ruleIds: string[], bug: Bug, ctx: Omit<BugRuleContext, 'bug'> = {}): RuleFinding[] {
  const full: BugRuleContext = { bug, ...ctx };
  const out: RuleFinding[] = [];
  for (const r of bugRules) {
    if (!ruleIds.includes(r.id)) continue;
    out.push(...runRule(r, full));
  }
  return out;
}
