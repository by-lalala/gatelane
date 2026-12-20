import path from 'node:path';
import type { Command } from 'commander';
import { execa } from 'execa';
import { writeJsonAtomic, readTextFile } from '../../adapters/fs/atomic';
import { parseAgentRuntime, upsertAgentRuntime, isValidAgentState } from '../../core/agents/runtime';
import { summarizeAgents } from '../../core/agents/status';
import { AGENT_STATES } from '../../core/model/agent';
import { loadProject, loadCardEntries, requireCardEntry, appendProjectEvent, loadAgentFiles } from '../helpers';
import { emit } from '../../shared/output';
import { GatelaneError } from '../../shared/errors';
import { paint } from '../../shared/logger';
import { isoNow } from '../../shared/time';
import { svcReportAgent } from '../../adapters/agents/service';

export function registerAgent(program: Command): void {
  const agent = program.command('agent').description('Agent 运行态：report / list / watch');

  agent
    .command('report')
    .description('上报 Agent 当前状态与步骤（upsert runtime/agents/<card>.json）')
    .requiredOption('--card <id>', '卡片 ID')
    .requiredOption('--state <state>', `状态（${AGENT_STATES.join('|')}）`)
    .option('--step <text>', '当前步骤')
    .option('--note <text>', '备注')
    .option('--agent <name>', 'Agent 名称', process.env.GATELANE_AGENT || 'agent')
    .option('--role <id>', 'Agent 角色 ID（默认按卡片 agent_role 或自动解析）')
    .option('--tokens <n>', '本次新增 token 用量（累加到 runtime 并校验角色 token 额度）')
    .option('--model <name>', '覆盖角色配置的大模型名称')
    .action(async (options, cmd) => {
      if (!isValidAgentState(options.state)) {
        throw new GatelaneError('USAGE', `非法 state：${options.state}`, `可选：${AGENT_STATES.join(' / ')}`);
      }
      const res = await svcReportAgent(process.cwd(), {
        cardId: String(options.card),
        state: options.state,
        step: options.step !== undefined ? String(options.step) : undefined,
        note: options.note !== undefined ? String(options.note) : undefined,
        agent: String(options.agent),
        roleId: options.role !== undefined ? String(options.role) : undefined,
        model: options.model !== undefined ? String(options.model) : undefined,
        tokensDelta: options.tokens !== undefined ? Number(options.tokens) : undefined,
      });
      const quota = res.role?.tokenQuota ?? 0;
      emit(cmd, 'agent report', {
        ok: true,
        data: { ...res.file, role_source: res.roleSource, tokens_delta: res.tokensDelta },
        human: `${paint.green('✓')} ${res.file.card} → ${res.file.state}${res.file.step ? ` · ${res.file.step}` : ''}${res.role ? ` · 角色 ${res.role.name}（${res.role.id}）` : ''}${res.file.model ? ` · 模型 ${res.file.model}` : ''}${res.tokensDelta > 0 ? ` · +${res.tokensDelta} tokens（累计 ${res.tokensUsed}${quota > 0 ? `/${quota}` : ''}）` : ''}`,
      });
    });

  agent
    .command('list')
    .description('列出当前 Agent 与槽位（slots: used / total）')
    .action(async (_options, cmd) => {
      const { root, config } = await loadProject();
      const files = await loadAgentFiles(root);
      const summary = summarizeAgents(files, config, new Date());
      const lines: string[] = [];
      lines.push(`Agent 槽位 ${summary.slots.used}/${summary.slots.total}（工作中 ${summary.slots.working} · 待确认 ${summary.slots.waitingApproval} · 阻塞 ${summary.slots.blocked} · 失联 ${summary.slots.stale} · 已退出 ${summary.slots.exited}）`);
      for (const a of summary.agents) {
        const roleTxt = a.role_id ? ` ${a.role_id}` : '';
        const modelTxt = a.model ? ` ${a.model}` : '';
        const tokTxt = a.tokens_used !== undefined ? ` ${a.tokens_used} tokens` : '';
        lines.push(`  ${a.card.padEnd(8)} ${a.agent.padEnd(10)} ${a.state.padEnd(16)} ${(a.step ?? '').padEnd(28)} 心跳 ${Math.round(a.heartbeatAgeMs / 1000)}s 前  ${a.category}${roleTxt}${modelTxt}${tokTxt}`);
      }
      if (summary.warnings.length) lines.push(...summary.warnings.map((w) => `  ⚠ ${w}`));
      emit(cmd, 'agent list', {
        ok: true,
        data: {
          slots: summary.slots,
          agents: summary.agents.map((a) => ({
            card: a.card,
            agent: a.agent,
            state: a.state,
            step: a.step ?? null,
            heartbeatAgeMs: a.heartbeatAgeMs,
            alive: a.alive,
            stale: a.stale,
            category: a.category,
            roleId: a.role_id ?? null,
            model: a.model ?? null,
            tokensUsed: a.tokens_used ?? 0,
          })),
        },
        human: lines.join('\n'),
      });
    });

  agent
    .command('watch <id> [command...]')
    .description('包装命令：记录 claimed → 周期心跳 → exited + exit_code，并原样返回子进程退出码')
    .option('--agent <name>', 'Agent 名称', process.env.GATELANE_AGENT || 'agent')
    .option('--role <id>', 'Agent 角色 ID（默认按卡片 agent_role 或自动解析）')
    .action(async (id: string, command: string[] | undefined, options, cmd) => {
      const args = Array.isArray(command) ? command : [];
      if (!args.length) {
        throw new GatelaneError('USAGE', 'agent watch 需要子命令', '用法：gatelane agent watch T2 --agent claude -- <command...>');
      }
      const { root, paths, config } = await loadProject();
      const entries = await loadCardEntries(root);
      const card = requireCardEntry(entries, id).card;
      const file = path.join(paths.runtimeAgents, `${card.id}.json`);
      const claimed = await svcReportAgent(root, {
        cardId: card.id,
        state: 'claimed',
        step: '启动子进程',
        agent: String(options.agent),
        roleId: options.role !== undefined ? String(options.role) : undefined,
      });
      let current = claimed.file;

      const intervalMs = Math.max(1000, config.agents.heartbeat_interval_seconds * 1000);
      const timer = setInterval(() => {
        current = { ...current, heartbeat_at: isoNow(new Date()) };
        writeJsonAtomic(file, current).catch(() => {});
      }, intervalMs);
      timer.unref?.();

      const child = execa(args[0], args.slice(1), { cwd: process.cwd(), stdio: 'inherit', reject: false });
      const res = await child;
      clearInterval(timer);
      const exitCode = typeof res.exitCode === 'number' ? res.exitCode : 1;
      current = { ...current, state: 'exited', exit_code: exitCode, heartbeat_at: isoNow(new Date()) };
      await writeJsonAtomic(file, current);
      await appendProjectEvent(root, 'agent_activity', { agent: current.agent, state: 'exited', exit_code: exitCode }, card.id);
      process.exitCode = exitCode;
    });
}
