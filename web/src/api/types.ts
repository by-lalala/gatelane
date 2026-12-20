export interface FlowBadge {
  id: string;
  step: string;
  attempt: number;
  max: number;
  status: string;
}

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
  agentRole?: string | null;
  flow?: FlowBadge;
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

export interface BoardIssue {
  rule: string;
  level: string;
  message: string;
  target?: string;
  hint?: string;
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
    issues: BoardIssue[];
  };
  events: { ts: string; event: string; card: string | null; data: Record<string, unknown> }[];
  warnings?: string[];
}

export interface ValidationResult {
  ok: boolean;
  waves: { level: number; cards: string[] }[];
  levels?: Record<string, number>;
  criticalPath: string[];
  conflicts: unknown[];
  issues: BoardIssue[];
  added: [string, string][];
  removed: [string, string][];
}

export const CARD_FLOW_STATUSES = ['backlog', 'ready', 'planned', 'in_progress', 'verified', 'reviewed', 'merged', 'done'];

export const CARD_STATUS_LABELS: Record<string, string> = {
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

export interface HumanVerificationInfo {
  verified_by: string;
  verified_at: string;
  note?: string;
}

export interface CardTransitionOption {
  target: string;
  label: string;
  allowed: boolean;
  missing: string[];
}

export interface CardTransitionsView {
  current: string;
  currentLabel: string;
  humanVerified: boolean;
  humanVerification: HumanVerificationInfo | null;
  options: CardTransitionOption[];
}

export interface AgentRoleUsage {
  usedTokens: number;
  activeAgents: number;
  assignedCards: number;
  manualCards: number;
}

export interface AgentRole {
  id: string;
  name: string;
  kind: string;
  kindLabel?: string;
  description: string;
  skills: string[];
  model: string;
  /** 0 = 不限额 */
  tokenQuota: number;
  enabled: boolean;
  usage?: AgentRoleUsage;
}

export interface AgentRolesResponse {
  ok?: boolean;
  roles: AgentRole[];
  defaults: AgentRole[];
  isDefault: boolean;
  filePath: string;
}

export interface AgentRoleAssignment {
  id: string;
  title: string;
  type: string;
  size: string;
  requirement: string | null;
  agentRoleRaw: string | null;
  manualRoleId: string | null;
  resolvedRoleId: string | null;
  resolvedRoleName: string | null;
  resolvedKind: string | null;
  resolvedKindLabel: string | null;
  model: string | null;
  skills: string[];
  tokenQuota: number | null;
  source: 'manual' | 'auto' | 'none';
}

export interface AgentAssignmentsResponse {
  ok?: boolean;
  projectId: string;
  projectName: string;
  projectFolder: string;
  roles: AgentRole[];
  cards: AgentRoleAssignment[];
}

export interface CardAgentRoleInfo {
  assignedRoleId: string | null;
  manualRoleId: string | null;
  roleId: string | null;
  roleName: string | null;
  kind: string | null;
  kindLabel: string | null;
  model: string | null;
  skills: string[];
  tokenQuota: number | null;
  source: 'manual' | 'auto' | 'none';
}

export interface CardDetail {
  id: string;
  title: string;
  type: string;
  status: string;
  risk: string;
  size: string;
  bug?: string | null;
  dependsOn: string[];
  writeScope: string[];
  readOnly: string[];
  acceptance: { id: string; text: string; verify: string }[];
  verifyCommands: string[];
  outOfScope: string[];
  body: string;
  /** Raw card markdown file (frontmatter + body) for editing/downloading. */
  raw: string;
  /** Card file basename, e.g. R1-theme-toggle-and-css-variables.md */
  fileName: string;
  /** Resolved agent role for this card (manual frontmatter or auto rule). */
  agentRole?: CardAgentRoleInfo | null;
  checkIssues: BoardIssue[];
  evidence: {
    verify: { passed: boolean; head_sha: string; finished_at: string } | null;
    manual: { ac: string; confirmed_by: string; confirmed_at: string; note?: string }[];
    humanVerification?: HumanVerificationInfo | null;
  };
  transitions?: CardTransitionsView | null;
  latestGate: {
    passed: boolean;
    head: string;
    generatedAt: string;
    violations: { rule: string; level: string; message: string; waived: boolean }[];
  } | null;
}

export interface BoardLayout {
  version: number;
  viewport: { x: number; y: number; zoom: number };
  positions: Record<string, { x: number; y: number }>;
}

// ---------------------------------------------------------------------------
// named DAG entities (per project)
// ---------------------------------------------------------------------------

export interface DagCardOption {
  id: string;
  title: string;
  type: string;
  status: string;
  risk: string;
  size: string;
  requirement: string | null;
  dependsOn: string[];
}

export interface DagSummary {
  id: string;
  name: string;
  description: string;
  cards: string[];
  cardsCount: number;
  depsCount: number;
  waves: { level: number; cards: string[] }[];
  waveCount: number;
  errors: number;
  warnings: number;
  issues: BoardIssue[];
  valid: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DagListView {
  ok?: boolean;
  projectId: string;
  projectName: string;
  projectFolder: string;
  total: number;
  cardsTotal: number;
  cards: DagCardOption[];
  dags: DagSummary[];
  invalidFiles: { file: string; error: string }[];
}

export interface DagEntity {
  version: number;
  id: string;
  name: string;
  description: string;
  cards: string[];
  deps: Record<string, string[]>;
  createdAt: string;
  updatedAt: string;
}

export interface DagValidationView {
  ok: boolean;
  waves: { level: number; cards: string[] }[];
  levels?: Record<string, number>;
  criticalPath: string[];
  conflicts: unknown[];
  issues: BoardIssue[];
}

export interface DagDetail {
  projectId: string;
  projectFolder: string;
  dag: DagEntity;
  summary: DagSummary;
  cards: DagCardOption[];
  validation: DagValidationView;
}

// ---------------------------------------------------------------------------
// requirement-scoped DAG (start/end nodes, drag cards, edge failure policies)
// ---------------------------------------------------------------------------

export type EdgeFailurePolicy = 'stop' | 'retry' | 'continue';

export interface ReqDagCardOption {
  id: string;
  title: string;
  type: string;
  status: string;
  risk: string;
  size: string;
  dependsOn: string[];
  onCanvas: boolean;
}

export interface ReqDagEdge {
  id: string;
  from: string;
  to: string;
  onFailure: EdgeFailurePolicy;
}

export interface RequirementDagValidation {
  ok: boolean;
  issues: BoardIssue[];
  waves: { level: number; cards: string[] }[];
  levels: Record<string, number>;
  criticalPath: string[];
}

export interface RequirementDagScheduleState {
  requirementId: string;
  anchorAt: string;
  nextRunAt: string | null;
  lastRunAt?: string | null;
  lastStatus?: 'started' | 'failed' | 'skipped' | null;
  lastError?: string | null;
  updatedAt: string;
}

export interface RequirementDagTokenUsage {
  used: number;
  quota: number;
  remaining: number | null;
}

export type DagStartMode = 'manual' | 'scheduled';

export interface RequirementDagDetail {
  requirementId: string;
  requirementTitle: string;
  project: string;
  projectFolder: string;
  dag: {
    version: number;
    requirement: string;
    project: string;
    cards: string[];
    edges: ReqDagEdge[];
    startMode: DagStartMode;
    schedule: string;
    tokenQuota: number;
    createdAt: string;
    updatedAt: string;
  };
  cards: ReqDagCardOption[];
  validation: RequirementDagValidation;
  initialized: boolean;
  dagPath: string;
  startId: string;
  endId: string;
  scheduleState: RequirementDagScheduleState | null;
  tokenUsage: RequirementDagTokenUsage;
}

// ---------------------------------------------------------------------------
// workspace / projects overview (tab 1)
// ---------------------------------------------------------------------------

export interface ProjectSummary {
  id: string;
  name: string;
  folder: string;
  cardsFolder: string;
  cardsTotal: number;
  byStatus: Record<string, number>;
  finished: number;
  inProgress: number;
  todo: number;
  blocked: number;
  percent: number;
  agents: {
    working: number;
    stale: number;
    blocked: number;
    waitingApproval: number;
    exited: number;
    slotsUsed: number;
    slotsTotal: number;
  };
  activeAgents: { card: string; agent: string; state: string; step?: string; category: string; heartbeatAgeMs: number }[];
  wip: { inProgress: number; inReview: number; limitInProgress: number; limitInReview: number };
  dagErrors: number;
  requirementsTotal: number;
  requirementsActive: number;
  bugsTotal?: number;
  bugsOpen?: number;
  lastEventAt: string | null;
}

export interface WorkspaceOverview {
  name: string;
  rootFolder: string;
  generatedAt: string;
  ai: { configured: boolean; label: string };
  totals: {
    projects: number;
    cards: number;
    finished: number;
    inProgress: number;
    todo: number;
    blocked: number;
    workingAgents: number;
    slotsUsed: number;
    slotsTotal: number;
    requirements: number;
    requirementsActive: number;
    bugs?: number;
    bugsOpen?: number;
  };
  requirementsByStatus: Record<string, number>;
  bugsByStatus?: Record<string, number>;
  projects: ProjectSummary[];
  issues: BoardIssue[];
}

// ---------------------------------------------------------------------------
// bug-fix workflow (workspace-level .gatelane/bugs)
// ---------------------------------------------------------------------------

export type BugStatus = 'new' | 'confirmed' | 'analyzing' | 'fixing' | 'verifying' | 'closed' | 'rejected' | 'duplicate' | 'wontfix';

export const BUG_STATUS_ORDER: BugStatus[] = ['new', 'confirmed', 'analyzing', 'fixing', 'verifying', 'closed', 'rejected', 'duplicate', 'wontfix'];

export const BUG_STATUS_LABELS: Record<BugStatus, string> = {
  new: '待分诊',
  confirmed: '已确认',
  analyzing: '复现定位',
  fixing: '修复中',
  verifying: '待验证',
  closed: '已关闭',
  rejected: '已拒绝',
  duplicate: '重复',
  wontfix: '暂不修复',
};

export type BugSeverity = 'S1' | 'S2' | 'S3' | 'S4';
export const BUG_SEVERITY_ORDER: BugSeverity[] = ['S1', 'S2', 'S3', 'S4'];
export const BUG_SEVERITY_LABELS: Record<BugSeverity, string> = { S1: 'S1 阻塞', S2: 'S2 严重', S3: 'S3 一般', S4: 'S4 轻微' };

export type BugFixMode = 'standard' | 'hotfix';
export const BUG_FIX_MODE_LABELS: Record<string, string> = { standard: '标准修复', hotfix: '紧急修复' };

export type BugRootCauseCategory = 'code' | 'boundary' | 'concurrency' | 'data' | 'config' | 'dependency' | 'regression' | 'other';
export const BUG_ROOT_CAUSE_ORDER: BugRootCauseCategory[] = ['code', 'boundary', 'concurrency', 'data', 'config', 'dependency', 'regression', 'other'];
export const BUG_ROOT_CAUSE_LABELS: Record<string, string> = {
  code: '代码逻辑',
  boundary: '边界条件',
  concurrency: '并发竞争',
  data: '数据问题',
  config: '配置问题',
  dependency: '依赖问题',
  regression: '回归引入',
  other: '其他',
};

export interface BugProgress {
  total: number;
  done: number;
  verified: number;
  percent: number;
}

export interface BugSummary {
  id: string;
  title: string;
  project: string;
  projectName: string;
  projectFolder: string;
  status: BugStatus;
  statusLabel: string;
  severity: BugSeverity;
  severityLabel: string;
  fixMode: BugFixMode;
  fixModeLabel: string;
  owner: string;
  reporter: string;
  environment: string;
  affectedVersion: string;
  requirement: string | null;
  ddl: string | null;
  branch: string | null;
  branchMergedAt: string | null;
  mergeCommit: string | null;
  fixedVersion: string | null;
  rootCauseCategory: BugRootCauseCategory | null;
  acceptedBy: string | null;
  reopenedCount: number;
  progress: BugProgress;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  preview: string;
}

export interface BugLinkedCardInfo {
  id: string;
  title: string;
  type: string;
  status: string;
  risk: string;
  size: string;
  dependsOn: string[];
  writeScope: string[];
  readOnly: string[];
  outOfScope: string[];
  acceptance: { id: string; text: string; verify: string }[];
  estimatedFiles?: number;
  reviewer?: string | null;
  locked: boolean;
  bug: string | null;
  fileName: string;
  filePath: string;
  folderPath: string;
  raw: string;
  hash: string;
  ok: boolean;
  issues: BoardIssue[];
  humanVerified: boolean;
  humanVerification?: { verifiedBy: string; verifiedAt: string; note?: string } | null;
  verifyPassed: boolean;
  verifyAt?: string | null;
  latestGate?: { passed: boolean; generatedAt: string } | null;
}

export interface BugDetail extends BugSummary {
  folderPath: string;
  filePath: string;
  content: string;
  rootCause: string;
  reproVerified: boolean;
  reproCommand: string;
  acceptedAt: string | null;
  duplicateOf: string | null;
  closeReason: string;
  confirmedAt: string | null;
  linkedCards: BugLinkedCardInfo[];
  linkedCardIds: string[];
  sections: {
    phenomenon: string;
    reproSteps: string;
    expected: string;
    actual: string;
    environmentEvidence: string;
    rootCauseAnalysis: string;
    fixPlan: string;
  };
  blockers: BoardIssue[];
  allowed: Record<string, boolean>;
  allowedReasons: Record<string, string | undefined>;
  nextHint: string;
  events: { ts: string; event: string; card: string | null; data: Record<string, unknown> }[];
}

export interface BugListResponse {
  bugs: BugSummary[];
  counts: Record<BugStatus, number>;
  total: number;
}

export interface BugBranchItem {
  name: string;
  current: boolean;
  isBase: boolean;
  isBugBranch: boolean;
  lastCommit: { sha: string; subject: string; date: string } | null;
}

export interface BugBranchesView {
  bugId: string;
  projectId: string;
  isGitRepo: boolean;
  repoName: string | null;
  currentBranch: string | null;
  baseBranch: string;
  branches: BugBranchItem[];
  bugBranch: string | null;
  bugBranchExists: boolean;
  defaultTarget: string | null;
  ahead: number | null;
  behind: number | null;
  mergedIntoBase: boolean | null;
  worktreeDirty: boolean | null;
  mergeReady: boolean;
  mergeBlockers: string[];
  verifiedCards: number;
  totalCards: number;
  mergedAt: string | null;
  mergeCommit: string | null;
}

// ---------------------------------------------------------------------------
// requirements (tab 2)
// ---------------------------------------------------------------------------

export type RequirementStatus = 'draft' | 'ai_review' | 'confirmed' | 'splitting' | 'developing' | 'completed';

export const REQUIREMENT_STATUS_LABELS: Record<RequirementStatus, string> = {
  draft: '草稿',
  ai_review: 'AI 优化',
  confirmed: '已确认',
  splitting: '任务拆分',
  developing: '开发中',
  completed: '开发完毕',
};

export const REQUIREMENT_STATUS_ORDER: RequirementStatus[] = ['draft', 'ai_review', 'confirmed', 'splitting', 'developing', 'completed'];

export interface RequirementProgress {
  total: number;
  done: number;
  inProgress: number;
  blocked: number;
  todo: number;
  percent: number;
  allDone: boolean;
}

export interface RequirementSummary {
  id: string;
  title: string;
  project: string;
  projectName: string;
  projectFolder: string;
  status: RequirementStatus;
  statusLabel: string;
  baseStatus: RequirementStatus;
  aiState: string;
  aiStateLabel: string;
  owner: string;
  sourceName: string | null;
  branch?: string | null;
  /** Manually entered deadline (DDL): "YYYY-MM-DD" or "YYYY-MM-DD HH:mm". */
  ddl?: string | null;
  createdAt: string;
  updatedAt: string;
  progress: RequirementProgress;
  preview: string;
}

export interface RequirementBranchItem {
  name: string;
  current: boolean;
  isBase: boolean;
  isRequirementBranch: boolean;
  lastCommit: { sha: string; subject: string; date: string } | null;
}

export interface RequirementBranchesView {
  requirementId: string;
  projectId: string;
  isGitRepo: boolean;
  repoName: string | null;
  currentBranch: string | null;
  baseBranch: string;
  branches: RequirementBranchItem[];
  requirementBranch: string | null;
  requirementBranchExists: boolean;
  defaultTarget: string | null;
  ahead: number | null;
  behind: number | null;
  mergedIntoBase: boolean | null;
  worktreeDirty: boolean | null;
  mergeReady: boolean;
  mergeBlockers: string[];
  verifiedCards: number;
  totalCards: number;
}

// ---------------------------------------------------------------------------
// project basics (shown at the top of the project requirements page)
// ---------------------------------------------------------------------------

export interface ProjectInfoAgentsDoc {
  exists: boolean;
  path: string;
  updatedAt: string | null;
  size: number;
  excerpt: string;
  content: string | null;
}

export interface ProjectInfo {
  id: string;
  name: string;
  folder: string;
  language: string;
  description: string;
  descriptionSource: 'config' | 'readme' | 'none' | string;
  descriptionFrom: string | null;
  gitUrl: string;
  gitUrlSource: 'config' | 'git-remote' | 'none' | string;
  /** HTTPS auth username saved in project config. */
  gitUsername?: string;
  /** True when a password / access token is saved in workspace runtime credentials (never returned). */
  gitCredentialSet?: boolean;
  gitCredentialUpdatedAt?: string | null;
  pushAccount: string;
  pushAccountSource: 'config' | 'git-config' | 'none' | string;
  baseBranch: string;
  currentBranch: string | null;
  isGitRepo: boolean;
  agentsDoc: ProjectInfoAgentsDoc;
  stats: { requirements: number; cards: number };
}

export interface LinkedCardInfo {
  id: string;
  title: string;
  type: string;
  status: string;
  risk: string;
  size: string;
  dependsOn: string[];
  writeScope: string[];
  readOnly: string[];
  outOfScope: string[];
  acceptance: { id: string; text: string; verify: string }[];
  estimatedFiles?: number;
  reviewer?: string | null;
  locked: boolean;
  requirement: string | null;
  fileName: string;
  filePath: string;
  folderPath: string;
  raw: string;
  hash: string;
  ok: boolean;
  issues: BoardIssue[];
  humanVerified?: boolean;
  humanVerification?: { verifiedBy: string; verifiedAt: string; note?: string } | null;
}

export interface SplitCandidate {
  index: number;
  id: string;
  title: string;
  type: string;
  risk: string;
  size: string;
  dependsOn: string[];
  acceptanceCount: number;
  writeScope: string[];
  requirement: string | null;
  markdown: string;
  ok: boolean;
  isUpdate: boolean;
  issues: BoardIssue[];
}

export interface SplitResult {
  exists: boolean;
  markdown: string | null;
  candidates: SplitCandidate[];
  issues: BoardIssue[];
  errors: number;
  okCount: number;
}

export interface RequirementDetail extends RequirementSummary {
  aiOptimizer: string | null;
  aiOptimizedAt: string | null;
  aiError: string | null;
  confirmedAt: string | null;
  splitAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  content: string;
  original: string;
  folderPath: string;
  linkedCards: LinkedCardInfo[];
  splitPacket: string | null;
  splitPacketPath: string;
  splitResult: SplitResult;
  splitResultPath: string;
  completeBlockers?: string[];
  steps: { key: RequirementStatus; label: string; done: boolean; active: boolean }[];
  allowed: Record<string, boolean>;
  allowedReasons: Partial<Record<string, string>>;
  nextHint: string;
}

export interface RequirementsList {
  requirements: RequirementSummary[];
  counts: Record<string, number>;
  total: number;
}

// ---------------------------------------------------------------------------
// skills (workspace-level skill management)
// ---------------------------------------------------------------------------

export interface SkillSummary {
  id: string;
  name: string;
  description: string;
  tags: string[];
  source: 'manual' | 'ai' | 'distilled' | string;
  sources: string[];
  createdAt: string;
  updatedAt: string;
  preview: string;
  bodyLength: number;
}

export interface SkillDetail extends SkillSummary {
  body: string;
  filePath: string;
}

export interface SkillListResponse {
  ok?: boolean;
  skills: SkillSummary[];
  total: number;
}

export interface SkillDraftPayload {
  id: string;
  name: string;
  description: string;
  tags: string[];
  body: string;
}

export interface SkillAiResult {
  ok?: boolean;
  optimizer: 'builtin' | 'command' | string;
  note: string;
  draft: SkillDraftPayload;
  sources?: { kind: 'requirement' | 'card'; id: string; title: string }[];
}

export interface SkillSourceRequirement {
  id: string;
  title: string;
  status: string;
  statusLabel: string;
  updatedAt: string;
  preview: string;
  cards: { id: string; title: string; type: string; status: string }[];
}

export interface SkillSourceCard {
  id: string;
  title: string;
  type: string;
  status: string;
  risk: string;
  size: string;
  requirement: string | null;
}

export interface SkillSourcesResponse {
  ok?: boolean;
  projectId: string;
  projectName: string;
  projectFolder: string;
  requirements: SkillSourceRequirement[];
  cards: SkillSourceCard[];
}

// ---------------------------------------------------------------------------
// cockpit telemetry overview (GET /api/cockpit)
// ---------------------------------------------------------------------------

export interface CockpitProject {
  id: string;
  name: string;
  folder: string;
  cardsTotal: number;
  finished: number;
  inProgress: number;
  todo: number;
  blocked: number;
  percent: number;
  requirementsTotal: number;
  requirementsActive: number;
  agents: {
    working: number;
    stale: number;
    blocked: number;
    waitingApproval: number;
    exited: number;
    slotsUsed: number;
    slotsTotal: number;
  };
  dagErrors: number;
  tokensUsed: number;
  bugsTotal?: number;
  bugsOpen?: number;
  lastEventAt: string | null;
}

export interface CockpitBugItem {
  id: string;
  title: string;
  project: string;
  projectName: string;
  status: BugStatus;
  statusLabel: string;
  severity: string;
  fixMode: string;
  owner: string;
  percent: number;
  done: number;
  total: number;
  ddl: string | null;
  updatedAt: string;
}

export interface CockpitRequirementItem {
  id: string;
  title: string;
  project: string;
  projectName: string;
  status: RequirementStatus;
  statusLabel: string;
  percent: number;
  done: number;
  total: number;
  ddl: string | null;
  updatedAt: string;
}

export interface CockpitActiveAgent {
  card: string;
  agent: string;
  state: string;
  step?: string;
  category: string;
  heartbeatAgeMs: number;
  project: string;
  projectName: string;
}

export interface CockpitTokenRole {
  id: string;
  name: string;
  kindLabel: string;
  model: string;
  used: number;
  quota: number;
  percent: number;
  activeAgents: number;
  assignedCards: number;
  enabled: boolean;
}

export interface CockpitRequirementDagItem {
  requirementId: string;
  title: string;
  project: string;
  projectName: string;
  status: RequirementStatus;
  statusLabel: string;
  cardsTotal: number;
  cardsDone: number;
  percent: number;
  startMode: 'manual' | 'scheduled';
  schedule: string;
  tokenQuota: number;
  updatedAt: string;
}

export interface CockpitNamedDagItem {
  id: string;
  name: string;
  project: string;
  projectName: string;
  cards: number;
  cardsDone: number;
  percent: number;
  valid: boolean;
  warnings: number;
  updatedAt: string;
}

export interface CockpitDailyPoint {
  date: string;
  events: number;
  cardMoves: number;
  cardsDone: number;
  requirementsCreated: number;
  requirementsStarted: number;
  requirementsCompleted: number;
  bugsCreated: number;
  bugsVerified: number;
  bugsClosed: number;
  bugsReopened: number;
  dispatches: number;
  verifies: number;
  humanVerifications: number;
  gates: number;
  gatesPassed: number;
  agentActivities: number;
  tokens: number;
}

export interface CockpitOverview {
  name: string;
  rootFolder: string;
  generatedAt: string;
  projects: CockpitProject[];
  requirements: {
    total: number;
    active: number;
    completed: number;
    completionPercent: number;
    avgProgress: number;
    byStatus: Record<RequirementStatus, number>;
    ddlOverdue: number;
    ddlSoon: number;
    activeList: CockpitRequirementItem[];
  };
  bugs: {
    total: number;
    open: number;
    closed: number;
    bySeverity: Record<string, number>;
    byStatus: Record<string, number>;
    ddlOverdue: number;
    ddlSoon: number;
    avgFixHours: number | null;
    reopenRate: number;
    activeList: CockpitBugItem[];
  };
  cards: {
    total: number;
    done: number;
    inProgress: number;
    todo: number;
    blocked: number;
    percent: number;
    byStatus: Record<string, number>;
  };
  agents: {
    total: number;
    working: number;
    waitingApproval: number;
    blocked: number;
    stale: number;
    exited: number;
    slotsUsed: number;
    slotsTotal: number;
    active: CockpitActiveAgent[];
  };
  tokens: {
    used: number;
    quota: number;
    remaining: number | null;
    percent: number;
    byRole: CockpitTokenRole[];
  };
  dags: {
    requirement: {
      total: number;
      completed: number;
      avgPercent: number;
      cardsTotal: number;
      cardsDone: number;
      items: CockpitRequirementDagItem[];
    };
    named: {
      total: number;
      valid: number;
      invalid: number;
      cardsTotal: number;
      cardsDone: number;
      avgPercent: number;
      items: CockpitNamedDagItem[];
    };
    errors: number;
  };
  daily: {
    days: number;
    rangeStart: string;
    rangeEnd: string;
    items: CockpitDailyPoint[];
  };
}
