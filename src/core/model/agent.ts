export type AgentState =
  | 'claimed'
  | 'planning'
  | 'waiting_approval'
  | 'working'
  | 'testing'
  | 'verifying'
  | 'blocked'
  | 'exited';

export const AGENT_STATES: AgentState[] = [
  'claimed',
  'planning',
  'waiting_approval',
  'working',
  'testing',
  'verifying',
  'blocked',
  'exited',
];

export const ACTIVE_AGENT_STATES: AgentState[] = ['claimed', 'planning', 'working', 'testing', 'verifying'];
export const NON_WORKING_AGENT_STATES: AgentState[] = ['waiting_approval', 'blocked', 'exited'];

/** On-disk runtime/agents/<card>.json shape (snake_case per baseline 4.8). */
export interface AgentRuntimeFile {
  card: string;
  agent: string;
  state: AgentState;
  step?: string;
  note?: string;
  branch?: string;
  worktree?: string;
  pid?: number;
  /** Agent role assigned/resolved for this run. */
  role_id?: string;
  /** Model configured on the role (or override) at report time. */
  model?: string;
  /** Accumulated token usage reported for this card run (enforced against role.tokenQuota). */
  tokens_used?: number;
  started_at: string;
  heartbeat_at: string;
  exit_code?: number;
}

export type AgentCategory = 'working' | 'stale' | 'waiting_approval' | 'blocked' | 'exited';

export interface AgentRuntime extends AgentRuntimeFile {
  /** Derived: active state and heartbeat within TTL. */
  alive: boolean;
  stale: boolean;
  /** Occupies an agent slot (not exited and heartbeat fresh). */
  occupied: boolean;
  category: AgentCategory;
  heartbeatAgeMs: number;
}

export interface SlotSummary {
  used: number;
  total: number;
  working: number;
  stale: number;
  waitingApproval: number;
  blocked: number;
  exited: number;
}
