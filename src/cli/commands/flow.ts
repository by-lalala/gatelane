import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import type { Command } from 'commander';
import { execa } from 'execa';
import { readTextFile, writeJsonAtomic } from '../../adapters/fs/atomic';
import { readEvents, appendEvent, makeEvent } from '../../adapters/fs/events';
import { worktreePathFor } from '../../adapters/git/worktree';
import type { FlowRuntime, FlowTemplate } from '../../core/model/flow';
import { ACTIVE_FLOW_STATUSES } from '../../core/model/flow';
import { checkFlowTemplate } from '../../core/flow/check';
import { parseFlowTemplateRaw, matchTemplates, type LoadedTemplate } from '../../core/flow/templates';
import { startFlow, advanceFlow, reconcileFlow, describeFlow, type FlowIO } from '../../core/flow/run';
import { loadProject, loadCardEntries, requireCardEntry, loadEventsFor, formatIssuesText } from '../helpers';
import { emit } from '../../shared/output';
import { GatelaneError } from '../../shared/errors';
import { paint } from '../../shared/logger';
import { isoNow } from '../../shared/time';

export async function createFlowIO(root: string): Promise<FlowIO> {
  const { config, paths } = await loadProject(root);
  const promptExists = (rel: string): boolean => fsSync.existsSync(path.join(root, rel));
  const loadTemplate = async (flowId: string): Promise<{ template: FlowTemplate; raw: string } | null> => {
    for (const ext of ['.yaml', '.yml']) {
      const raw = await readTextFile(path.join(paths.flows, `${flowId}${ext}`));
      if (raw !== null) {
        const parsed = parseFlowTemplateRaw(raw, `${flowId}${ext}`);
        if (parsed.template) return { template: parsed.template, raw };
      }
    }
    return null;
  };
  return {
    async readRuntime(card: string): Promise<FlowRuntime | null> {
      const raw = await readTextFile(path.join(paths.runtimeFlows, `${card}.json`));
      if (!raw) return null;
      try {
        return JSON.parse(raw) as FlowRuntime;
      } catch {
        return null;
      }
    },
    async writeRuntime(card: string, rt: FlowRuntime): Promise<void> {
      await writeJsonAtomic(path.join(paths.runtimeFlows, `${card}.json`), rt);
    },
    async readEvents() {
      return readEvents(paths.events);
    },
    async appendEvent(evt) {
      await appendEvent(paths.events, evt);
    },
    loadTemplate,
    async runCommand(cmd: string, cwd: string) {
      const bin = process.env.GATELANE_BIN;
      let runCmd = cmd;
      if (bin && /^gatelane(\s|$)/.test(cmd)) {
        const prefix = /\.(m?js)$/i.test(bin) ? `"${process.execPath}" "${bin}"` : `"${bin}"`;
        runCmd = prefix + cmd.slice('gatelane'.length);
      }
      const res = await execa(runCmd, {
        shell: true,
        cwd,
        reject: false,
        all: true,
        timeout: 10 * 60 * 1000,
        env: { ...process.env, GATELANE_NO_COLOR: '1' },
      });
      return { exitCode: res.exitCode ?? 1, output: String(res.all ?? '') };
    },
    workdirFor(card: string) {
      const wt = worktreePathFor(root, config, card);
      return fsSync.existsSync(wt) ? wt : root;
    },
    promptExists,
  };
}

function runtimeLine(rt: FlowRuntime): string {
  return `${rt.card.padEnd(8)} ${describeFlow(rt)} · started ${rt.startedAt}`;
}

export function registerFlow(program: Command): void {
  const flow = program.command('flow').description('AgentFlow：卡内角色步骤模板（list / check / start / status / advance / abort）');

  flow
    .command('list')
    .description('列出 .gatelane/flows/*.yaml')
    .action(async (_options, cmd) => {
      const { root, paths } = await loadProject();
      let names: string[] = [];
      try {
        names = (await fs.readdir(paths.flows)).filter((n) => n.endsWith('.yaml') || n.endsWith('.yml')).sort();
      } catch {
        names = [];
      }
      const rows: any[] = [];
      for (const n of names) {
        const raw = await fs.readFile(path.join(paths.flows, n), 'utf8');
        const parsed = parseFlowTemplateRaw(raw, n);
        const findings = checkFlowTemplate(raw, n, { promptExists: (p) => fsSync.existsSync(path.join(root, p)), requirePromptFile: true });
        const errors = findings.filter((f) => f.level === 'error').length;
        const warns = findings.filter((f) => f.level !== 'error').length;
        rows.push({ id: parsed.template?.id ?? n, file: n, name: parsed.template?.name ?? '', when: parsed.template?.when ?? null, trigger: parsed.template?.trigger ?? '', ok: errors === 0, errors, warns });
      }
      const lines = ['ID                  TRIGGER      WHEN                         STATUS'];
      for (const r of rows) {
        lines.push(`${String(r.id).padEnd(20)}${String(r.trigger).padEnd(13)}${JSON.stringify(r.when ?? {}).padEnd(29)}${r.ok ? paint.green('ok') : paint.red('invalid')} (${r.errors} error / ${r.warns} warn)`);
      }
      if (!rows.length) lines.push('（.gatelane/flows/ 下没有模板；可执行 gatelane prompts sync 或手动放置 *.yaml）');
      emit(cmd, 'flow list', { ok: true, data: { flows: rows }, human: lines.join('\n') });
    });

  flow
    .command('check [id]')
    .description('对单个或全部模板执行 F001–F012 静态校验')
    .action(async (id: string | undefined, _options, cmd) => {
      const { root, paths } = await loadProject();
      let names: string[] = [];
      try {
        names = (await fs.readdir(paths.flows)).filter((n) => n.endsWith('.yaml') || n.endsWith('.yml')).sort();
      } catch {
        names = [];
      }
      const files: { name: string; raw: string; id: string | null }[] = [];
      for (const n of names) {
        const raw = await fs.readFile(path.join(paths.flows, n), 'utf8');
        const parsed = parseFlowTemplateRaw(raw, n);
        files.push({ name: n, raw, id: parsed.template?.id ?? null });
      }
      const targets = id ? files.filter((f) => f.id === id || f.name.replace(/\.ya?ml$/, '') === id) : files;
      if (id && !targets.length) {
        emit(cmd, 'flow check', { ok: false, data: { flows: [] }, issues: [{ rule: 'F002', level: 'error', message: `未找到 flow 模板：${id}` }], human: `✗ 未找到 flow 模板：${id}`, exitCode: 1 });
        return;
      }
      const issues: any[] = [];
      const rows: any[] = [];
      for (const t of targets) {
        const otherIds = files.filter((f) => f !== t && f.id).map((f) => f.id as string);
        const findings = checkFlowTemplate(t.raw, t.name, { promptExists: (p) => fsSync.existsSync(path.join(root, p)), otherIds });
        issues.push(...findings);
        rows.push({ file: t.name, id: t.id, ok: !findings.some((f) => f.level === 'error'), issues: findings });
      }
      const ok = !issues.some((i) => i.level === 'error');
      const lines = [`flow check · ${rows.length} 个模板`];
      for (const r of rows) lines.push(`  ${r.ok ? paint.green('✓') : paint.red('✗')} ${r.file}`);
      const errs = issues.filter((i) => i.level === 'error');
      const warns = issues.filter((i) => i.level !== 'error');
      if (errs.length) lines.push(formatIssuesText(errs));
      if (warns.length) lines.push(formatIssuesText(warns));
      emit(cmd, 'flow check', { ok, data: { flows: rows }, issues, human: lines.join('\n'), exitCode: ok ? 0 : 1 });
    });

  flow
    .command('start <card>')
    .description('为卡绑定并启动一次 Flow 运行')
    .option('--flow <id>', '显式指定 flow 模板 id')
    .option('--force', '已有活跃 flow 时强制（仍会先校验）')
    .action(async (cardId: string, options, cmd) => {
      const { root, paths } = await loadProject();
      const entries = await loadCardEntries(root);
      const card = requireCardEntry(entries, cardId).card;
      const io = await createFlowIO(root);
      const existing = await io.readRuntime(card.id);
      if (existing && ACTIVE_FLOW_STATUSES.includes(existing.status) && !options.force) {
        emit(cmd, 'flow start', {
          ok: false,
          data: { card: card.id, runtime: existing },
          issues: [{ rule: 'FLOW', level: 'error', message: `卡片 ${card.id} 已有活跃 flow ${existing.flowId}（状态 ${existing.status}）` }],
          human: `✗ 卡片 ${card.id} 已有活跃 flow ${existing.flowId}（状态 ${existing.status}）；先完成或 flow abort`,
          exitCode: 1,
        });
        return;
      }
      if (!['planned', 'in_progress'].includes(card.status)) {
        emit(cmd, 'flow start', {
          ok: false,
          data: { card: card.id, status: card.status },
          issues: [{ rule: 'FLOW', level: 'error', message: `卡片须处于 planned 或 in_progress（当前 ${card.status}）` }],
          human: `✗ 卡片 ${card.id} 状态为 ${card.status}，须处于 planned 或 in_progress 才能 flow start`,
          exitCode: 1,
        });
        return;
      }
      const templates: LoadedTemplate[] = [];
      let names: string[] = [];
      try {
        names = (await fs.readdir(paths.flows)).filter((n) => n.endsWith('.yaml') || n.endsWith('.yml')).sort();
      } catch {
        names = [];
      }
      for (const n of names) {
        const raw = await fs.readFile(path.join(paths.flows, n), 'utf8');
        const parsed = parseFlowTemplateRaw(raw, n);
        if (parsed.template) templates.push({ template: parsed.template, raw, fileName: n, filePath: path.join(paths.flows, n), hash: '' });
      }
      let selected: LoadedTemplate | null = null;
      if (options.flow) {
        selected = templates.find((t) => t.template.id === options.flow) ?? null;
        if (!selected) {
          emit(cmd, 'flow start', { ok: false, data: { card: card.id }, issues: [{ rule: 'F002', level: 'error', message: `未找到 flow 模板：${options.flow}` }], human: `✗ 未找到 flow 模板：${options.flow}`, exitCode: 1 });
          return;
        }
      } else {
        const hits = matchTemplates(card, templates);
        if (hits.length === 0) {
          emit(cmd, 'flow start', { ok: false, data: { card: card.id }, issues: [{ rule: 'FLOW', level: 'error', message: '没有任何 flow 模板的 when 匹配该卡' }], human: `✗ 没有匹配 ${card.id}（type=${card.type}, risk=${card.risk}）的 flow 模板；用 --flow <id> 指定或收窄 when`, exitCode: 1 });
          return;
        }
        if (hits.length > 1) {
          emit(cmd, 'flow start', { ok: false, data: { card: card.id, matches: hits.map((h) => h.template.id) }, issues: [{ rule: 'FLOW', level: 'error', message: `命中多个 flow 模板：${hits.map((h) => h.template.id).join(', ')}` }], human: `✗ 命中多个 flow 模板：${hits.map((h) => h.template.id).join(', ')}；请用 --flow <id> 指定`, exitCode: 1 });
          return;
        }
        selected = hits[0];
      }
      const otherIds = templates.filter((t) => t !== selected && t.template.id).map((t) => t.template.id);
      const findings = checkFlowTemplate(selected.raw, selected.fileName, { promptExists: (p) => fsSync.existsSync(path.join(root, p)), otherIds });
      const errors = findings.filter((f) => f.level === 'error');
      if (errors.length) {
        emit(cmd, 'flow start', { ok: false, data: { card: card.id, flow: selected.template.id, issues: findings }, issues: findings, human: `✗ 模板 ${selected.template.id} 校验失败：\n${formatIssuesText(errors)}`, exitCode: 1 });
        return;
      }
      const runtime = await startFlow(io, { card: card.id, template: selected.template, rawTemplate: selected.raw });
      emit(cmd, 'flow start', {
        ok: true,
        data: { card: card.id, runtime },
        human: `${paint.green('✓')} flow 已启动：${card.id} · ${describeFlow(runtime, selected.template)}`,
      });
    });

  flow
    .command('status [card]')
    .description('查看 flow 运行状态与历史')
    .action(async (cardId: string | undefined, _options, cmd) => {
      const { root } = await loadProject();
      const io = await createFlowIO(root);
      if (cardId) {
        const entries = await loadCardEntries(root);
        const card = requireCardEntry(entries, cardId).card;
        const rt = await reconcileFlow(io, card.id);
        if (!rt) {
          emit(cmd, 'flow status', { ok: true, data: { card: card.id, runtime: null }, human: `卡片 ${card.id} 没有 flow 运行记录` });
          return;
        }
        const lines = [runtimeLine(rt)];
        for (const h of rt.history) lines.push(`  - ${h.step} ${h.status} (attempt ${h.attempt}) ${h.endedAt}${h.by ? ` by ${h.by}` : ''}${h.note ? ` · ${h.note}` : ''}`);
        emit(cmd, 'flow status', { ok: true, data: { card: card.id, runtime: rt }, human: lines.join('\n') });
        return;
      }
      let names: string[] = [];
      try {
        names = (await fs.readdir(path.join(root, '.gatelane', 'runtime', 'flows'))).filter((n) => n.endsWith('.json')).sort();
      } catch {
        names = [];
      }
      const runtimes: FlowRuntime[] = [];
      for (const n of names) {
        const id = n.replace(/\.json$/, '');
        const rt = await reconcileFlow(io, id);
        if (rt) runtimes.push(rt);
      }
      const lines = runtimes.length ? runtimes.map(runtimeLine) : ['没有 flow 运行记录'];
      emit(cmd, 'flow status', { ok: true, data: { runtimes }, human: lines.join('\n') });
    });

  flow
    .command('advance <card>')
    .description('结束当前 run_agent 步骤：--pass 进入下一步，--fail 按 on_fail 回退')
    .option('--pass', '步骤通过')
    .option('--fail', '步骤失败')
    .option('--note <text>', '备注')
    .option('--by <name>', '操作人')
    .action(async (cardId: string, options, cmd) => {
      if (!!options.pass === !!options.fail) throw new GatelaneError('USAGE', '必须且只能指定 --pass 或 --fail 之一');
      const { root } = await loadProject();
      const entries = await loadCardEntries(root);
      const card = requireCardEntry(entries, cardId).card;
      const io = await createFlowIO(root);
      const runtime = await advanceFlow(io, { card: card.id, pass: !!options.pass, note: options.note, by: options.by });
      // Reconcile if the next step is a wait_for satisfied by an existing event
      const after = (await reconcileFlow(io, card.id)) ?? runtime;
      emit(cmd, 'flow advance', {
        ok: true,
        data: { card: card.id, runtime: after },
        human: `${paint.green('✓')} ${card.id} ${options.pass ? '--pass' : '--fail'} → ${describeFlow(after)}`,
      });
    });

  flow
    .command('abort <card>')
    .description('中止 flow 运行（不改卡片状态与槽位）')
    .requiredOption('--reason <text>', '中止原因')
    .action(async (cardId: string, options, cmd) => {
      const { root } = await loadProject();
      const entries = await loadCardEntries(root);
      const card = requireCardEntry(entries, cardId).card;
      const io = await createFlowIO(root);
      const rt = await io.readRuntime(card.id);
      if (!rt) {
        emit(cmd, 'flow abort', { ok: false, data: { card: card.id }, issues: [{ rule: 'FLOW', level: 'error', message: '没有 flow 运行记录' }], human: `✗ 卡片 ${card.id} 没有 flow 运行记录`, exitCode: 1 });
        return;
      }
      if (!ACTIVE_FLOW_STATUSES.includes(rt.status)) {
        emit(cmd, 'flow abort', { ok: false, data: { card: card.id, runtime: rt }, issues: [{ rule: 'FLOW', level: 'error', message: `flow 已是终态 ${rt.status}` }], human: `✗ flow 已是终态 ${rt.status}`, exitCode: 1 });
        return;
      }
      const now = new Date();
      rt.history.push({ step: rt.step, status: 'aborted', attempt: rt.attempt, endedAt: isoNow(now), ...(options.reason ? { note: String(options.reason) } : {}) });
      rt.status = 'aborted';
      rt.updatedAt = isoNow(now);
      await io.writeRuntime(card.id, rt);
      await io.appendEvent(makeEvent('flow_step', { flowId: rt.flowId, step: rt.step, status: 'aborted', attempt: rt.attempt, reason: String(options.reason) }, card.id, now));
      emit(cmd, 'flow abort', {
        ok: true,
        data: { card: card.id, runtime: rt },
        human: `${paint.green('✓')} flow 已中止：${card.id}（${options.reason}）；卡片状态与槽位不变`,
      });
    });
}
