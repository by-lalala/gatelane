export type CardType =
  | 'contract'
  | 'feature'
  | 'bugfix'
  | 'refactor'
  | 'spike'
  | 'docs'
  | 'integration'
  | 'hotfix';

export const CARD_TYPES: CardType[] = [
  'contract',
  'feature',
  'bugfix',
  'refactor',
  'spike',
  'docs',
  'integration',
  'hotfix',
];

export type CardStatus =
  | 'backlog'
  | 'ready'
  | 'planned'
  | 'in_progress'
  | 'verified'
  | 'reviewed'
  | 'merged'
  | 'done'
  | 'blocked'
  | 'rejected';

export const CARD_STATUSES: CardStatus[] = [
  'backlog',
  'ready',
  'planned',
  'in_progress',
  'verified',
  'reviewed',
  'merged',
  'done',
  'blocked',
  'rejected',
];

/** Linear, complete card lifecycle shown in board / card drawer. */
export const CARD_FLOW_STATUSES: CardStatus[] = ['backlog', 'ready', 'planned', 'in_progress', 'verified', 'reviewed', 'merged', 'done'];

export const CARD_STATUS_LABELS: Record<CardStatus, string> = {
  backlog: '待办',
  ready: '就绪',
  planned: '已计划',
  in_progress: '进行中',
  verified: '已自检',
  reviewed: '已评审',
  merged: '已合并',
  done: '验收完毕',
  blocked: '阻塞',
  rejected: '已驳回',
};

/** Forward transitions offered by the board UI (still validated server-side / by the state machine). */
export function nextCardStatuses(status: CardStatus): CardStatus[] {
  switch (status) {
    case 'backlog':
      return ['ready'];
    case 'ready':
      return ['planned', 'in_progress'];
    case 'planned':
      return ['in_progress'];
    case 'in_progress':
      return ['verified'];
    case 'verified':
      return ['reviewed'];
    case 'reviewed':
      return ['merged'];
    case 'merged':
      return ['done'];
    case 'blocked':
    case 'rejected':
      // Recovery path: once the blocker / rejection reason is resolved the card returns to ready.
      return ['ready'];
    default:
      return [];
  }
}

export type RiskLevel = 'low' | 'medium' | 'high';
export type SizeLevel = 'S' | 'M' | 'L';

export interface Acceptance {
  id: string;
  text: string;
  /** "cmd:<index>" | "manual" */
  verify: string;
}

export interface ContractRef {
  spec: string;
  version: number;
}

export interface CardPlanState {
  required: boolean;
  approvedBy?: string | null;
  approvedAt?: string | null;
}

export interface Card {
  id: string;
  title: string;
  type: CardType;
  status: CardStatus;
  risk: RiskLevel;
  size: SizeLevel;
  dependsOn: string[];
  writeScope: string[];
  readOnly: string[];
  contractRefs: ContractRef[];
  acceptance: Acceptance[];
  verifyCommands: string[];
  outOfScope: string[];
  estimatedFiles?: number;
  reviewer?: string | null;
  /** Optional requirement id (from `requirement` frontmatter) this card was split from. */
  requirement?: string | null;
  /** Optional bug id (from `bug` frontmatter) this fix card belongs to (bugfix cards only). */
  bug?: string | null;
  /** Optional agent role id (`agent_role` frontmatter) or 'auto' / null for automatic selection. */
  agentRole?: string | null;
  plan: CardPlanState;
  body: string;
  filePath: string;
  rawData: Record<string, any>;
}

/** Statuses whose depends_on may still be edited (board editor). */
export const EDITABLE_DEP_STATUSES: CardStatus[] = ['backlog', 'ready', 'planned'];

/** Statuses considered finished for dependency satisfaction. */
export const FINISHED_STATUSES: CardStatus[] = ['merged', 'done'];
