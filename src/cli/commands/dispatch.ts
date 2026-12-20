import path from 'node:path';
import fsSync from 'node:fs';
import type { Command } from 'commander';
import { writeFileAtomic } from '../../adapters/fs/atomic';
import { updateFrontmatterFields } from '../../adapters/fs/frontmatter';
import { addWorktree } from '../../adapters/git/worktree';
import { checkCard } from '../../core/card/check';
import { transitionEventData } from '../../core/card/state';
import { checkDispatch, nextCandidates, toDagCards } from '../../core/dispatch/ready';
import { renderDispatchPacket } from '../../core/dispatch/packet';
import { buildDag } from '../../core/dag/build';
import { checkFlowTemplate } from '../../core/flow/check';
import { matchTemplates, type LoadedTemplate } from '../../core/flow/templates';
import { startFlow, describeFlow } from '../../core/flow/run';
import { slugify } from '../../shared/slug';
import {
  loadProject,
  loadCardEntries,
  requireCardEntry,
  loadSpecsWithMap,
  loadPlan,
  loadEventsFor,
  appendProjectEvent,
  loadAgentFiles,
  loadFlowTemplates,
  formatIssuesText,
} from '../helpers';
import { createFlowIO } from './flow';
import { emit } from '../../shared/output';
import { paint } from '../../shared/logger';
import { finding } from '../../core/rules/registry';

export function registerDispatch(program: Command): void {
  program
    .command('next')
    .description('按 WIP 与依赖推荐下一张可派单的卡')
    .option('--n <n>', '返回条数', '3')
    .action(async (options, cmd) => {
      const { root, config } = await loadProject();
      const entries = await loadCardEntries(root);
      const cards = entries.map((e) => e.card);
      const res = nextCandidates(cards, config);
      const n = Math.max(1, Number(options.n) || 3);
      if (res.wipFull) {
        emit(cmd, 'next', {
          ok: true,
          data: { wipFull: true, candidates: [] },
          human: '在制卡已达 WIP 上限，等待合并后再派单（或 dispatch --force 留痕越过）',
        });
        return;
      }
      const list = res.candidates.slice(0, n).map((c) => ({ id: c.card.id, title: c.card.title, wave: c.wave, critical: c.critical, size: c.card.size, type: c.card.type }));
      const lines = list.length
        ? ['推荐派单（按波次 → 关键路径 → ID 排序）：', ...list.map((c, i) => `  ${i + 1}. ${c.id}  ${c.type}/${c.size}  Wave ${c.wave}${c.critical ? '  ★ critical' : ''}  ${c.title}`)]
        : ['当前没有可派单的卡（检查依赖是否已 merged/done、状态是否 ready/planned、写入范围是否与在制卡冲突）'];
      emit(cmd, 'next', { ok: true, data: { wipFull: false, candidates: list }, human: lines.join('\n') });
    });

  program
    .command('dispatch <id>')
    .description('派单：就绪/WIP/槽位/计划门/冲突校验 → worktree + 派单包 → in_progress')
    .option('--no-worktree', '不创建 git worktree')
    .option('--force', '越过 WIP、槽位与同波冲突限制（写入事件留痕）')
    .option('--flow <id>', '指定 AgentFlow 模板')
    .option('--by <name>', '操作人')
    .action(async (id: string, options, cmd) => {
      const { root, paths, config } = await loadProject();
      const entries = await loadCardEntries(root);
      let entry = requireCardEntry(entries, id);
      const cardId = entry.card.id;
      const { map: specs, specs: specDocs } = await loadSpecsWithMap(root);
      const events = await loadEventsFor(root);

      // first-and-risk: the first dispatched card in the repo must have an approved plan
      if (config.plan.mode === 'first-and-risk' && !events.some((e) => e.event === 'dispatched') && !entry.card.plan.required) {
        const rawUpdated = updateFrontmatterFields(entry.raw, { 'plan.required': true });
        await writeFileAtomic(entry.filePath, rawUpdated);
        entry = { ...entry, raw: rawUpdated, card: { ...entry.card, plan: { ...entry.card.plan, required: true } } };
        const idx = entries.findIndex((e) => e.card.id === cardId);
        if (idx >= 0) entries[idx] = entry;
      }

      const cards = entries.map((e) => e.card);
      const checkRes = checkCard(entry.card, { config, allCardIds: cards.map((c) => c.id), specs }, entry.parseIssues);
      const cardCheckErrorCount = checkRes.issues.filter((i) => i.level === 'error').length;
      const planInfo = await loadPlan(root, cardId);
      const agentFiles = await loadAgentFiles(root);
      const dag = buildDag(toDagCards(cards), config);
      const check = checkDispatch({
        card: entry.card,
        cards,
        config,
        agents: agentFiles,
        cardCheckErrorCount,
        specs,
        planExists: planInfo.exists,
        planApproved: planInfo.approved,
        dag,
      });
      const force = !!options.force;
      const nonForceable = check.blockers.filter((b) => !b.forceable);
      const forceable = check.blockers.filter((b) => b.forceable);
      if (nonForceable.length || (!force && forceable.length)) {
        const blockers = [...nonForceable, ...forceable];
        const issues = blockers.map((b) => finding('DISPATCH', 'error', b.message));
        emit(cmd, 'dispatch', {
          ok: false,
          data: { card: cardId, blockers },
          issues,
          human: `✗ 不能派单 ${cardId}：\n` + blockers.map((b) => `  - ${b.message}`).join('\n'),
          exitCode: 1,
        });
        return;
      }

      // Flow matching & static validation (before side effects)
      const templates = await loadFlowTemplates(root, paths);
      let flowSel: LoadedTemplate | null = null;
      if (options.flow) {
        flowSel = templates.find((t) => t.template.id === options.flow) ?? null;
        if (!flowSel) {
          emit(cmd, 'dispatch', { ok: false, data: { card: cardId }, issues: [finding('F002', 'error', `未找到 flow 模板：${options.flow}`)], human: `✗ 未找到 flow 模板：${options.flow}`, exitCode: 1 });
          return;
        }
      } else {
        const hits = matchTemplates(entry.card, templates);
        if (hits.length > 1) {
          emit(cmd, 'dispatch', {
            ok: false,
            data: { card: cardId, matches: hits.map((h) => h.template.id) },
            issues: [finding('FLOW', 'error', `命中多个 flow 模板：${hits.map((h) => h.template.id).join(', ')}`)],
            human: `✗ 命中多个 flow 模板：${hits.map((h) => h.template.id).join(', ')}；请用 --flow <id> 指定或收窄 when`,
            exitCode: 1,
          });
          return;
        }
        if (hits.length === 1) flowSel = hits[0];
      }
      let flowToStart: LoadedTemplate | null = null;
      if (flowSel) {
        if (flowSel.template.trigger === 'manual') {
          if (options.flow) {
            emit(cmd, 'dispatch', {
              ok: false,
              data: { card: cardId, flow: flowSel.template.id },
              issues: [finding('FLOW', 'error', `模板 ${flowSel.template.id} 的 trigger 为 manual，只能在 dispatch 后显式 flow start`)],
              human: `✗ 模板 ${flowSel.template.id} 的 trigger 为 manual；请 dispatch 后执行 gatelane flow start ${cardId} --flow ${flowSel.template.id}`,
              exitCode: 1,
            });
            return;
          }
        } else {
          const findings = checkFlowTemplate(flowSel.raw, flowSel.fileName, {
            promptExists: (p) => fsSync.existsSync(path.join(root, p)),
            otherIds: templates.filter((t) => t !== flowSel).map((t) => t.template.id),
          });
          const errs = findings.filter((f) => f.level === 'error');
          if (errs.length) {
            emit(cmd, 'dispatch', {
              ok: false,
              data: { card: cardId, flow: flowSel.template.id, issues: findings },
              issues: findings,
              human: `✗ flow 模板 ${flowSel.template.id} 校验失败，阻断派单：\n${formatIssuesText(errs)}`,
              exitCode: 1,
            });
            return;
          }
          flowToStart = flowSel;
        }
      }

      // Branch + worktree
      const branch = config.git.branch_pattern
        .replace(/\{id\}/g, cardId.toLowerCase())
        .replace(/\{slug\}/g, slugify(entry.card.title));
      let wtPath: string | null = null;
      if (config.agents.worktree && options.worktree !== false) {
        const wt = await addWorktree(root, config, cardId, branch);
        wtPath = wt.path;
      }

      // Dispatch packet
      const packet = renderDispatchPacket({
        card: entry.card,
        rawCard: entry.raw,
        specs: specDocs,
        config,
        branch,
        worktree: wtPath,
      });
      const packetPath = path.join(paths.dispatchDir, `${cardId}.md`);
      await writeFileAtomic(packetPath, packet);

      // State migration + events
      const from = entry.card.status;
      const updatedRaw = updateFrontmatterFields(entry.raw, { status: 'in_progress' });
      await writeFileAtomic(entry.filePath, updatedRaw);
      const wave = dag.levels[cardId] ?? 1;
      await appendProjectEvent(
        root,
        'dispatched',
        { wave, branch, worktree: wtPath ?? '', ...(force ? { force: true } : {}), ...(flowToStart ? { flow: flowToStart.template.id } : {}) },
        cardId,
      );
      await appendProjectEvent(root, 'card_status', transitionEventData(from, 'in_progress', { by: options.by, force }), cardId);

      let flowRuntime = null;
      if (flowToStart) {
        const io = await createFlowIO(root);
        flowRuntime = await startFlow(io, { card: cardId, template: flowToStart.template, rawTemplate: flowToStart.raw });
      }

      const lines: string[] = [];
      lines.push(`${paint.green('✓')} 已派单 ${cardId}（Wave ${wave}）`);
      lines.push(`  分支：${branch}`);
      lines.push(`  worktree：${wtPath ?? '（未创建，--no-worktree 或 agents.worktree=false）'}`);
      lines.push(`  派单包：${path.relative(root, packetPath).replace(/\\/g, '/')}`);
      if (force && forceable.length) lines.push(`  ⚠ 已用 --force 越过：${forceable.map((b) => b.message).join('；')}`);
      if (config.agents.default_launch) {
        lines.push(`  启动提示：${wtPath ? `cd "${wtPath}" && ` : ''}${config.agents.default_launch}`);
      }
      if (flowRuntime && flowToStart) lines.push(`  Flow：${describeFlow(flowRuntime, flowToStart.template)}`);

      emit(cmd, 'dispatch', {
        ok: true,
        data: {
          card: cardId,
          wave,
          branch,
          worktree: wtPath,
          packet: path.relative(root, packetPath).replace(/\\/g, '/'),
          forced: force && forceable.length > 0,
          flow: flowRuntime,
        },
        human: lines.join('\n'),
      });
    });
}
