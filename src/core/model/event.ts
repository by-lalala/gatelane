export interface GatelaneEvent {
  ts: string;
  event: string;
  card: string | null;
  data: Record<string, any>;
}

export const EVENT_NAMES = [
  'spec_approved',
  'spec_revised',
  'card_imported',
  'card_status',
  'plan_approved',
  'dispatched',
  'verified',
  'gate_run',
  'review_recorded',
  'archived',
  'retro_created',
  'agent_activity',
  'dag_edited',
  'flow_step',
  'ac_confirmed',
  'card_human_verified',
  'card_role_set',
  'card_edited',
  'requirement_created',
  'requirement_ai_done',
  'requirement_ai_failed',
  'requirement_confirmed',
  'requirement_split',
  'requirement_cards_imported',
  'requirement_started',
  'requirement_completed',
  'bug_created',
  'bug_updated',
  'bug_confirmed',
  'bug_rejected',
  'bug_duplicated',
  'bug_wontfix',
  'bug_analysis_started',
  'bug_cards_created',
  'bug_fix_started',
  'bug_verify_submitted',
  'bug_verification_failed',
  'bug_branch_merged',
  'bug_closed',
  'bug_reopened',
  'bug_ddl_set',
] as const;

export type EventName = (typeof EVENT_NAMES)[number];
