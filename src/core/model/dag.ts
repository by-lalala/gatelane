import type { RuleFinding } from '../rules/registry';

export interface DagWave {
  level: number;
  cards: string[];
}

export interface DagConflict {
  a: string;
  b: string;
  reason: string;
  entries: [string, string];
}

export interface DagModel {
  waves: DagWave[];
  levels: Record<string, number>;
  criticalPath: string[];
  criticalWeight: number;
  parallelGroups: string[][];
  conflicts: DagConflict[];
  issues: RuleFinding[];
  /** cardId -> shared file patterns its write_scope hits */
  sharedHits: Record<string, string[]>;
}

export interface DagInputCard {
  id: string;
  title?: string;
  type?: string;
  dependsOn: string[];
  writeScope: string[];
  size: 'S' | 'M' | 'L';
  status: string;
  estimatedFiles?: number;
}
