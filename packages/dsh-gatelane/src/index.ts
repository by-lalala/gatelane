import {
  DSH_TOOL_COMMANDS,
  buildToolCommand,
  canStartAgent,
  mapHostEventToReport,
  parseEnvelope,
  resolveBoardUrl,
  type AgentReportArgs,
  type BoardLockInfo,
  type HostAgentEvent,
  type SlotState,
} from './mapping';

export {
  DSH_TOOL_COMMANDS,
  buildToolCommand,
  canStartAgent,
  mapHostEventToReport,
  parseEnvelope,
  resolveBoardUrl,
};
export type { AgentReportArgs, BoardLockInfo, HostAgentEvent, SlotState };

export interface CliRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CliRunner = (args: string[]) => Promise<CliRunResult>;

/**
 * Execute a gatelane tool through an injected CLI runner and unwrap the `--json` envelope.
 * The adapter never re-implements rules: all facts come from `gatelane ... --json`.
 */
export async function invokeTool(run: CliRunner, tool: string, params: { card?: string; args?: string[] } = {}) {
  const args = buildToolCommand(tool, params);
  if (!args) return { ok: false as const, error: `未知工具：${tool}` };
  try {
    const res = await run(args);
    const env = parseEnvelope(res.stdout);
    if (!env) {
      return { ok: false as const, error: `gatelane 输出不是合法 JSON（exit ${res.exitCode}）：${(res.stderr || res.stdout).slice(0, 200)}` };
    }
    return { ok: env.ok, command: env.command, data: env.data, issues: env.issues ?? [] };
  } catch (e: any) {
    return { ok: false as const, error: `无法执行 gatelane：${e?.message ?? String(e)}（请确认已安装并在 PATH 中）` };
  }
}

/** Descriptor consumed by the dsh plugin loader (thin adapter; no Cordis dependency here). */
export const dshGatelanePlugin = {
  name: 'dsh-gatelane',
  version: '0.1.0',
  /** Tool plugin: wraps CLI commands as host tools with a unified `--json` envelope. */
  tools: Object.keys(DSH_TOOL_COMMANDS),
  /** Lifecycle hook: map host agent events to `gatelane agent report` arguments. */
  mapHostEventToReport,
  /** Scheduler guard: enforce `agents.max_total` before launching an agent. */
  canStartAgent,
  /** UI plugin: embed this URL (or load dist/board-web) inside the host panel. */
  resolveBoardUrl,
  invokeTool,
};
