import type { RuleFinding } from '../rules/registry';

export interface BoardCard {
  id: string;
  title: string;
  type: string;
  status: string;
  risk: string;
  size: string;
  wave: number | null;
  critical: boolean;
  dependsOn: string[];
  writeScope: string[];
  locked: boolean;
  cardHash: string;
  requirement?: string | null;
  bug?: string | null;
  flow?: {
    id: string;
    step: string;
    attempt: number;
    max: number;
    status: string;
  };
}

export interface BoardAgent {
  card: string;
  agent: string;
  state: string;
  step?: string;
  branch?: string;
  worktree?: string;
  roleId?: string;
  model?: string;
  tokensUsed?: number;
  alive: boolean;
  stale: boolean;
  category: string;
  heartbeatAgeMs: number;
}

export interface BoardSnapshot {
  seq: number;
  generatedAt: string;
  project: string;
  counts: {
    workingAgents: number;
    slots: { used: number; total: number };
    wip: { inProgress: number; inReview: number; limitInProgress: number; limitInReview: number };
    blocked: number;
    byStatus: Record<string, number>;
  };
  cards: BoardCard[];
  agents: BoardAgent[];
  dag: {
    waves: { level: number; cards: string[] }[];
    criticalPath: string[];
    conflicts: unknown[];
    issues: RuleFinding[];
  };
  events: { ts: string; event: string; card: string | null; data: Record<string, any> }[];
  warnings?: string[];
}

export interface DagEditRequest {
  baseHashes: Record<string, string>;
  deps: Record<string, string[]>;
}

export interface DagEditResult {
  ok: boolean;
  added: [string, string][];
  removed: [string, string][];
  issues: RuleFinding[];
}

export interface BoardLayout {
  version: number;
  viewport: { x: number; y: number; zoom: number };
  positions: Record<string, { x: number; y: number }>;
}
