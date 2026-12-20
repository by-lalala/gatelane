import type { GateReport, GateViolation, GateLevel } from '../model/gate';
import { GATE_RULES, getGateRuleById } from '../rules/gate/rules';
import { formatLocalDateTime } from '../../shared/time';

function levelLabel(level: GateLevel): string {
  if (level === 'block') return '❌ BLOCK';
  if (level === 'warn') return '⚠️ WARN';
  return 'ℹ️ ADVISORY';
}

export function renderGateMarkdown(report: GateReport, meta: { branch: string; baseLabel?: string; date?: Date }): string {
  const lines: string[] = [];
  lines.push(`# Gate Report · ${report.card} · ${meta.branch}`);
  const when = formatLocalDateTime(meta.date ?? new Date(report.generatedAt));
  lines.push(`HEAD: ${report.head.slice(0, 7)}   Base: ${meta.baseLabel ?? report.base}   生成时间: ${when}`);
  lines.push('');
  const active = report.violations.filter((v) => !v.waived);
  const block = active.filter((v) => v.effectiveLevel === 'block').length;
  const warn = active.filter((v) => v.effectiveLevel === 'warn').length;
  const advisory = active.filter((v) => v.effectiveLevel === 'advisory').length;
  const conclusion = report.passed ? '✅ PASS' : '❌ BLOCK';
  lines.push(`## 结论：${conclusion} （${block} 阻断 / ${warn} 警告${advisory ? ` / ${advisory} 提示` : ''}）`);
  lines.push('');
  lines.push('| 规则 | 级别 | 结果 | 说明 |');
  lines.push('| --- | --- | --- | --- |');
  for (const rr of report.ruleResults ?? []) {
    const def = getGateRuleById(rr.rule) ?? GATE_RULES.find((r) => r.id === rr.rule);
    const title = def ? `${rr.rule} ${rr.key}` : rr.rule;
    const vs = report.violations.filter((v) => v.rule === rr.rule && !v.waived);
    const waived = report.violations.filter((v) => v.rule === rr.rule && v.waived);
    let mark = rr.ok ? '✅' : rr.level === 'block' ? '❌' : rr.level === 'warn' ? '⚠️' : 'ℹ️';
    let detail = vs.map((v) => v.message).join('；') || '—';
    if (!vs.length && waived.length) {
      mark = '✅（已豁免）';
      detail = waived.map((v) => v.message).join('；');
    }
    lines.push(`| ${title} | ${rr.level} | ${mark} | ${detail.replace(/\|/g, '/')} |`);
  }
  lines.push('');
  lines.push('## 修复建议');
  const withHints = report.violations.filter((v) => !v.waived && v.hint);
  if (!withHints.length) {
    lines.push('无阻断项。');
  } else {
    withHints.forEach((v, i) => {
      lines.push(`${i + 1}. [${v.rule}] ${v.hint}${v.target ? `（${v.target}）` : ''}`);
    });
  }
  if (report.waivers?.length) {
    lines.push('');
    lines.push('## 豁免记录');
    for (const w of report.waivers) lines.push(`- ${w.rule}：${w.reason}（by ${w.by}）`);
  }
  return lines.join('\n') + '\n';
}

export function summarizeViolations(violations: GateViolation[]): string {
  return violations
    .map((v) => `${v.rule}${v.waived ? '(waived)' : ''} ${v.message}`)
    .join('; ');
}
