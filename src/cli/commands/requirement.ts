import path from 'node:path';
import fs from 'node:fs/promises';
import type { Command } from 'commander';
import {
  svcListRequirements,
  svcGetRequirement,
  svcCreateRequirement,
  svcSaveRequirement,
  svcAiOptimizeRequirement,
  svcConfirmRequirement,
  svcSplitRequirement,
  svcSubmitSplitResult,
  svcImportRequirementCards,
  svcStartRequirement,
  svcCompleteRequirement,
  svcSetRequirementDdl,
} from '../../adapters/requirement/service';
import { emit } from '../../shared/output';
import { paint } from '../../shared/logger';
import { GatelaneError } from '../../shared/errors';

async function readContentFile(root: string, file: string): Promise<string> {
  const p = path.resolve(root, file);
  try {
    return await fs.readFile(p, 'utf8');
  } catch {
    throw new GatelaneError('NOT_FOUND', `找不到文件：${file}`, '确认路径后重试');
  }
}

export function registerRequirement(program: Command): void {
  const req = program
    .command('requirement')
    .description('开发需求：草稿 → AI 优化 → 人工确认 → 提交拆卡 → 导入任务卡 → 开始执行');

  req
    .command('list')
    .description('列出工作台中的开发需求')
    .option('--project <id>', '按项目过滤')
    .option('--status <status>', '按状态过滤（draft/ai_review/confirmed/splitting/developing/completed）')
    .action(async (options, cmd) => {
      const root = process.cwd();
      const res = await svcListRequirements(root);
      let list = res.requirements;
      if (options.project) list = list.filter((r) => r.project === options.project);
      if (options.status) list = list.filter((r) => r.status === options.status);
      const lines: string[] = [`开发需求 · ${list.length} 条`];
      for (const r of list) {
        const prog = r.progress.total ? `${r.progress.done}/${r.progress.total}` : '—';
        lines.push(`  ${r.id}  ${r.statusLabel.padEnd(6)}  ${r.projectFolder.padEnd(24)}  卡 ${prog.padEnd(6)}  ${r.title}`);
      }
      if (!list.length) lines.push('  （暂无需求；用 gatelane requirement new --title "..." --project <id> 新建）');
      emit(cmd, 'requirement list', { ok: true, data: { total: res.total, counts: res.counts, requirements: list }, human: lines.join('\n') });
    });

  req
    .command('show <id>')
    .description('查看需求详情（状态、进度、关联卡与拆卡包）')
    .action(async (id: string, _options, cmd) => {
      const detail = await svcGetRequirement(process.cwd(), id);
      if (!detail) throw new GatelaneError('NOT_FOUND', `需求不存在：${id}`, '运行 gatelane requirement list 查看可用需求');
      const lines: string[] = [
        `${detail.id} · ${detail.title}`,
        `  状态：${detail.statusLabel}（base=${detail.baseStatus}，AI=${detail.aiStateLabel}） · 项目：${detail.projectFolder}（${detail.projectName}）`,
        `  目录：${detail.folderPath} · 关联任务卡：${detail.linkedCards.length} 张（完成 ${detail.progress.done}/${detail.progress.total}）`,
        `  DDL（截止时间）：${detail.ddl || '未设置'}${detail.branch ? ` · 分支：${detail.branch}` : ''}`,
        `  提示：${detail.nextHint}`,
      ];
      if (detail.splitPacket) lines.push(`  拆卡指令包：${detail.splitPacketPath}`);
      if (detail.splitResult.exists) {
        lines.push(`  拆卡结果：${detail.splitResult.candidates.length} 张候选卡（可导入 ${detail.splitResult.okCount} 张） · ${detail.splitResultPath}`);
      }
      lines.push('', detail.content);
      emit(cmd, 'requirement show', { ok: true, data: detail, human: lines.join('\n') });
    });

  req
    .command('new')
    .description('新建开发需求（草稿）')
    .requiredOption('--title <title>', '需求标题')
    .requiredOption('--project <id>', '目标项目 ID（文件夹名）')
    .option('--file <md>', '从 Markdown 文件读入需求内容')
    .option('--owner <name>', '负责人', process.env.GATELANE_USER || process.env.USERNAME || process.env.USER || 'owner')
    .action(async (options, cmd) => {
      const root = process.cwd();
      const content = options.file ? await readContentFile(root, String(options.file)) : '';
      const detail = await svcCreateRequirement(root, {
        title: String(options.title),
        project: String(options.project),
        content,
        owner: String(options.owner),
        sourceName: options.file ? path.basename(String(options.file)) : null,
      });
      emit(cmd, 'requirement new', {
        ok: true,
        data: detail,
        human: `${paint.green('✓')} 已创建需求 ${detail.id}（草稿）：${detail.title} → 项目 ${detail.projectFolder}\n  文件夹：${detail.folderPath}/requirement.md`,
      });
    });

  req
    .command('save <id>')
    .description('保存需求草稿/待审阅内容')
    .option('--file <md>', '用 Markdown 文件内容覆盖需求正文')
    .option('--title <title>', '修改标题')
    .action(async (id: string, options, cmd) => {
      if (!options.file && options.title === undefined) {
        throw new GatelaneError('USAGE', '至少提供 --file 或 --title 之一', `gatelane requirement save ${id} --file draft.md`);
      }
      const root = process.cwd();
      const detail = await svcSaveRequirement(root, id, {
        ...(options.file ? { content: await readContentFile(root, String(options.file)) } : {}),
        ...(options.title !== undefined ? { title: String(options.title) } : {}),
      });
      emit(cmd, 'requirement save', {
        ok: true,
        data: detail,
        human: `${paint.green('✓')} 已保存需求 ${detail.id}（${detail.statusLabel}，${detail.content.length} 字符）`,
      });
    });

  req
    .command('ai-optimize <id>')
    .description('保存并发送 AI 优化（内置模板增强；配置 workspace.ai.command 可接外部 AI）')
    .option('--file <md>', '发送前用 Markdown 文件内容覆盖需求正文')
    .action(async (id: string, options, cmd) => {
      const root = process.cwd();
      const content = options.file ? await readContentFile(root, String(options.file)) : undefined;
      const detail = await svcAiOptimizeRequirement(root, id, { ...(content !== undefined ? { content } : {}) }, { wait: true });
      const ok = detail.aiState === 'done';
      const lines = [
        `${ok ? paint.green('✓') : paint.red('✗')} 需求 ${detail.id} AI 优化${ok ? '完成' : '失败'}（${detail.aiOptimizer ?? 'builtin'}）`,
        ok ? `  请人工审阅修改后执行：gatelane requirement confirm ${detail.id} --by <you>` : `  原因：${detail.aiError ?? '未知错误'}`,
      ];
      emit(cmd, 'requirement ai-optimize', {
        ok,
        data: detail,
        issues: ok ? [] : [{ rule: 'AI', level: 'error', message: detail.aiError ?? 'AI 优化失败' }],
        human: lines.join('\n'),
        exitCode: ok ? 0 : 1,
      });
    });

  req
    .command('confirm <id>')
    .description('人工审阅确认需求（确认后才能提交 Agent 拆卡）')
    .requiredOption('--by <name>', '确认人')
    .option('--file <md>', '确认前用 Markdown 文件内容保存人工修改')
    .action(async (id: string, options, cmd) => {
      const root = process.cwd();
      const detail = await svcConfirmRequirement(root, id, {
        by: String(options.by),
        ...(options.file ? { content: await readContentFile(root, String(options.file)) } : {}),
      });
      emit(cmd, 'requirement confirm', {
        ok: true,
        data: detail,
        human: `${paint.green('✓')} 需求 ${detail.id} 已由 ${String(options.by)} 确认；下一步：gatelane requirement split ${detail.id}`,
      });
    });

  req
    .command('split <id>')
    .description('提交 Agent 拆卡：生成拆卡指令包（split-packet.md）')
    .action(async (id: string, _options, cmd) => {
      const detail = await svcSplitRequirement(process.cwd(), id);
      emit(cmd, 'requirement split', {
        ok: true,
        data: detail,
        human: `${paint.green('✓')} 需求 ${detail.id} 已进入「任务拆分」，拆卡指令包：${detail.splitPacketPath}\n  把指令包交给 Agent 生成多卡 Markdown，然后：gatelane requirement import-cards ${detail.id} <file.md>`,
      });
    });

  req
    .command('submit-split <id> <file>')
    .description('提交 Agent 拆卡结果（多卡 Markdown）到 split-result.md，看板需求页会列出候选卡供直接勾选')
    .action(async (id: string, file: string, _options, cmd) => {
      const root = process.cwd();
      const markdown = await readContentFile(root, file);
      const detail = await svcSubmitSplitResult(root, id, markdown);
      const sr = detail.splitResult;
      const lines: string[] = [`${paint.green('✓')} 已提交拆卡结果：${sr.candidates.length} 张候选卡（可导入 ${sr.okCount} 张）→ ${detail.splitResultPath}`];
      for (const c of sr.candidates) {
        lines.push(`  ${c.ok ? paint.green('✓') : paint.red('✗')} ${c.id.padEnd(8)} ${c.type.padEnd(11)} ${c.title}${c.isUpdate ? '（同需求已有卡，导入将覆盖）' : ''}`);
        for (const i of c.issues) lines.push(`      ${i.level === 'error' ? paint.red('error') : paint.yellow('warn')} [${i.rule}] ${i.message}${i.hint ? ` — ${i.hint}` : ''}`);
      }
      lines.push(`  下一步：打开看板「需求」页直接勾选候选项导入，或 gatelane requirement import-cards ${id} --select <卡ID,...>`);
      emit(cmd, 'requirement submit-split', { ok: true, data: detail, issues: sr.issues, human: lines.join('\n') });
    });

  req
    .command('import-cards <id> [file]')
    .description('导入任务卡：--select 从拆卡结果中按选中 ID 导入；或给 <file> 直接导入多卡 Markdown')
    .option('--select <ids>', '从拆卡结果（split-result.md）中导入选中的卡片 ID，逗号分隔')
    .action(async (id: string, file: string | undefined, options, cmd) => {
      const root = process.cwd();
      let res;
      if (options.select) {
        const ids = String(options.select)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (!ids.length) throw new GatelaneError('USAGE', '--select 需要至少一个卡片 ID', `gatelane requirement import-cards ${id} --select R1,R2`);
        res = await svcImportRequirementCards(root, id, { selected: ids });
      } else if (file) {
        const markdown = await readContentFile(root, file);
        res = await svcImportRequirementCards(root, id, { markdown });
      } else {
        throw new GatelaneError('USAGE', '需要提供拆卡结果文件或 --select <卡ID,...>', `gatelane requirement import-cards ${id} --select R1,R2`);
      }
      const lines: string[] = [`需求 ${id} 导入拆卡结果：${res.ok ? `成功写入 ${res.count} 张卡` : '失败（未写入任何卡）'}`];
      for (const r of res.results) {
        lines.push(`  ${r.ok ? paint.green('✓') : paint.red('✗')} ${r.id.padEnd(8)} ${r.isUpdate ? '（覆盖）' : ''} ${r.title} → ${r.fileName}`);
      }
      for (const i of res.issues) lines.push(`  ${i.level === 'error' ? paint.red('error') : paint.yellow('warn')} [${i.rule}] ${i.message}${i.hint ? `（${i.hint}）` : ''}`);
      emit(cmd, 'requirement import-cards', {
        ok: res.ok,
        data: { ok: res.ok, count: res.count, results: res.results, issues: res.issues },
        issues: res.issues,
        human: lines.join('\n'),
        exitCode: res.ok ? 0 : 1,
      });
    });

  req
    .command('start <id>')
    .description('开始执行：校验任务卡与 DAG，将 backlog 卡置为 ready，需求进入「开发中」')
    .action(async (id: string, _options, cmd) => {
      const res = await svcStartRequirement(process.cwd(), id);
      const lines: string[] = [];
      if (!res.ok) {
        lines.push(`✗ 无法开始执行需求 ${id}：`);
        for (const i of res.issues) lines.push(`  [${i.rule}] ${i.message}${i.hint ? `（${i.hint}）` : ''}`);
      } else {
        lines.push(`${paint.green('✓')} 需求 ${id} 已进入「开发中」`);
        if (res.promoted?.length) lines.push(`  已置为 ready：${res.promoted.join('、')}`);
        if (res.next?.length) {
          lines.push('  下一步可派单（gatelane next / dispatch）：');
          for (const n of res.next) lines.push(`    ${n.id}  Wave ${n.wave}${n.critical ? '  ★ critical' : ''}  ${n.title}`);
        } else {
          lines.push('  当前没有可立即派单的卡（检查依赖或计划门）');
        }
      }
      emit(cmd, 'requirement start', {
        ok: res.ok,
        data: { ok: res.ok, promoted: res.promoted ?? [], next: res.next ?? [], issues: res.issues, detail: res.detail },
        issues: res.issues,
        human: lines.join('\n'),
        exitCode: res.ok ? 0 : 1,
      });
    });

  req
    .command('complete <id>')
    .description('确认开发完毕：仅当所有关联任务卡均已验收完毕（done）且经过人工验证')
    .action(async (id: string, _options, cmd) => {
      const res = await svcCompleteRequirement(process.cwd(), id);
      const lines: string[] = [];
      if (!res.ok) {
        lines.push(`✗ 需求 ${id} 尚不能确认开发完毕：`);
        for (const i of res.issues) lines.push(`  [${i.rule}] ${i.message}${i.hint ? `（${i.hint}）` : ''}`);
      } else {
        lines.push(`${paint.green('✓')} 需求 ${id} 已确认开发完毕（${res.detail.linkedCards.length} 张任务卡全部验收完毕并通过人工验证）`);
      }
      emit(cmd, 'requirement complete', {
        ok: res.ok,
        data: { ok: res.ok, detail: res.detail, issues: res.issues },
        issues: res.issues,
        human: lines.join('\n'),
        exitCode: res.ok ? 0 : 1,
      });
    });

  req
    .command('ddl <id>')
    .description('手动填写或清除需求的 DDL（截止时间）：YYYY-MM-DD 或 YYYY-MM-DD HH:mm')
    .option('--set <value>', '设置 DDL，例如 "2026-12-31 18:00"')
    .option('--clear', '清除 DDL')
    .action(async (id: string, options, cmd) => {
      if (options.clear && options.set !== undefined) {
        throw new GatelaneError('USAGE', '--set 与 --clear 不能同时使用', `gatelane requirement ddl ${id} --set "2026-12-31 18:00"`);
      }
      if (!options.clear && options.set === undefined) {
        throw new GatelaneError('USAGE', '需要 --set <value> 或 --clear', `gatelane requirement ddl ${id} --set "2026-12-31 18:00"`);
      }
      const res = await svcSetRequirementDdl(process.cwd(), id, options.clear ? null : String(options.set));
      emit(cmd, 'requirement ddl', {
        ok: true,
        data: { ddl: res.ddl, previous: res.previous, detail: res.detail },
        human: res.ddl
          ? `${paint.green('✓')} 需求 ${id} 的 DDL 已设置为 ${res.ddl}`
          : `${paint.green('✓')} 已清除需求 ${id} 的 DDL`,
      });
    });
}
