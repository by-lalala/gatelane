import { ACTIVE_AGENT_STATES, type AgentCategory, type AgentRuntime, type AgentRuntimeFile, type AgentState } from '../model/agent';

export function isActiveState(state: AgentState | string): boolean {
  return (ACTIVE_AGENT_STATES as string[]).includes(state);
}

export function evaluateAgent(file: AgentRuntimeFile, now: Date, ttlSeconds: number): AgentRuntime {
  const hb = Date.parse(file.heartbeat_at);
  const age = Number.isNaN(hb) ? Number.POSITIVE_INFINITY : Math.max(0, now.getTime() - hb);
  const fresh = age <= ttlSeconds * 1000;
  const active = isActiveState(file.state);
  const alive = active && fresh;
  const stale = active && !fresh;
  const occupied = file.state !== 'exited' && fresh;
  let category: AgentCategory;
  if (file.state === 'exited') category = 'exited';
  else if (file.state === 'blocked') category = 'blocked';
  else if (file.state === 'waiting_approval') category = 'waiting_approval';
  else if (stale) category = 'stale';
  else category = 'working';
  return { ...file, alive, stale, occupied, category, heartbeatAgeMs: age };
}
