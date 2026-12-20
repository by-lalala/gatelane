export type FlowActor = 'worker' | 'reviewer' | 'tester' | 'ci' | 'tool' | 'human';
export type FlowAction = 'run_agent' | 'run_command' | 'wait_for';
export type FlowTrigger = 'on_dispatch' | 'manual';
export type FlowRunStatus =
  | 'running'
  | 'waiting_agent'
  | 'waiting_human'
  | 'escalated'
  | 'completed'
  | 'aborted';

export const ACTIVE_FLOW_STATUSES: FlowRunStatus[] = ['running', 'waiting_agent', 'waiting_human', 'escalated'];
export const FLOW_OUTPUT_VALUES = ['plan', 'code', 'tests', 'evidence', 'review_notes', 'gate_report', 'docs'];
export const WAIT_FOR_EVENTS = ['plan_approved', 'review_recorded', 'card_status', 'ac_confirmed'];

export interface FlowStepOnFail {
  goto: string;
  max_attempts: number;
  else: 'escalate_human' | 'abort';
}

export interface FlowStep {
  id: string;
  title?: string;
  actor: FlowActor;
  action: FlowAction;
  prompt?: string;
  command?: string;
  event?: string;
  expect?: { verdict?: string; to?: string; ac?: string };
  require_approval?: boolean;
  outputs?: string[];
  next?: string;
  on_pass?: string;
  on_fail?: FlowStepOnFail;
  terminal?: boolean;
  timeout_minutes?: number;
}

export interface FlowWhen {
  cardType?: string[];
  risk?: string[];
}

export interface FlowTemplate {
  version: number;
  id: string;
  name?: string;
  description?: string;
  when?: FlowWhen;
  trigger: FlowTrigger;
  entry: string;
  defaults?: { max_attempts?: number; timeout_minutes?: number };
  steps: FlowStep[];
}

export interface FlowHistoryEntry {
  step: string;
  status: 'passed' | 'failed' | 'aborted' | 'escalated';
  attempt: number;
  endedAt: string;
  by?: string;
  note?: string;
}

export interface FlowRuntime {
  card: string;
  flowId: string;
  flowHash: string;
  status: FlowRunStatus;
  step: string;
  attempt: number;
  maxAttempts: number;
  startedAt: string;
  updatedAt: string;
  stepStartedAt?: string;
  /** True while inside an on_fail retry cycle (attempt is carried forward to the goto loop). */
  cycle?: boolean;
  history: FlowHistoryEntry[];
}
