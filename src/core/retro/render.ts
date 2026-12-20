import type { RetroData } from './collect';
import type { MetricsSnapshot } from '../metrics/aggregate';
import { renderMetricsMarkdown } from '../metrics/aggregate';

const ATTRIBUTIONS = ['需求', '规格', '卡', '契约', '规则', '测试'];

export function renderRetroMarkdown(data: RetroData, metrics: MetricsSnapshot, date: string): string {
  const lines: string[] = [];
  lines.push(`# 复盘草稿 · ${date}`);
  lines.push('');
  lines.push('> 本文件由 `gatelane retro` 生成，只依据事件日志与失败记录，不臆测。由人审后把结论回写到规则、测试或模板。');
  lines.push('');
  lines.push('## 1. 数据摘要');
  lines.push('');
  lines.push(renderMetricsMarkdown(metrics).replace(/^# GateLane 指标\n\n/, '').trim());
  lines.push('');
  lines.push('## 2. 返工与失败清单');
  lines.push('');
  if (!data.failedGates.length && !data.rejected.length && !data.blocked.length && !data.reworkCards.length) {
    lines.push('- 本期无失败 gate、打回或阻塞记录');
  }
  if (data.failedGates.length) {
    lines.push('### 失败的 gate');
    for (const g of data.failedGates) lines.push(`- ${g.ts} ${g.card}：${g.violations.join('、') || '（未记录规则 ID）'}`);
    lines.push('');
  }
  if (data.rejected.length) {
    lines.push('### 评审打回');
    for (const r of data.rejected) lines.push(`- ${r.ts} ${r.card}：${r.reason || '（无原因）'}`);
    lines.push('');
  }
  if (data.blocked.length) {
    lines.push('### 阻塞');
    for (const b of data.blocked) lines.push(`- ${b.ts} ${b.card}：${b.reason || '（无原因）'}`);
    lines.push('');
  }
  if (data.reworkCards.length) {
    lines.push(`### 返工卡（${data.reworkCards.length}）：${data.reworkCards.join('、')}`);
    lines.push('');
  }
  lines.push('## 3. 归因追问清单');
  lines.push('');
  if (!data.reworkCards.length) {
    lines.push('- 无返工卡需要归因');
  } else {
    for (const card of data.reworkCards) {
      lines.push(`### ${card}`);
      lines.push(`- 归因（勾选一类）：${ATTRIBUTIONS.map((a) => `[ ] ${a}`).join(' ')}`);
      lines.push('- 卡返工的原因是什么？首次失败的规则或评审意见是哪一条？');
      lines.push('- 是输入（需求/规格/契约）没对齐，还是卡本身的设计或粒度有问题？');
      lines.push('- 需要新增或调整哪条规则 / 测试 / 模板 / 清单，才能下次提前拦住？');
      lines.push('');
    }
  }
  lines.push('## 4. 规则 / 测试 / 模板改进建议');
  lines.push('');
  lines.push('- （待填写）每条建议必须落到「规则 / 测试 / 模板 / 清单」之一，并由人审后合入；本命令不自动修改 AGENTS.md。');
  return lines.join('\n') + '\n';
}

export function renderRulesDraft(data: RetroData, metrics: MetricsSnapshot, date: string): string {
  const lines: string[] = [];
  lines.push(`# 规则改进草稿 · ${date}`);
  lines.push('');
  lines.push('> 由 `gatelane retro --draft-rules` 生成，**不自动修改 AGENTS.md**，请人工审阅后再合并。');
  lines.push('');
  lines.push('## 依据');
  lines.push('');
  lines.push(`- 返工卡：${data.reworkCards.length ? data.reworkCards.join('、') : '无'}`);
  lines.push(`- 失败 gate：${data.failedGates.length ? data.failedGates.map((g) => `${g.card}(${g.violations.join('/')})`).join('；') : '无'}`);
  lines.push(`- 一次通过率：${metrics.firstPassRate === null ? '—' : `${Math.round(metrics.firstPassRate * 100)}%`}；返工率：${metrics.reworkRate === null ? '—' : `${Math.round(metrics.reworkRate * 100)}%`}`);
  lines.push('');
  lines.push('## 建议条目（待人工审阅）');
  lines.push('');
  lines.push('- [ ] 规则：<针对哪条 S/C/D/G/F 规则、阈值或级别调整>');
  lines.push('- [ ] 测试：<新增/调整哪个契约测试、E2E 或回归用例>');
  lines.push('- [ ] 模板：<更新哪个 Prompt / 规格模板 / 卡模板 / AGENTS.md 条目>');
  return lines.join('\n') + '\n';
}
