import type { Card } from '../model/card';
import type { Spec } from '../model/spec';
import type { Config } from '../config/schema';
import { isGlob } from '../../adapters/fs/glob';
import { isoNow } from '../../shared/time';

export interface DispatchPacketInput {
  card: Card;
  rawCard: string;
  specs: Spec[];
  config: Config;
  branch: string;
  worktree: string | null;
  now?: Date;
}

function specExcerpt(spec: Spec): string {
  const wanted = ['接口与数据契约', '边界与错误处理'];
  const picked = spec.sections.filter((s) => wanted.some((w) => s.title.includes(w)));
  if (!picked.length) return spec.body.trim().slice(0, 2000);
  return picked.map((s) => `### ${s.title}\n${s.content.trim()}`).join('\n\n');
}

export function renderDispatchPacket(input: DispatchPacketInput): string {
  const { card, config, branch, worktree } = input;
  const now = input.now ?? new Date();
  const lines: string[] = [];
  lines.push(`# 派单包 · ${card.id} · ${card.title}`);
  lines.push('');
  lines.push('> 只做这一张卡。遇到范围外问题：停下、汇报，不要顺手改。');
  lines.push('');
  lines.push('## 1. 任务卡');
  lines.push('');
  lines.push(input.rawCard.trim());
  lines.push('');
  lines.push('## 2. 冻结契约（禁止修改）');
  lines.push('');
  const refs = card.contractRefs.length ? card.contractRefs : input.specs.slice(0, 1).map((s) => ({ spec: s.id, version: s.version }));
  const specLines: string[] = [];
  for (const ref of refs) {
    const spec = input.specs.find((s) => s.id === ref.spec);
    if (!spec) {
      specLines.push(`- 规格：${ref.spec} @ v${ref.version}（未找到文件，请先确认规格）`);
      continue;
    }
    specLines.push(`- 规格：${spec.id} @ v${spec.version}（${spec.filePath}）`);
    specLines.push('');
    specLines.push(specExcerpt(spec));
  }
  lines.push(specLines.length ? specLines.join('\n') : '- 本卡未引用契约规格；以任务卡 AC 为准');
  lines.push('');
  lines.push('## 3. 文件所有权');
  lines.push('');
  lines.push('- ✅ 允许修改（write_scope）：');
  for (const e of card.writeScope) lines.push(`  - ${e}`);
  if (!card.writeScope.length) lines.push('  - （空：本卡不修改任何文件）');
  lines.push('- 📖 只读参考：');
  for (const e of card.readOnly) lines.push(`  - ${e}`);
  if (!card.readOnly.length) lines.push('  - （无）');
  lines.push('- ⛔ 禁止修改：其他一切文件（尤其路由总表、package.json、`.gatelane/specs/`）');
  lines.push('');
  lines.push('## 4. 验证与验收');
  lines.push('');
  const cmds = card.verifyCommands.length ? card.verifyCommands.map((c) => `\`${c}\``).join('、') : '（无命令型验证）';
  lines.push(`- 命令：${cmds}`);
  const manualAcs = card.acceptance.filter((a) => a.verify === 'manual').map((a) => a.id);
  lines.push(`- AC：${card.acceptance.map((a) => a.id).join('、') || '（无）'}（见卡）${manualAcs.length ? `；manual AC 完成后提醒人工执行 \`gatelane ac confirm ${card.id} ${manualAcs[0]} --by <you>\`` : ''}`);
  lines.push('');
  lines.push('## 5. 工作流程（必须按顺序）');
  lines.push('');
  lines.push(`0. 开工上报：\`gatelane agent report --card ${card.id} --state working --step "阅读卡片与契约"\``);
  lines.push('   （若由 `gatelane agent watch <id> -- <启动命令>` 包装启动，起止与心跳自动上报，仅需阶段切换时 report）');
  lines.push(`1. 复述理解 + 输出计划（≤ 10 行）→ 等待确认（本卡 plan.required=${card.plan.required ? 'true，需先 plan approve' : 'false，可自检后开始'}）`);
  lines.push('2. 先写失败测试（`--state testing --step "编写/运行失败测试"`），确认因预期原因失败');
  lines.push('3. 最小实现使其通过；不做范围外改动；不新增依赖（`--state working --step "实现 AC"`）');
  lines.push('4. 运行验证命令，贴出输出摘要（`--state verifying --step "gatelane verify ' + card.id + '"`）');
  lines.push(`5. 提交 → 运行 \`gatelane verify ${card.id}\` → \`gatelane gate pr --card ${card.id}\``);
  lines.push(`6. 修复门禁问题直至通过；开 PR，附 AC 对账表（AC → 命令/测试 → 实际输出）${manualAcs.length ? `；并执行 \`gatelane ac confirm ${card.id} ${manualAcs.join(' ')} --by <you>\`` : ''}`);
  lines.push('7. 收尾上报：`--state exited --note "PR 已开"` 或 `--state blocked --note "<阻塞原因>"`');
  lines.push('');
  lines.push('## 6. 熔断（触发任一立即停止并汇报）');
  lines.push('');
  lines.push('同一问题失败 2 次；需要改契约；需要改范围外文件；需要新增依赖；验证命令超时。');
  lines.push('');
  lines.push('## 7. 交付物');
  lines.push('');
  lines.push('PR 链接 + AC 对账表 + 偏离说明 + 遗留问题。');
  lines.push('');
  lines.push('## 8. 上下文索引');
  lines.push('');
  lines.push('- 项目规则：AGENTS.md');
  lines.push(`- 分支 / worktree：${branch} / ${worktree ?? '（未创建 worktree）'}`);
  lines.push(`- 生成时间：${isoNow(now)}`);
  lines.push(`- 最大并发约束：WIP in_progress=${config.wip.in_progress}，Agent 槽位=${config.agents.max_total}`);
  return lines.join('\n') + '\n';
}

export function sanitizeScopeNote(scope: string[]): string {
  return scope.filter((s) => !isGlob(s)).join(', ');
}
