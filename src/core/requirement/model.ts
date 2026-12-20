import { normalizeDeadline } from '../shared/deadline';

export { normalizeDeadline as normalizeRequirementDdl } from '../shared/deadline';

export type RequirementStatus = 'draft' | 'ai_review' | 'confirmed' | 'splitting' | 'developing' | 'completed';

export const REQUIREMENT_STATUSES: RequirementStatus[] = [
  'draft',
  'ai_review',
  'confirmed',
  'splitting',
  'developing',
  'completed',
];

export const REQUIREMENT_STATUS_LABELS: Record<RequirementStatus, string> = {
  draft: '草稿',
  ai_review: 'AI 优化',
  confirmed: '已确认',
  splitting: '任务拆分',
  developing: '开发中',
  completed: '开发完毕',
};

export const REQUIREMENT_STEPS: { key: RequirementStatus; label: string }[] = [
  { key: 'draft', label: '草稿' },
  { key: 'ai_review', label: 'AI 优化' },
  { key: 'confirmed', label: '已确认' },
  { key: 'splitting', label: '任务拆分' },
  { key: 'developing', label: '开发中' },
  { key: 'completed', label: '开发完毕' },
];

export type RequirementAiState = 'none' | 'running' | 'done' | 'failed';

export const AI_STATE_LABELS: Record<RequirementAiState, string> = {
  none: '未优化',
  running: 'AI 优化中…',
  done: '待人工审阅',
  failed: '优化失败',
};

export interface RequirementMeta {
  id: string;
  title: string;
  /** Target project id (folder-based project identifier). */
  project: string;
  status: RequirementStatus;
  owner: string;
  sourceName?: string | null;
  /** Git branch associated with this requirement (optional, managed from the requirement page). */
  branch?: string | null;
  /** Manually entered deadline (DDL): "YYYY-MM-DD" or "YYYY-MM-DD HH:mm". */
  ddl?: string | null;
  createdAt: string;
  updatedAt: string;
  aiState: RequirementAiState;
  aiOptimizer?: string | null;
  aiOptimizedAt?: string | null;
  aiError?: string | null;
  confirmedAt?: string | null;
  splitAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface Requirement extends RequirementMeta {
  /** Current markdown body (frontmatter excluded). */
  content: string;
  raw: string;
  filePath: string;
  data: Record<string, any>;
}

export const REQUIREMENT_ID_RE = /^req-\d{4,}$/;

export { normalizeDeadline };

export const REQUIREMENT_FILES = {
  requirement: 'requirement.md',
  original: 'original.md',
  splitPacket: 'split-packet.md',
  /** Multi-card markdown returned by the agent after "提交 Agent 拆卡"; the board lists its cards for selection. */
  splitResult: 'split-result.md',
  /** Requirement-scoped DAG (canvas cards, edges, failure policies, start/end nodes). */
  dag: 'dag.yaml',
} as const;
