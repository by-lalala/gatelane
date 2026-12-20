import type { AgentState } from '../../../src/core/model/agent';

/** Host (dsh) agent lifecycle events that map onto gatelane agent states. */
export type HostAgentEventType = 'agent_start' | 'tool_call' | 'agent_end' | 'error';

export interface HostAgentEvent {
  type: HostAgentEventType;
  card: string;
  agent?: string;
  tool?: string;
  detail?: string;
}

export interface AgentReportArgs {
  card: string;
  state: AgentState;
  step?: string;
  note?: string;
  agent?: string;
}

/**
 * Map a host lifecycle event to `gatelane agent report` arguments.
 * Returns null when the event carries no card (cannot attribute to a task card).
 */
export function mapHostEventToReport(evt: HostAgentEvent): AgentReportArgs | null {
  if (!evt || !evt.card) return null;
  const base = { card: evt.card, ...(evt.agent ? { agent: evt.agent } : {}) };
  switch (evt.type) {
    case 'agent_start':
      return { ...base, state: 'claimed', step: '接收任务' };
    case 'tool_call': {
      const tool = (evt.tool ?? '').toLowerCase();
      if (tool.includes('verify')) return { ...base, state: 'verifying', step: `运行 ${evt.tool}` };
      if (tool.includes('test')) return { ...base, state: 'testing', step: `运行 ${evt.tool}` };
      return { ...base, state: 'working', step: evt.tool ? `调用工具 ${evt.tool}` : '执行中' };
    }
    case 'agent_end':
      return { ...base, state: 'exited' };
    case 'error':
      return { ...base, state: 'blocked', note: evt.detail ?? '宿主报告错误' };
    default:
      return null;
  }
}

/** Tool plugin surface: dsh tool name -> `gatelane` CLI arguments. */
export const DSH_TOOL_COMMANDS: Record<string, string[]> = {
  gatelane_spec_check: ['spec', 'check'],
  gatelane_card_check: ['card', 'check'],
  gatelane_card_list: ['card', 'list'],
  gatelane_dag_show: ['dag', 'show'],
  gatelane_dag_check: ['dag', 'check'],
  gatelane_dispatch: ['dispatch'],
  gatelane_verify: ['verify'],
  gatelane_gate_pr: ['gate', 'pr'],
  gatelane_status: ['status'],
  gatelane_next: ['next'],
  gatelane_agent_report: ['agent', 'report'],
};

/**
 * Build the CLI argument vector for a tool call. Positional `card` is appended where required;
 * every command is wrapped with `--json` so the envelope can be parsed uniformly.
 */
export function buildToolCommand(tool: string, params: { card?: string; args?: string[] } = {}): string[] | null {
  const base = DSH_TOOL_COMMANDS[tool];
  if (!base) return null;
  const out = [...base];
  const positional = ['dispatch', 'verify', 'agent_report'];
  if (params.card && (base[0] === 'dispatch' || base[0] === 'verify' || tool === 'gatelane_agent_report')) {
    out.push(params.card);
  } else if (params.card && tool === 'gatelane_gate_pr') {
    out.push('--card', params.card);
  } else if (params.card && tool === 'gatelane_spec_check') {
    out.push(params.card);
  }
  void positional;
  if (params.args?.length) out.push(...params.args);
  out.push('--json');
  return out;
}

export interface SlotState {
  used: number;
  total: number;
}

/** Scheduler guard: refuse to start more agents than the global slot budget (`agents.max_total`). */
export function canStartAgent(slots: SlotState, requested = 1): { ok: boolean; reason?: string } {
  if (requested < 1) return { ok: false, reason: 'requested 必须 ≥ 1' };
  if (slots.used + requested > slots.total) {
    return { ok: false, reason: `Agent 槽位已满（${slots.used}/${slots.total}），等待某个 Agent 退出或心跳过期` };
  }
  return { ok: true };
}

export function parseEnvelope(stdout: string): { ok: boolean; command?: string; data?: unknown; issues?: unknown[] } | null {
  try {
    const o = JSON.parse(stdout);
    if (!o || typeof o !== 'object' || typeof o.ok !== 'boolean') return null;
    return o;
  } catch {
    return null;
  }
}

export interface BoardLockInfo {
  pid?: number;
  port?: number;
  startedAt?: string;
}

/** Resolve the local board URL from runtime/board.lock, falling back to the configured port. */
export function resolveBoardUrl(
  lock: BoardLockInfo | null,
  configPort: number,
  isPidAlive: (pid: number) => boolean = () => true,
  host = '127.0.0.1',
): { url: string; port: number; running: boolean; source: 'lock' | 'config' } {
  if (lock && typeof lock.port === 'number') {
    const running = typeof lock.pid === 'number' ? isPidAlive(lock.pid) : true;
    return { url: `http://${host}:${lock.port}`, port: lock.port, running, source: 'lock' };
  }
  return { url: `http://${host}:${configPort}`, port: configPort, running: false, source: 'config' };
}
