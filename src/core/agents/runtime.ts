import type { AgentRuntimeFile, AgentState } from '../model/agent';
import { AGENT_STATES } from '../model/agent';
import { isoNow } from '../../shared/time';

export function parseAgentRuntime(raw: string): AgentRuntimeFile | null {
  try {
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object' || !o.card || !o.state) return null;
    return o as AgentRuntimeFile;
  } catch {
    return null;
  }
}

export function isValidAgentState(state: string): state is AgentState {
  return (AGENT_STATES as string[]).includes(state);
}

export interface UpsertAgentInput {
  existing?: AgentRuntimeFile | null;
  card: string;
  agent: string;
  state: AgentState;
  step?: string;
  note?: string;
  branch?: string;
  worktree?: string;
  pid?: number;
  roleId?: string;
  model?: string;
  tokensUsed?: number;
  exitCode?: number;
  now?: Date;
}

export function upsertAgentRuntime(input: UpsertAgentInput): { file: AgentRuntimeFile; stateChanged: boolean; firstReport: boolean } {
  const nowIso = isoNow(input.now ?? new Date());
  const existing = input.existing ?? null;
  const file: AgentRuntimeFile = {
    card: input.card,
    agent: input.agent || existing?.agent || 'agent',
    state: input.state,
    ...(input.step !== undefined ? { step: input.step } : existing?.step !== undefined ? { step: existing.step } : {}),
    ...(input.note !== undefined ? { note: input.note } : existing?.note !== undefined ? { note: existing.note } : {}),
    ...(input.branch ?? existing?.branch ? { branch: input.branch ?? existing?.branch } : {}),
    ...(input.worktree ?? existing?.worktree ? { worktree: input.worktree ?? existing?.worktree } : {}),
    ...(input.pid ?? existing?.pid ? { pid: input.pid ?? existing?.pid } : {}),
    ...(input.roleId !== undefined ? { role_id: input.roleId } : existing?.role_id ? { role_id: existing.role_id } : {}),
    ...(input.model !== undefined ? { model: input.model } : existing?.model ? { model: existing.model } : {}),
    ...(input.tokensUsed !== undefined
      ? { tokens_used: input.tokensUsed }
      : existing?.tokens_used !== undefined
        ? { tokens_used: existing.tokens_used }
        : {}),
    started_at: existing?.started_at ?? nowIso,
    heartbeat_at: nowIso,
    ...(input.exitCode !== undefined ? { exit_code: input.exitCode } : {}),
  };
  return {
    file,
    stateChanged: !existing || existing.state !== file.state,
    firstReport: !existing,
  };
}
