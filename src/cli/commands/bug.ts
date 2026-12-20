import path from 'node:path';
import fs from 'node:fs/promises';
import type { Command } from 'commander';
import {
  svcAnalyzeBug,
  svcCheckBug,
  svcCloseBug,
  svcConfirmBug,
  svcCreateBug,
  svcDuplicateBug,
  svcGetBug,
  svcListBugs,
  svcRejectBug,
  svcRejectBugVerification,
  svcReopenBug,
  svcSaveBug,
  svcSetBugDdl,
  svcSplitBug,
  svcStartBug,
  svcSubmitBugVerify,
  svcWontfixBug,
  type BugActionResult,
} from '../../adapters/bug/service';
import {
  svcCreateBugBranch,
  svcGetBugBranches,
  svcMergeBugBranch,
  svcSetBugBranch,
} from '../../adapters/bug/branchService';
import { emit } from '../../shared/output';
import { paint } from '../../shared/logger';
import { GatelaneError } from '../../shared/errors';
import { exitCodeForError } from '../../shared/exitCodes';
import type { RuleFinding } from '../../core/rules/registry';

async function readText(root: string, file: string): Promise<string> {
  try {
    return await fs.readFile(path.resolve(root, file), 'utf8');
  } catch {
    throw new GatelaneError('NOT_FOUND', `找不到文件：${file}`, '确认路径后重试');
  }
}

function formatIssues(issues: RuleFinding[]): string[] {
  return issues.map(
    (i) => `  ${i.level === 'error' ? paint.red('error') : paint.yellow('warn')} [${i.rule}] ${i.message}${i.hint ? `（${i.hint}）` : ''}`,
  );
}

function errorIssues(e: GatelaneError): RuleFinding[] {
  if (Array.isArray(e.details)) return e.details as RuleFinding[];
  return [{ rule: 'BUG', level: 'error', message: e.message, ...(e.hint ? { hint: e.hint } : {}) }];
}

type Runner = () => Promise<void>;

/** Wrap a CLI action so GatelaneError becomes a normal JSON envelope + exit code. */
function guarded(cmd: Command, command: string, fn: Runner): Promise<void> {
  return fn().catch((e: any) => {
    if (e instanceof GatelaneError) {
      const issues = errorIssues(e);
      const lines = [`✗ ${e.message}`, ...(e.hint ? [`  → ${e.hint}`] : []), ...formatIssues(issues.filter((i) => i.message !== e.message))];
      emit(cmd, command, {
        ok: false,
        data: null,
        issues,
        human: lines.join('\n'),
        exitCode: exitCodeForError(e.code),
      });
      return;
    }
    throw e;
  });
}

function emitActionResult(cmd: Command, command: string, prefix: string, res: BugActionResult, extra?: Record<string, unknown>): void {
  if (!res.ok) {
    emit(cmd, command, {
      ok: false,
      data: { detail: res.detail, issues: res.issues, ...extra },
      issues: res.issues,
      human: [`✗ ${prefix}校验未通过：`, ...formatIssues(res.issues)].join('\n'),
      exitCode: 1,
    });
    return;
  }
  const d = res.detail;
  const promoted = res.promoted?.length ? `\n  已置为 ready：${res.promoted.join('、')}` : '';
  emit(cmd, command, {
    ok: true,
    data: { detail: d, issues: [], ...(res.promoted ? { promoted: res.promoted } : {}), ...extra },
    human: `${paint.green('✓')} 缺陷 ${d.id} · ${d.statusLabel} · ${d.title}${promoted}\n  提示：${d.nextHint}`,
  });
}

export function registerBug(program: Command): void {
  const bug = program
    .command('bug')
    .description('缺陷修复工作流：分诊 → 复现定位 → 修复 → 回归验证 → 合并关闭 → 重开');

  bug
    .command('list')
    .description('列出工作台中的缺陷')
    .option('--project <id>', '按项目过滤')
    .option('--status <status>', '按状态过滤（new/confirmed/analyzing/fixing/verifying/closed/rejected/duplicate/wontfix）')
    .option('--severity <severity>', '按严重级别过滤（S1/S2/S3/S4）')
    .option('--q <keyword>', '按标题 / ID / 负责人 / 环境 / 根因 / DDL 搜索')
    .action(async (options, cmd) => {
      await guarded(cmd, 'bug list', async () => {
        const res = await svcListBugs(process.cwd(), {
          ...(options.project ? { project: String(options.project) } : {}),
          ...(options.status ? { status: String(options.status) } : {}),
          ...(options.severity ? { severity: String(options.severity) } : {}),
          ...(options.q ? { q: String(options.q) } : {}),
        });
        const lines: string[] = [`缺陷 · ${res.total} 条`];
        for (const b of res.bugs) {
          const prog = b.progress.total ? `${b.progress.done}/${b.progress.total}` : '—';
          lines.push(`  ${b.id}  ${b.severity}  ${b.statusLabel.padEnd(5)}  ${b.projectFolder.padEnd(18)}  修复卡 ${prog.padEnd(5)}  ${b.title}`);
        }
        if (!res.bugs.length) lines.push('  （暂无缺陷；用 gatelane bug new --title "..." --project <id> --severity S2 新建）');
        emit(cmd, 'bug list', { ok: true, data: res, human: lines.join('\n') });
      });
    });

  bug
    .command('show <id>')
    .description('查看缺陷详情（字段、关联卡、分支、允许动作、阻塞项）')
    .action(async (id: string, _options, cmd) => {
      await guarded(cmd, 'bug show', async () => {
        const d = await svcGetBug(process.cwd(), id);
        if (!d) throw new GatelaneError('NOT_FOUND', `缺陷不存在：${id}`, '运行 gatelane bug list 查看可用缺陷');
        const lines = [
          `${d.id} · ${d.title}`,
          `  状态：${d.statusLabel} ｜ 严重级别：${d.severityLabel} ｜ 修复方式：${d.fixModeLabel} ｜ 项目：${d.projectFolder}（${d.projectName}）`,
          `  负责人：${d.owner || '—'} ｜ 报告人：${d.reporter || '—'} ｜ 环境：${d.environment || '—'} ｜ 影响版本：${d.affectedVersion || '—'}`,
          `  修复分支：${d.branch || '—'}${d.branchMergedAt ? `（已合并于 ${d.branchMergedAt}${d.mergeCommit ? `，commit ${d.mergeCommit.slice(0, 7)}` : ''}）` : ''}`,
          `  DDL（截止时间）：${d.ddl || '未设置'} ｜ 关联需求：${d.requirement || '—'} ｜ 重开次数：${d.reopenedCount}`,
          `  关联修复卡：${d.linkedCards.length} 张（done ${d.progress.done}/${d.progress.total}，人工验证 ${d.progress.verified}）`,
          `  提示：${d.nextHint}`,
        ];
        if (d.blockers.length) {
          lines.push('  阻塞项：');
          lines.push(...formatIssues(d.blockers));
        }
        const allowed = Object.entries(d.allowed)
          .filter(([, ok]) => ok)
          .map(([k]) => k);
        lines.push(`  允许动作：${allowed.length ? allowed.join('、') : '（无）'}`);
        lines.push('', d.content);
        emit(cmd, 'bug show', { ok: true, data: d, human: lines.join('\n') });
      });
    });

  bug
    .command('new')
    .description('新建缺陷（草稿，状态 new）')
    .requiredOption('--title <title>', '缺陷标题')
    .requiredOption('--project <id>', '目标项目 ID')
    .requiredOption('--severity <severity>', '严重级别：S1 / S2 / S3 / S4')
    .option('--fix-mode <mode>', '修复方式：standard / hotfix', 'standard')
    .option('--owner <name>', '负责人')
    .option('--reporter <name>', '报告人')
    .option('--env <environment>', '环境与版本，例如 "prod / v1.4.2"')
    .option('--affected-version <version>', '影响版本')
    .option('--requirement <id>', '关联来源需求 ID')
    .option('--repro-file <file>', '从文件读入复现步骤')
    .option('--ddl <ddl>', '截止时间（YYYY-MM-DD 或 YYYY-MM-DD HH:mm）')
    .action(async (options, cmd) => {
      await guarded(cmd, 'bug new', async () => {
        const root = process.cwd();
        const reproSteps = options.reproFile ? await readText(root, String(options.reproFile)) : undefined;
        const d = await svcCreateBug(root, {
          title: String(options.title),
          project: String(options.project),
          severity: String(options.severity),
          fixMode: String(options.fixMode ?? 'standard'),
          ...(options.owner ? { owner: String(options.owner) } : {}),
          ...(options.reporter ? { reporter: String(options.reporter) } : {}),
          ...(options.env ? { environment: String(options.env) } : {}),
          ...(options.affectedVersion ? { affectedVersion: String(options.affectedVersion) } : {}),
          ...(options.requirement ? { requirement: String(options.requirement) } : {}),
          ...(options.ddl ? { ddl: String(options.ddl) } : {}),
          ...(reproSteps !== undefined ? { reproSteps } : {}),
        });
        emit(cmd, 'bug new', {
          ok: true,
          data: d,
          human: `${paint.green('✓')} 已创建缺陷 ${d.id}（${d.severityLabel} · ${d.statusLabel}）：${d.title}\n  下一步：gatelane bug confirm ${d.id} --owner <name>`,
        });
      });
    });

  bug
    .command('save <id>')
    .description('保存缺陷（new/confirmed/analyzing 可编辑）')
    .option('--file <md>', '用 Markdown 文件内容覆盖缺陷正文')
    .option('--title <title>', '修改标题')
    .option('--severity <severity>', '修改严重级别')
    .option('--fix-mode <mode>', '修改修复方式')
    .option('--owner <name>', '修改负责人')
    .option('--env <environment>', '修改环境')
    .option('--root-cause <text>', '修改根因分析（frontmatter root_cause）')
    .option('--root-cause-category <category>', '修改根因分类')
    .option('--repro-verified', '标记已复现并记录失败回归用例')
    .option('--repro-command <cmd>', '失败回归测试/复现命令')
    .option('--repro-steps <text>', '修改「复现步骤」区块')
    .option('--expected <text>', '修改期望结果')
    .option('--actual <text>', '修改实际结果')
    .option('--fix-plan <text>', '修改「修复与回归方案」区块')
    .option('--requirement <id>', '关联来源需求（传空字符串清除）')
    .action(async (id: string, options, cmd) => {
      await guarded(cmd, 'bug save', async () => {
        const root = process.cwd();
        const content = options.file ? await readText(root, String(options.file)) : undefined;
        const d = await svcSaveBug(root, id, {
          ...(content !== undefined ? { content } : {}),
          ...(options.title !== undefined ? { title: String(options.title) } : {}),
          ...(options.severity !== undefined ? { severity: String(options.severity) } : {}),
          ...(options.fixMode !== undefined ? { fixMode: String(options.fixMode) } : {}),
          ...(options.owner !== undefined ? { owner: String(options.owner) } : {}),
          ...(options.env !== undefined ? { environment: String(options.env) } : {}),
          ...(options.rootCause !== undefined ? { rootCause: String(options.rootCause) } : {}),
          ...(options.rootCauseCategory !== undefined ? { rootCauseCategory: String(options.rootCauseCategory) } : {}),
          ...(options.reproVerified ? { reproVerified: true } : {}),
          ...(options.reproCommand !== undefined ? { reproCommand: String(options.reproCommand) } : {}),
          ...(options.reproSteps !== undefined ? { reproSteps: String(options.reproSteps) } : {}),
          ...(options.expected !== undefined ? { expected: String(options.expected) } : {}),
          ...(options.actual !== undefined ? { actual: String(options.actual) } : {}),
          ...(options.fixPlan !== undefined ? { fixPlan: String(options.fixPlan) } : {}),
          ...(options.requirement !== undefined ? { requirement: String(options.requirement) } : {}),
        });
        emit(cmd, 'bug save', {
          ok: true,
          data: d,
          human: `${paint.green('✓')} 已保存缺陷 ${d.id}（${d.statusLabel}，${d.content.length} 字符）`,
        });
      });
    });

  bug
    .command('confirm <id>')
    .description('确认缺陷（new → confirmed，校验 B001/B003）')
    .option('--owner <name>', '负责人')
    .option('--severity <severity>', '严重级别 S1–S4')
    .option('--fix-mode <mode>', '修复方式 standard / hotfix')
    .action(async (id: string, options, cmd) => {
      await guarded(cmd, 'bug confirm', async () => {
        const d = await svcConfirmBug(process.cwd(), id, {
          ...(options.owner !== undefined ? { owner: String(options.owner) } : {}),
          ...(options.severity !== undefined ? { severity: String(options.severity) } : {}),
          ...(options.fixMode !== undefined ? { fixMode: String(options.fixMode) } : {}),
        });
        emit(cmd, 'bug confirm', {
          ok: true,
          data: d,
          human: `${paint.green('✓')} 缺陷 ${d.id} 已确认（${d.severityLabel} · ${d.fixModeLabel}）\n  下一步：${
            d.fixMode === 'hotfix' ? `gatelane bug split ${d.id} 后直接 start` : `gatelane bug analyze ${d.id}`
          }`,
        });
      });
    });

  bug
    .command('reject <id>')
    .description('拒绝缺陷（new/confirmed → rejected）')
    .requiredOption('--reason <reason>', '拒绝原因')
    .action(async (id: string, options, cmd) => {
      await guarded(cmd, 'bug reject', async () => {
        const d = await svcRejectBug(process.cwd(), id, { reason: String(options.reason) });
        emit(cmd, 'bug reject', { ok: true, data: d, human: `${paint.green('✓')} 缺陷 ${d.id} 已拒绝：${options.reason}` });
      });
    });

  bug
    .command('duplicate <id>')
    .description('标记重复缺陷（new/confirmed → duplicate）')
    .requiredOption('--of <bug-id>', '主缺陷 ID')
    .requiredOption('--reason <reason>', '原因')
    .action(async (id: string, options, cmd) => {
      await guarded(cmd, 'bug duplicate', async () => {
        const d = await svcDuplicateBug(process.cwd(), id, { of: String(options.of), reason: String(options.reason) });
        emit(cmd, 'bug duplicate', { ok: true, data: d, human: `${paint.green('✓')} 缺陷 ${d.id} 已标记为重复（主缺陷 ${options.of}）` });
      });
    });

  bug
    .command('wontfix <id>')
    .description('标记暂不修复（new/confirmed → wontfix）')
    .requiredOption('--reason <reason>', '原因')
    .action(async (id: string, options, cmd) => {
      await guarded(cmd, 'bug wontfix', async () => {
        const d = await svcWontfixBug(process.cwd(), id, { reason: String(options.reason) });
        emit(cmd, 'bug wontfix', { ok: true, data: d, human: `${paint.green('✓')} 缺陷 ${d.id} 已标记暂不修复：${options.reason}` });
      });
    });

  bug
    .command('analyze <id>')
    .description('开始复现定位（confirmed → analyzing；hotfix 跳过）')
    .action(async (id: string, _options, cmd) => {
      await guarded(cmd, 'bug analyze', async () => {
        const d = await svcAnalyzeBug(process.cwd(), id);
        emit(cmd, 'bug analyze', {
          ok: true,
          data: d,
          human: `${paint.green('✓')} 缺陷 ${d.id} 进入「复现定位」\n  下一步：补齐复现记录/根因/修复与回归方案，gatelane bug split ${d.id} 生成修复卡`,
        });
      });
    });

  bug
    .command('split <id>')
    .description('生成 bugfix 修复任务卡（默认 1 张，可 --cards N）')
    .option('--cards <n>', '生成修复卡数量（1–10）', '1')
    .option('--write-scope <files>', '修复 write_scope，逗号分隔')
    .option('--verify-cmd <cmd>', '验证/回归命令（默认 pnpm test）')
    .option('--fix-scope <text>', '修复范围说明（写入修复卡）')
    .action(async (id: string, options, cmd) => {
      await guarded(cmd, 'bug split', async () => {
        const res = await svcSplitBug(process.cwd(), id, {
          cards: Number(options.cards ?? 1),
          ...(options.writeScope ? { writeScope: String(options.writeScope) } : {}),
          ...(options.verifyCmd ? { verifyCommands: String(options.verifyCmd) } : {}),
          ...(options.fixScope ? { fixScope: String(options.fixScope) } : {}),
        });
        const lines: string[] = [`${paint.green('✓')} 缺陷 ${id} 生成修复卡：${res.cards.length} 张`];
        for (const c of res.cards) {
          lines.push(`  ${c.ok ? paint.green('✓') : paint.red('✗')} ${c.id.padEnd(6)} ${c.title} → ${c.fileName}`);
          if (c.issues.length) lines.push(...formatIssues(c.issues).map((l) => `    ${l.trim()}`));
        }
        lines.push(`  下一步：关联分支 gatelane bug branch-create ${id}，然后 gatelane bug start ${id}`);
        emit(cmd, 'bug split', {
          ok: true,
          data: { cards: res.cards, issues: res.issues, detail: res.detail },
          issues: res.issues,
          human: lines.join('\n'),
        });
      });
    });

  bug
    .command('start <id>')
    .description('开始修复：校验 B004（分支、修复卡、复现/根因、DAG），backlog 卡置 ready')
    .action(async (id: string, _options, cmd) => {
      await guarded(cmd, 'bug start', async () => {
        const res = await svcStartBug(process.cwd(), id);
        emitActionResult(cmd, 'bug start', '开始修复', res);
      });
    });

  bug
    .command('submit-verify <id>')
    .description('提交验证：关联卡全部 done + 人工验证 + verify 通过 + C015')
    .action(async (id: string, _options, cmd) => {
      await guarded(cmd, 'bug submit-verify', async () => {
        const res = await svcSubmitBugVerify(process.cwd(), id);
        emitActionResult(cmd, 'bug submit-verify', '提交验证', res);
      });
    });

  bug
    .command('reject-verification <id>')
    .description('验证不通过，退回修复中（verifying → fixing）')
    .requiredOption('--reason <reason>', '验证不通过原因')
    .action(async (id: string, options, cmd) => {
      await guarded(cmd, 'bug reject-verification', async () => {
        const res = await svcRejectBugVerification(process.cwd(), id, { reason: String(options.reason) });
        emitActionResult(cmd, 'bug reject-verification', '退回修复', res);
      });
    });

  bug
    .command('merge-branch <id>')
    .description('合并缺陷修复分支（仅 verifying，关联卡全部 done + 人工验证通过）')
    .option('--source <branch>', '源分支（默认当前缺陷关联分支）')
    .option('--target <branch>', '目标分支（默认项目 base_branch）')
    .option('--mode <mode>', '合并模式 no-ff / ff-only', 'no-ff')
    .action(async (id: string, options, cmd) => {
      await guarded(cmd, 'bug merge-branch', async () => {
        const res = await svcMergeBugBranch(process.cwd(), id, {
          ...(options.source ? { source: String(options.source) } : {}),
          ...(options.target ? { target: String(options.target) } : {}),
          mode: String(options.mode ?? 'no-ff'),
        });
        emit(cmd, 'bug merge-branch', {
          ok: true,
          data: res,
          human: `${paint.green('✓')} 已将 ${res.merge.source} 合并到 ${res.merge.target}${res.merge.commit ? `（commit ${res.merge.commit.slice(0, 7)}）` : ''}\n  下一步：gatelane bug close ${id} --by <acceptor> --fixed-version <v> --root-cause <category>`,
        });
      });
    });

  bug
    .command('close <id>')
    .description('关闭缺陷（verifying → closed，校验 B005 关闭门禁）')
    .option('--by <name>', '验收人（可选，单用户默认 owner）')
    .requiredOption('--fixed-version <version>', '修复版本')
    .requiredOption('--root-cause <category>', '根因分类（code/boundary/concurrency/data/config/dependency/regression/other）')
    .option('--note <note>', '关闭备注')
    .action(async (id: string, options, cmd) => {
      await guarded(cmd, 'bug close', async () => {
        const res = await svcCloseBug(process.cwd(), id, {
          ...(options.by !== undefined ? { by: String(options.by) } : {}),
          fixedVersion: String(options.fixedVersion),
          rootCauseCategory: String(options.rootCause),
          ...(options.note !== undefined ? { note: String(options.note) } : {}),
        });
        emitActionResult(cmd, 'bug close', '关闭缺陷', res);
      });
    });

  bug
    .command('reopen <id>')
    .description('重新打开缺陷（closed/rejected/wontfix → confirmed；duplicate 不可重开）')
    .requiredOption('--reason <reason>', '重开原因')
    .action(async (id: string, options, cmd) => {
      await guarded(cmd, 'bug reopen', async () => {
        const res = await svcReopenBug(process.cwd(), id, { reason: String(options.reason) });
        emitActionResult(cmd, 'bug reopen', '重新打开缺陷', res);
      });
    });

  bug
    .command('branch <id>')
    .description('查看、选择或清除缺陷关联的修复分支')
    .option('--set <branch>', '选择已有分支')
    .option('--clear', '清除关联分支')
    .action(async (id: string, options, cmd) => {
      await guarded(cmd, 'bug branch', async () => {
        const root = process.cwd();
        if (options.clear && options.set !== undefined) {
          throw new GatelaneError('USAGE', '--set 与 --clear 不能同时使用', `gatelane bug branch ${id} --set fix/bug-0001-xxx`);
        }
        if (options.set === undefined && !options.clear) {
          const view = await svcGetBugBranches(root, id);
          const lines = [
            `缺陷 ${id} 分支视图：${view.isGitRepo ? `仓库 ${view.repoName}` : '非 Git 仓库'}`,
            `  当前修复分支：${view.bugBranch || '—'}（${view.bugBranchExists ? '存在' : '不存在或未设置'}）`,
            `  可合并：${view.mergeReady ? '是' : `否（${view.mergeBlockers[0] ?? '存在阻塞项'}）`}`,
          ];
          for (const b of view.branches) lines.push(`  ${b.isBugBranch ? '●' : '○'} ${b.name}${b.current ? '（当前）' : ''}`);
          emit(cmd, 'bug branch', { ok: true, data: view, human: lines.join('\n') });
          return;
        }
        const res = await svcSetBugBranch(root, id, options.clear ? null : String(options.set));
        emit(cmd, 'bug branch', {
          ok: true,
          data: res,
          human: options.clear ? `${paint.green('✓')} 已清除缺陷 ${id} 的关联分支` : `${paint.green('✓')} 缺陷 ${id} 关联分支已设置为 ${res.detail.branch}`,
        });
      });
    });

  bug
    .command('branch-create <id>')
    .description('新建分支并关联到缺陷（默认命名 fix/<bugId>-<slug>）')
    .option('--name <branch>', '分支名称')
    .option('--from <base>', '基准分支')
    .action(async (id: string, options, cmd) => {
      await guarded(cmd, 'bug branch-create', async () => {
        const res = await svcCreateBugBranch(process.cwd(), id, {
          ...(options.name ? { name: String(options.name) } : {}),
          ...(options.from ? { from: String(options.from) } : {}),
        });
        emit(cmd, 'bug branch-create', {
          ok: true,
          data: res,
          human: `${paint.green('✓')} 已新建分支 ${res.branch}（基于 ${res.from}）并关联到缺陷 ${id}`,
        });
      });
    });

  bug
    .command('ddl <id>')
    .description('手动填写或清除缺陷的 DDL（截止时间）：YYYY-MM-DD 或 YYYY-MM-DD HH:mm')
    .option('--set <value>', '设置 DDL')
    .option('--clear', '清除 DDL')
    .action(async (id: string, options, cmd) => {
      await guarded(cmd, 'bug ddl', async () => {
        if (options.clear && options.set !== undefined) {
          throw new GatelaneError('USAGE', '--set 与 --clear 不能同时使用', `gatelane bug ddl ${id} --set "2026-12-31 18:00"`);
        }
        if (!options.clear && options.set === undefined) {
          throw new GatelaneError('USAGE', '需要 --set <value> 或 --clear', `gatelane bug ddl ${id} --set "2026-12-31 18:00"`);
        }
        const res = await svcSetBugDdl(process.cwd(), id, options.clear ? null : String(options.set));
        emit(cmd, 'bug ddl', {
          ok: true,
          data: { ddl: res.ddl, previous: res.previous, detail: res.detail },
          human: res.ddl ? `${paint.green('✓')} 缺陷 ${id} 的 DDL 已设置为 ${res.ddl}` : `${paint.green('✓')} 已清除缺陷 ${id} 的 DDL`,
        });
      });
    });

  bug
    .command('check <id>')
    .description('输出缺陷当前阻塞项（B001–B006）与允许动作')
    .action(async (id: string, _options, cmd) => {
      await guarded(cmd, 'bug check', async () => {
        const res = await svcCheckBug(process.cwd(), id);
        const allowed = Object.entries(res.allowed)
          .filter(([, ok]) => ok)
          .map(([k]) => k);
        const lines = [
          res.ok ? `${paint.green('✓')} 缺陷 ${id} 无阻塞项` : `${paint.red('✗')} 缺陷 ${id} 存在 ${res.issues.filter((i) => i.level === 'error').length} 个阻塞项`,
          `  允许动作：${allowed.length ? allowed.join('、') : '（无）'}`,
          ...formatIssues(res.issues),
        ];
        emit(cmd, 'bug check', {
          ok: res.ok,
          data: { ok: res.ok, blockers: res.issues, allowed: res.allowed, detail: res.detail },
          issues: res.issues,
          human: lines.join('\n'),
          exitCode: res.ok ? 0 : 1,
        });
      });
    });
}
