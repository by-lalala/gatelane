import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import type { Command } from 'commander';
import { writeFileAtomic, fileExists, readTextFile } from '../../adapters/fs/atomic';
import { updateFrontmatterFields } from '../../adapters/fs/frontmatter';
import { readTemplate, renderTemplateVars } from '../../adapters/prompts';
import { headSha } from '../../adapters/git/git';
import { CARD_STATUSES, CARD_TYPES, type CardStatus } from '../../core/model/card';
import { parseCard, cardFileName } from '../../core/card/parse';
import { checkCard, checkAllCards } from '../../core/card/check';
import { splitCardBlocks } from '../../core/card/import';
import { validateTransition, transitionEventData } from '../../core/card/state';
import { buildDag } from '../../core/dag/build';
import { toDagCards, wipCounts } from '../../core/dispatch/ready';
import { hasApprovedReview } from '../../core/review';
import { loadProject, loadCardEntries, requireCardEntry, findCardEntry, loadSpecsWithMap, loadPlan, loadEventsFor, appendProjectEvent, readCardEvidence, hasGatePassAtHead, cardIdFromBranch, formatIssuesText } from '../helpers';
import { emit } from '../../shared/output';
import { GatelaneError } from '../../shared/errors';
import { isValidCardId } from '../../shared/ids';
import { slugify } from '../../shared/slug';
import { paint } from '../../shared/logger';
import { isoNow } from '../../shared/time';
import { svcMoveCard, svcHumanVerifyCard } from '../../adapters/card/service';

function makePlanTextLoader(root: string): (cardId: string) => string | null {
  const cache = new Map<string, string | null>();
  return (cardId: string) => {
    if (cache.has(cardId)) return cache.get(cardId) ?? null;
    const p = path.join(root, '.gatelane', 'plans', `${cardId}.md`);
    const text = fsSync.existsSync(p) ? fsSync.readFileSync(p, 'utf8') : null;
    cache.set(cardId, text);
    return text;
  };
}

export function registerCard(program: Command): void {
  const card = program.command('card').description('任务卡：新建 / 检查 / 导入 / 列表 / 详情 / 状态流转');

  card
    .command('new <id>')
    .description('按模板创建任务卡（backlog）')
    .requiredOption('--title <title>', '卡片标题')
    .requiredOption('--type <type>', `卡片类型（${CARD_TYPES.join('|')}）`)
    .action(async (id: string, options, cmd) => {
      if (!isValidCardId(id)) throw new GatelaneError('USAGE', `卡片 ID 不合法：${id}`, '使用 ^[A-Za-z][A-Za-z0-9_-]{0,31}$');
      if (!CARD_TYPES.includes(options.type)) throw new GatelaneError('USAGE', `type 非法：${options.type}`, `可选：${CARD_TYPES.join(' / ')}`);
      const { root, paths } = await loadProject();
      const entries = await loadCardEntries(root);
      if (findCardEntry(entries, id)) throw new GatelaneError('VALIDATION', `卡片已存在：${id}`, '换一个 ID 或直接编辑现有卡');
      const text = renderTemplateVars(await readTemplate('card.md'), { id, title: String(options.title), type: String(options.type) });
      const file = path.join(paths.cards, `${id}-${slugify(String(options.title))}.md`);
      await writeFileAtomic(file, text);
      emit(cmd, 'card new', {
        ok: true,
        data: { id, file: path.relative(root, file).replace(/\\/g, '/') },
        human: `${paint.green('✓')} 已创建任务卡 ${path.relative(root, file).replace(/\\/g, '/')}`,
      });
    });

  card
    .command('check [ids...]')
    .description('执行 C001–C014 与依赖引用校验，并回写 plan.required')
    .action(async (ids: string[], _options, cmd) => {
      const { root, config } = await loadProject();
      const entries = await loadCardEntries(root);
      const { map: specs } = await loadSpecsWithMap(root);
      const planText = makePlanTextLoader(root);
      const targets = ids.length ? ids.map((id) => requireCardEntry(entries, id)) : entries;
      const results = ids.length
        ? targets.map((t) => checkCard(t.card, { config, allCardIds: entries.map((e) => e.card.id), specs, planText }, t.parseIssues))
        : checkAllCards(entries, { config, specs, planText });

      // write back plan.required only
      for (let i = 0; i < targets.length; i++) {
        const entry = targets[i];
        const res = results[i];
        if (entry.card.plan.required !== res.planRequired) {
          const updated = updateFrontmatterFields(entry.raw, { 'plan.required': res.planRequired });
          await writeFileAtomic(entry.filePath, updated);
          entry.raw = updated;
          entry.card.plan.required = res.planRequired;
        }
      }

      const issues = results.flatMap((r) => r.issues);
      const ok = !issues.some((i) => i.level === 'error');
      const lines: string[] = [`card check · ${results.length} 张卡`];
      for (const r of results) {
        const errors = r.issues.filter((i) => i.level === 'error').length;
        const warns = r.issues.filter((i) => i.level !== 'error').length;
        const mark = errors ? paint.red('✗') : warns ? paint.yellow('⚠') : paint.green('✓');
        lines.push(`  ${mark} ${r.card.id.padEnd(8)} errors=${errors} warns=${warns} plan.required=${r.planRequired}`);
      }
      if (issues.length) lines.push(formatIssuesText(issues));
      emit(cmd, 'card check', {
        ok,
        data: { cards: results.map((r) => ({ id: r.card.id, ok: r.ok, planRequired: r.planRequired, issues: r.issues })) },
        issues,
        human: lines.join('\n'),
        exitCode: ok ? 0 : 1,
      });
    });

  card
    .command('import <file>')
    .description('导入 AI 拆卡结果（多卡 Markdown 或目录）')
    .option('--dry-run', '只输出校验报告，不落盘')
    .option('--force-write', '存在 error 时仍写入为 backlog 供人工修')
    .option('--requirement <id>', '把导入的卡片归属到指定需求（写入 requirement 字段）')
    .action(async (file: string, options, cmd) => {
      const { root, paths, config } = await loadProject();
      const entries = await loadCardEntries(root);
      const { map: specs } = await loadSpecsWithMap(root);
      const target = path.resolve(root, file);
      let files: string[] = [];
      try {
        const st = await fs.stat(target);
        if (st.isDirectory()) {
          files = (await fs.readdir(target)).filter((n) => n.endsWith('.md')).sort().map((n) => path.join(target, n));
        } else {
          files = [target];
        }
      } catch {
        throw new GatelaneError('NOT_FOUND', `找不到导入文件：${file}`, '确认路径后重试');
      }
      const blocks: { block: string; fileName: string; parseIssues: any[] }[] = [];
      for (const f of files) {
        const raw = await fs.readFile(f, 'utf8');
        let parts = splitCardBlocks(raw);
        if (!parts.length && /^\s*---/.test(raw) && /^\s*id\s*:/m.test(raw)) {
          parts = [{ index: 0, block: raw, data: {}, issues: [] }];
        }
        for (const p of parts) {
          const idGuess = String(p.data?.id ?? path.basename(f, '.md'));
          const fileName = cardFileName({ id: idGuess, title: String(p.data?.title ?? idGuess) });
          let block = p.block;
          if (options.requirement) {
            try {
              block = updateFrontmatterFields(block, { requirement: String(options.requirement) });
            } catch {
              // leave block unchanged; card check will surface the problem
            }
          }
          blocks.push({ block, fileName, parseIssues: p.issues });
        }
      }
      if (!blocks.length) {
        emit(cmd, 'card import', {
          ok: false,
          data: { count: 0, cards: [] },
          issues: [],
          human: '✗ 文件中没有可解析的卡片块（需要 --- frontmatter 且含 id）',
          exitCode: 1,
        });
        return;
      }
      const parsedBlocks = blocks.map((b) => {
        const p = parseCard(b.block, path.join(paths.cards, b.fileName));
        return { ...b, raw: b.block, card: p.card, parseIssues: [...b.parseIssues, ...p.parseIssues] };
      });
      const allIds = [...entries.map((e) => e.card.id), ...parsedBlocks.map((b) => b.card.id)];
      const planText = makePlanTextLoader(root);
      const results = parsedBlocks.map((b) => ({
        ...b,
        result: checkCard(b.card, { config, allCardIds: allIds, specs, planText }, b.parseIssues),
      }));
      const issues = results.flatMap((r) => r.result.issues);
      const errors = issues.filter((i) => i.level === 'error').length;
      const dryRun = !!options.dryRun;
      const forceWrite = !!options.forceWrite;
      const written: string[] = [];
      if (!dryRun && (errors === 0 || forceWrite)) {
        for (const r of results) {
          if (!r.card.id) continue;
          let rawOut = r.raw;
          if (forceWrite && r.card.status !== 'backlog') {
            rawOut = updateFrontmatterFields(rawOut, { status: 'backlog' });
          }
          const dest = path.join(paths.cards, cardFileName({ id: r.card.id, title: r.card.title }));
          await writeFileAtomic(dest, rawOut);
          written.push(cardFileName({ id: r.card.id, title: r.card.title }));
        }
        if (written.length) {
          await appendProjectEvent(root, 'card_imported', { count: written.length, cards: results.filter((r) => r.card.id).map((r) => r.card.id) }, null);
        }
      }
      const lines: string[] = [`card import · ${results.length} 张卡${dryRun ? '（dry-run）' : ''}`];
      for (const r of results) {
        const e = r.result.issues.filter((i) => i.level === 'error').length;
        const w = r.result.issues.filter((i) => i.level !== 'error').length;
        lines.push(`  ${e ? paint.red('✗') : paint.green('✓')} ${r.card.id.padEnd(8)} errors=${e} warns=${w} → ${r.fileName}`);
      }
      if (issues.length) lines.push(formatIssuesText(issues));
      if (!dryRun) lines.push(written.length ? `已写入：${written.join('、')}` : '未写入任何卡片');
      const ok = errors === 0 || forceWrite;
      emit(cmd, 'card import', {
        ok,
        data: { dryRun, errors, cards: results.map((r) => ({ id: r.card.id, ok: r.result.ok, file: r.fileName, issues: r.result.issues })), written },
        issues,
        human: lines.join('\n'),
        exitCode: ok ? 0 : 1,
      });
    });

  card
    .command('list')
    .description('列出卡片：ID、类型、状态、波次、风险、标题')
    .option('--status <status>', '按状态过滤')
    .option('--wave <n>', '按波次过滤')
    .action(async (options, cmd) => {
      const { root, config } = await loadProject();
      const entries = await loadCardEntries(root);
      const dag = buildDag(toDagCards(entries.map((e) => e.card)), config);
      let cards = entries.map((e) => e.card);
      if (options.status) cards = cards.filter((c) => c.status === options.status);
      if (options.wave !== undefined) cards = cards.filter((c) => dag.levels[c.id] === Number(options.wave));
      cards.sort((a, b) => (dag.levels[a.id] ?? 99) - (dag.levels[b.id] ?? 99) || a.id.localeCompare(b.id));
      const rows = cards.map((c) => ({ id: c.id, type: c.type, status: c.status, wave: dag.levels[c.id] ?? null, risk: c.risk, title: c.title }));
      const lines = ['ID      TYPE         STATUS       WAVE  RISK    TITLE'];
      for (const r of rows) {
        lines.push(`${r.id.padEnd(8)}${r.type.padEnd(13)}${r.status.padEnd(13)}${String(r.wave ?? '-').padEnd(6)}${r.risk.padEnd(8)}${r.title}`);
      }
      emit(cmd, 'card list', { ok: true, data: { cards: rows }, human: lines.join('\n') });
    });

  card
    .command('show <id>')
    .description('打印卡片内容与校验结果')
    .action(async (id: string, _options, cmd) => {
      const { root, config } = await loadProject();
      const entries = await loadCardEntries(root);
      const entry = requireCardEntry(entries, id);
      const { map: specs } = await loadSpecsWithMap(root);
      const res = checkCard(entry.card, { config, allCardIds: entries.map((e) => e.card.id), specs, planText: makePlanTextLoader(root) }, entry.parseIssues);
      const human = `${entry.raw.trimEnd()}\n\n校验结果：\n${formatIssuesText(res.issues)}`;
      emit(cmd, 'card show', {
        ok: res.ok,
        data: { id: entry.card.id, raw: entry.raw, issues: res.issues },
        issues: res.issues,
        human,
        exitCode: res.ok ? 0 : 1,
      });
    });

  card
    .command('id-from-branch <branch>')
    .description('从分支名解析卡片 ID')
    .action(async (branch: string, _options, cmd) => {
      const { root, config } = await loadProject();
      const entries = await loadCardEntries(root);
      const id = cardIdFromBranch(branch, config.git.branch_pattern, entries.map((e) => e.card.id));
      if (!id) {
        emit(cmd, 'card id-from-branch', {
          ok: false,
          data: { branch, id: null },
          issues: [],
          human: '',
          exitCode: 2,
        });
        process.stderr.write(`无法从分支 ${branch} 解析卡片 ID（pattern: ${config.git.branch_pattern}）\n`);
        return;
      }
      const g = (cmd as any).optsWithGlobals?.() ?? {};
      if (g.json) emit(cmd, 'card id-from-branch', { ok: true, data: { branch, id } });
      else {
        process.stdout.write(id + '\n');
        process.exitCode = 0;
      }
    });

  card
    .command('move <id> <status>')
    .description('带门禁校验的状态迁移')
    .option('--by <name>', '操作人')
    .option('--reason <text>', 'blocked/rejected 必填原因')
    .option('--force', '忽略 WIP 上限（记录事件）')
    .action(async (id: string, status: string, options, cmd) => {
      if (!(CARD_STATUSES as string[]).includes(status)) {
        throw new GatelaneError('USAGE', `未知状态：${status}`, `可选：${CARD_STATUSES.join(' / ')}`);
      }
      const { root } = await loadProject();
      const res = await svcMoveCard(root, id, {
        target: status,
        by: options.by ? String(options.by) : undefined,
        reason: options.reason ? String(options.reason) : undefined,
        force: !!options.force,
      });
      if (!res.ok) {
        const missing = res.missing ?? [];
        emit(cmd, 'card move', {
          ok: false,
          data: { id, target: status, missing },
          issues: missing.map((m) => ({ rule: 'STATE', level: 'error', message: m })),
          human: `✗ 不能把 ${id} 迁移到 ${status}：\n` + missing.map((m) => `  - ${m}`).join('\n'),
          exitCode: 1,
        });
        return;
      }
      const data = res.data ?? {};
      emit(cmd, 'card move', {
        ok: true,
        data: { id, from: res.from, to: res.to, ...data },
        human: `${paint.green('✓')} ${id}: ${res.from} → ${res.to}${options.by ? `（by ${options.by}）` : ''}`,
      });
    });

  card
    .command('human-verify <id>')
    .description('人工验证通过（卡片流转到 done 验收完毕前必须由人验证）')
    .requiredOption('--by <name>', '验证人')
    .option('--note <text>', '验证备注')
    .action(async (id: string, options, cmd) => {
      const { root } = await loadProject();
      const res = await svcHumanVerifyCard(root, id, {
        by: String(options.by),
        note: options.note ? String(options.note) : undefined,
      });
      emit(cmd, 'card human-verify', {
        ok: true,
        data: { id: res.cardId, verification: res.verification, file: res.file },
        human: `${paint.green('✓')} 已记录 ${res.cardId} 人工验证通过（by ${res.verification?.verified_by ?? String(options.by)}）→ ${res.file}`,
      });
    });
}
