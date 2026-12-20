import path from 'node:path';
import fs from 'node:fs/promises';
import type { Command } from 'commander';
import { fileExists, writeFileAtomic } from '../../adapters/fs/atomic';
import { readTemplate, renderTemplateVars } from '../../adapters/prompts';
import { parseSpec } from '../../core/spec/parse';
import { checkSpec } from '../../core/spec/check';
import { buildApprovedSpec, canApprove } from '../../core/spec/approve';
import { buildRevisedSpec } from '../../core/spec/revise';
import { loadProject, readSpecRaw, appendProjectEvent, formatIssuesText } from '../helpers';
import { emit } from '../../shared/output';
import { GatelaneError } from '../../shared/errors';
import { isValidSpecId } from '../../shared/ids';
import { dateOnly } from '../../shared/time';
import { paint } from '../../shared/logger';
import { finding } from '../../core/rules/registry';

export function registerSpec(program: Command): void {
  const spec = program.command('spec').description('规格：新建 / 检查 / 冻结 / 变更 / 查看');

  spec
    .command('new <id>')
    .description('按模板创建规格（draft）')
    .option('--title <title>', '规格标题')
    .option('--owner <name>', '规格负责人', process.env.GATELANE_USER || process.env.USERNAME || process.env.USER || 'owner')
    .option('--from <file>', '粗需求文件，放入第 1 节')
    .action(async (id: string, options, cmd) => {
      if (!isValidSpecId(id)) throw new GatelaneError('USAGE', `规格 ID 不合法：${id}`, '使用 kebab-case：^[a-z][a-z0-9-]{0,47}$');
      const { root, paths, config } = await loadProject();
      const dest = path.join(paths.specs, `${id}.md`);
      if (await fileExists(dest)) throw new GatelaneError('VALIDATION', `规格已存在：${id}`, '用 spec revise 记录变更，或换一个 id');
      const title = String(options.title ?? id);
      let text = renderTemplateVars(await readTemplate('spec.md'), {
        id,
        title,
        owner: String(options.owner),
        date: dateOnly(new Date()),
      });
      if (options.from) {
        const fromPath = path.resolve(root, String(options.from));
        const rough = await fs.readFile(fromPath, 'utf8').catch(() => {
          throw new GatelaneError('NOT_FOUND', `找不到粗需求文件：${options.from}`, '确认路径后重试');
        });
        text = text.replace(
          /(## 1\. 背景与问题\n)([\s\S]*?)(\n## 2\.)/,
          `$1${rough.trim()}\n\n（待补充：目标/非目标、验收标准、边界与错误处理）\n$3`,
        );
      }
      await writeFileAtomic(dest, text);
      const parsed = parseSpec(text, dest);
      const res = checkSpec(parsed, config);
      emit(cmd, 'spec new', {
        ok: true,
        data: { id, file: path.relative(root, dest).replace(/\\/g, '/'), issues: res.issues },
        issues: res.issues,
        human: `${paint.green('✓')} 已创建规格 .gatelane/specs/${id}.md（draft）\n${res.issues.length ? '当前 lint 提示：\n' + formatIssuesText(res.issues) : ''}`,
      });
    });

  spec
    .command('check <id>')
    .description('执行规格 lint（S001–S005）')
    .action(async (id: string, _options, cmd) => {
      const { config } = await loadProject();
      const { raw, filePath } = await readSpecRaw(process.cwd(), id);
      const parsed = parseSpec(raw, filePath);
      const res = checkSpec(parsed, config);
      const human = [`spec check · ${id}`, res.issues.length ? formatIssuesText(res.issues) : `  ${paint.green('✓')} 全部通过`].join('\n');
      emit(cmd, 'spec check', {
        ok: res.ok,
        data: { id, version: parsed.version, status: parsed.status, issues: res.issues },
        issues: res.issues,
        human,
        exitCode: res.ok ? 0 : 1,
      });
    });

  spec
    .command('approve <id>')
    .description('人审通过并冻结规格（要求 spec check 通过）')
    .requiredOption('--by <name>', '批准人')
    .action(async (id: string, options, cmd) => {
      const { root, config } = await loadProject();
      const { raw, filePath } = await readSpecRaw(root, id);
      const parsed = parseSpec(raw, filePath);
      const res = checkSpec(parsed, config);
      if (!res.ok) {
        emit(cmd, 'spec approve', {
          ok: false,
          data: { id, issues: res.issues },
          issues: res.issues,
          human: `✗ 规格检查未通过，无法冻结：\n${formatIssuesText(res.issues)}`,
          exitCode: 1,
        });
        return;
      }
      if (!canApprove(parsed.status)) {
        throw new GatelaneError('VALIDATION', `规格 ${id} 当前状态为 ${parsed.status}，只有 draft/reviewed 可以冻结`, `需求变更请使用 gatelane spec revise ${id} --note "<变更说明>"`);
      }
      const approved = buildApprovedSpec(raw, String(options.by));
      await writeFileAtomic(filePath, approved.raw);
      await appendProjectEvent(root, 'spec_approved', { spec: id, version: approved.version, by: approved.approvedBy }, null);
      emit(cmd, 'spec approve', {
        ok: true,
        data: { id, version: approved.version, status: 'frozen', approvedBy: approved.approvedBy, approvedAt: approved.approvedAt },
        human: `${paint.green('✓')} 规格 ${id} 已冻结为 v${approved.version}（approved by ${approved.approvedBy}）`,
      });
    });

  spec
    .command('revise <id>')
    .description('记录需求变更：version+1、status=changed')
    .requiredOption('--note <text>', '变更说明')
    .action(async (id: string, options, cmd) => {
      const { root } = await loadProject();
      const { raw, filePath } = await readSpecRaw(root, id);
      const revised = buildRevisedSpec(raw, String(options.note));
      await writeFileAtomic(filePath, revised.raw);
      await appendProjectEvent(root, 'spec_revised', { spec: id, from_version: revised.fromVersion, to_version: revised.toVersion }, null);
      emit(cmd, 'spec revise', {
        ok: true,
        data: { id, fromVersion: revised.fromVersion, toVersion: revised.toVersion, status: 'changed' },
        human: `${paint.green('✓')} 规格 ${id} 已变更：v${revised.fromVersion} → v${revised.toVersion}（status: changed）；下游卡将触发契约漂移检查`,
      });
    });

  spec
    .command('show <id>')
    .description('打印规格或指定章节')
    .option('--section <n>', '章节编号')
    .action(async (id: string, options, cmd) => {
      const { raw, filePath } = await readSpecRaw(process.cwd(), id);
      const parsed = parseSpec(raw, filePath);
      if (options.section !== undefined) {
        const n = Number(options.section);
        const sec = parsed.sections.find((s) => s.number === n);
        if (!sec) {
          emit(cmd, 'spec show', { ok: false, data: { id }, issues: [finding('SPEC', 'error', `章节 ${n} 不存在`, { target: id })], human: `✗ 章节 ${n} 不存在`, exitCode: 1 });
          return;
        }
        emit(cmd, 'spec show', { ok: true, data: { id, section: { number: sec.number, title: sec.title, content: sec.content } }, human: `## ${sec.number}. ${sec.title}\n${sec.content.trimEnd()}` });
        return;
      }
      emit(cmd, 'spec show', { ok: true, data: { id, version: parsed.version, status: parsed.status, raw }, human: raw });
    });
}
