import type { AgentRuntime, AgentRuntimeFile, SlotSummary } from '../model/agent';
import type { Config } from '../config/schema';
import { evaluateAgent } from './heartbeat';

export interface AgentSummary {
  agents: AgentRuntime[];
  slots: SlotSummary;
  warnings: string[];
}

export function summarizeAgents(
  files: AgentRuntimeFile[],
  config: Config,
  now: Date = new Date(),
  extraTotal = 0,
): AgentSummary {
  const ttl = config.board.heartbeat_ttl_seconds;
  const evaluated = files.map((f) => evaluateAgent(f, now, ttl));
  const warnings: string[] = [];
  // Multiple runtime files for the same card: keep the freshest & warn.
  const byCard = new Map<string, AgentRuntime>();
  for (const a of evaluated) {
    const prev = byCard.get(a.card);
    if (!prev) {
      byCard.set(a.card, a);
    } else {
      warnings.push(`卡片 ${a.card} 存在多个 runtime 文件，已取心跳最新的一条`);
      if (Date.parse(a.heartbeat_at) > Date.parse(prev.heartbeat_at)) byCard.set(a.card, a);
    }
  }
  const agents = [...byCard.values()].sort((x, y) => x.card.localeCompare(y.card));
  const slots: SlotSummary = {
    used: agents.filter((a) => a.occupied).length + extraTotal,
    total: config.agents.max_total,
    working: agents.filter((a) => a.alive).length,
    stale: agents.filter((a) => a.stale).length,
    waitingApproval: agents.filter((a) => a.state === 'waiting_approval' && a.category === 'waiting_approval' && a.heartbeatAgeMs <= ttl * 1000).length,
    blocked: agents.filter((a) => a.state === 'blocked').length,
    exited: agents.filter((a) => a.state === 'exited').length,
  };
  return { agents, slots, warnings };
}

/** Occupied slot count used by dispatch (occupied = file exists, state != exited, heartbeat fresh). */
export function occupiedSlots(files: AgentRuntimeFile[], config: Config, now: Date = new Date()): number {
  const ttl = config.board.heartbeat_ttl_seconds;
  const seen = new Set<string>();
  let used = 0;
  for (const f of files) {
    if (seen.has(f.card)) continue;
    const ev = evaluateAgent(f, now, ttl);
    if (ev.occupied) {
      used++;
      seen.add(f.card);
    }
  }
  return used;
}
