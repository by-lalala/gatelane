import type {
  AgentAssignmentsResponse,
  AgentRole,
  AgentRolesResponse,
  BoardLayout,
  BoardSnapshot,
  BugBranchesView,
  BugDetail,
  BugListResponse,
  CardDetail,
  CockpitOverview,
  DagDetail,
  DagListView,
  EdgeFailurePolicy,
  ProjectInfo,
  RequirementBranchesView,
  RequirementDagDetail,
  RequirementDagValidation,
  RequirementDetail,
  RequirementsList,
  SkillAiResult,
  SkillDetail,
  SkillListResponse,
  SkillSourcesResponse,
  ValidationResult,
  WorkspaceOverview,
} from './types';

const BOARD_HEADERS = {
  'Content-Type': 'application/json',
  'X-Gatelane-Board': '1',
};

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error;
    } catch {
      // keep generic message
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export interface ApiResult {
  status: number;
  body: any;
}

async function sendJson(method: string, url: string, body?: unknown): Promise<ApiResult> {
  const res = await fetch(url, {
    method,
    headers: BOARD_HEADERS,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  let parsed: any = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed };
}

// ---------------------------------------------------------------------------
// read-through caches: detail views paint instantly from the last response and
// revalidate in the background, so opening a project / requirement never flashes
// ---------------------------------------------------------------------------

const projectInfoCache = new Map<string, ProjectInfo>();
const projectInfoInflight = new Map<string, Promise<ProjectInfo>>();
const requirementCache = new Map<string, RequirementDetail>();
const requirementInflight = new Map<string, Promise<RequirementDetail>>();
const branchesCache = new Map<string, RequirementBranchesView>();
const branchesInflight = new Map<string, Promise<RequirementBranchesView>>();

export function getCachedProjectInfo(projectId: string): ProjectInfo | null {
  return projectInfoCache.get(projectId) ?? null;
}

/** Warm the project basics cache before the user opens the project page. */
export function prefetchProjectInfo(projectId: string): void {
  if (!projectId || projectInfoCache.has(projectId) || projectInfoInflight.has(projectId)) return;
  void fetchProjectInfo(projectId).catch(() => {});
}

export function getCachedRequirement(id: string): RequirementDetail | null {
  return requirementCache.get(id) ?? null;
}

/** Keep the cache in sync with detail payloads returned by mutations / polling. */
export function rememberRequirement(detail: RequirementDetail): void {
  if (detail?.id) requirementCache.set(detail.id, detail);
}

export function getCachedRequirementBranches(id: string): RequirementBranchesView | null {
  return branchesCache.get(id) ?? null;
}

/** Prefetch requirement detail + branch view (hover / click in list). */
export function prefetchRequirement(id: string): void {
  if (!id) return;
  if (!requirementCache.has(id) && !requirementInflight.has(id)) void fetchRequirement(id).catch(() => {});
  if (!branchesCache.has(id) && !branchesInflight.has(id)) void fetchRequirementBranches(id).catch(() => {});
}

// ---------------------------------------------------------------------------
// workspace & requirements API
// ---------------------------------------------------------------------------

let cockpitCache: CockpitOverview | null = null;

export function getCachedCockpit(): CockpitOverview | null {
  return cockpitCache;
}

export async function fetchCockpit(): Promise<CockpitOverview> {
  const data = await getJson<CockpitOverview>('/api/cockpit');
  cockpitCache = data;
  return data;
}

export async function fetchWorkspace(): Promise<WorkspaceOverview> {
  return getJson<WorkspaceOverview>('/api/workspace');
}

export async function fetchRequirements(): Promise<RequirementsList> {
  return getJson<RequirementsList>('/api/requirements');
}

export async function fetchRequirement(id: string): Promise<RequirementDetail> {
  const pending = requirementInflight.get(id);
  if (pending) return pending;
  const task = getJson<RequirementDetail>(`/api/requirements/${encodeURIComponent(id)}`)
    .then((detail) => {
      requirementCache.set(id, detail);
      return detail;
    })
    .finally(() => {
      requirementInflight.delete(id);
    });
  requirementInflight.set(id, task);
  return task;
}

export async function fetchProjectInfo(projectId: string): Promise<ProjectInfo> {
  const pending = projectInfoInflight.get(projectId);
  if (pending) return pending;
  const task = getJson<{ ok?: boolean; info: ProjectInfo }>(`/api/projects/${encodeURIComponent(projectId)}/info`)
    .then((res) => {
      projectInfoCache.set(projectId, res.info);
      return res.info;
    })
    .finally(() => {
      projectInfoInflight.delete(projectId);
    });
  projectInfoInflight.set(projectId, task);
  return task;
}

export async function updateProjectInfo(
  projectId: string,
  input: {
    name?: string;
    description?: string;
    gitUrl?: string;
    gitUsername?: string;
    /** Password or personal access token; blank keeps the saved credential. */
    gitCredential?: string;
    clearGitCredential?: boolean;
    pushAccount?: string;
    agentsDocPath?: string;
    agentsContent?: string;
  },
): Promise<ApiResult> {
  const result = await sendJson('PUT', `/api/projects/${encodeURIComponent(projectId)}/info`, input);
  if (result.status === 200 && result.body?.ok && result.body.info) {
    projectInfoCache.set(projectId, result.body.info as ProjectInfo);
  }
  return result;
}

export interface ProjectGitTestBody {
  gitUrl?: string;
  gitUsername?: string;
  gitCredential?: string;
}

/** Test Git remote connectivity + credentials (`git ls-remote`) with current or saved values. */
export async function testProjectGit(projectId: string, input: ProjectGitTestBody = {}): Promise<ApiResult> {
  return sendJson('POST', `/api/projects/${encodeURIComponent(projectId)}/git/test`, input);
}

/** Pull the current branch from the configured remote (uses saved credentials). */
export async function pullProjectGit(projectId: string, input: ProjectGitTestBody & { branch?: string } = {}): Promise<ApiResult> {
  return sendJson('POST', `/api/projects/${encodeURIComponent(projectId)}/git/pull`, input);
}

/** Push the current branch to the configured remote (uses saved credentials). */
export async function pushProjectGit(projectId: string, input: ProjectGitTestBody & { branch?: string } = {}): Promise<ApiResult> {
  return sendJson('POST', `/api/projects/${encodeURIComponent(projectId)}/git/push`, input);
}

// ---------------------------------------------------------------------------
// requirement branch management
// ---------------------------------------------------------------------------

export async function fetchRequirementBranches(id: string): Promise<RequirementBranchesView> {
  const pending = branchesInflight.get(id);
  if (pending) return pending;
  const task = getJson<RequirementBranchesView>(`/api/requirements/${encodeURIComponent(id)}/branches`)
    .then((view) => {
      branchesCache.set(id, view);
      return view;
    })
    .finally(() => {
      branchesInflight.delete(id);
    });
  branchesInflight.set(id, task);
  return task;
}

export async function setRequirementBranch(id: string, branch: string | null): Promise<ApiResult> {
  return sendJson('PUT', `/api/requirements/${encodeURIComponent(id)}/branch`, { branch });
}

export async function createRequirementBranch(id: string, input: { name: string; from?: string }): Promise<ApiResult> {
  return sendJson('POST', `/api/requirements/${encodeURIComponent(id)}/branch/create`, input);
}

export async function mergeRequirementBranch(
  id: string,
  input: { source?: string; target?: string; mode?: 'no-ff' | 'ff-only'; message?: string },
): Promise<ApiResult> {
  return sendJson('POST', `/api/requirements/${encodeURIComponent(id)}/branch/merge`, input);
}

export async function createRequirement(input: {
  title: string;
  project: string;
  content: string;
  owner?: string;
  sourceName?: string | null;
}): Promise<ApiResult> {
  return sendJson('POST', '/api/requirements', input);
}

export async function saveRequirement(id: string, input: { title?: string; content?: string }): Promise<ApiResult> {
  return sendJson('PUT', `/api/requirements/${encodeURIComponent(id)}`, input);
}

/** Manually set or clear the requirement DDL (deadline); allowed in any status. */
export async function setRequirementDdl(id: string, ddl: string | null): Promise<ApiResult> {
  return sendJson('PUT', `/api/requirements/${encodeURIComponent(id)}/ddl`, { ddl });
}

export async function optimizeRequirement(id: string, input: { title?: string; content?: string } = {}): Promise<ApiResult> {
  return sendJson('POST', `/api/requirements/${encodeURIComponent(id)}/ai-optimize`, input);
}

export async function confirmRequirement(id: string, input: { title?: string; content?: string; by?: string }): Promise<ApiResult> {
  return sendJson('POST', `/api/requirements/${encodeURIComponent(id)}/confirm`, input);
}

export async function splitRequirement(id: string): Promise<ApiResult> {
  return sendJson('POST', `/api/requirements/${encodeURIComponent(id)}/split`, {});
}

export async function submitSplitResult(id: string, markdown: string): Promise<ApiResult> {
  return sendJson('PUT', `/api/requirements/${encodeURIComponent(id)}/split-result`, { markdown });
}

export async function importRequirementCards(id: string, input: { selected?: string[]; markdown?: string }): Promise<ApiResult> {
  return sendJson('POST', `/api/requirements/${encodeURIComponent(id)}/import-cards`, input);
}

export async function completeRequirement(id: string): Promise<ApiResult> {
  return sendJson('POST', `/api/requirements/${encodeURIComponent(id)}/complete`, {});
}

export async function moveProjectCard(
  base: string,
  cardId: string,
  input: { target: string; by?: string; reason?: string; force?: boolean },
): Promise<ApiResult> {
  return sendJson('POST', projectUrl(base, `/cards/${encodeURIComponent(cardId)}/move`), input);
}

export async function humanVerifyProjectCard(
  base: string,
  cardId: string,
  input: { by: string; note?: string },
): Promise<ApiResult> {
  return sendJson('POST', projectUrl(base, `/cards/${encodeURIComponent(cardId)}/human-verify`), input);
}

export async function startRequirement(id: string): Promise<ApiResult> {
  return sendJson('POST', `/api/requirements/${encodeURIComponent(id)}/start`, {});
}

// ---------------------------------------------------------------------------
// project-scoped board API (`base` = '' for legacy default project, or `/api/projects/<id>`)
// ---------------------------------------------------------------------------

export function projectApiBase(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}`;
}

/**
 * base = '' (legacy default project): `/api/snapshot`, `/api/stream`, `/api/cards/:id`, `/api/dag...`
 * base = `/api/projects/<id>`:    `/api/projects/<id>/snapshot`, `/stream`, `/cards/:id`, `/dag...`
 */
function projectUrl(base: string, path: string): string {
  return base ? `${base}${path}` : `/api${path}`;
}

export async function fetchSnapshot(base = ''): Promise<BoardSnapshot> {
  return getJson<BoardSnapshot>(projectUrl(base, '/snapshot'));
}

export async function validateDag(base: string, deps: Record<string, string[]>): Promise<ValidationResult> {
  const res = await fetch(projectUrl(base, '/dag/validate'), {
    method: 'POST',
    headers: BOARD_HEADERS,
    body: JSON.stringify({ deps }),
  });
  if (!res.ok) throw new Error(`validate HTTP ${res.status}`);
  return (await res.json()) as ValidationResult;
}

export interface SaveDagResponse {
  status: number;
  body: any;
}

export async function saveDag(base: string, baseHashes: Record<string, string>, deps: Record<string, string[]>): Promise<SaveDagResponse> {
  const r = await sendJson('PUT', projectUrl(base, '/dag'), { baseHashes, deps });
  return { status: r.status, body: r.body };
}

export async function saveLayout(base: string, positions: Record<string, { x: number; y: number }>, viewport?: { x: number; y: number; zoom: number }): Promise<void> {
  await fetch(projectUrl(base, '/dag/layout'), {
    method: 'PUT',
    headers: BOARD_HEADERS,
    body: JSON.stringify({ positions, ...(viewport ? { viewport } : {}) }),
  });
}

export async function fetchLayout(base = ''): Promise<BoardLayout | null> {
  try {
    const res = await fetch(projectUrl(base, '/dag/layout'), { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as BoardLayout;
  } catch {
    return null;
  }
}

export async function fetchCardDetail(base = '', id: string): Promise<CardDetail> {
  return getJson<CardDetail>(projectUrl(base, `/cards/${encodeURIComponent(id)}`));
}

export async function updateProjectCard(base: string, cardId: string, markdown: string): Promise<ApiResult> {
  return sendJson('PUT', projectUrl(base, `/cards/${encodeURIComponent(cardId)}`), { markdown });
}

// ---------------------------------------------------------------------------
// named DAG entities (project-scoped)
// ---------------------------------------------------------------------------

function dagsUrl(projectId: string, suffix = ''): string {
  return `/api/projects/${encodeURIComponent(projectId)}/dags${suffix}`;
}

export async function fetchProjectDags(projectId: string): Promise<DagListView> {
  return getJson<DagListView>(dagsUrl(projectId));
}

export async function fetchProjectDag(projectId: string, dagId: string): Promise<DagDetail> {
  return getJson<DagDetail>(dagsUrl(projectId, `/${encodeURIComponent(dagId)}`));
}

export async function createProjectDag(
  projectId: string,
  input: { name: string; description?: string; cards: string[]; deps?: Record<string, string[]> },
): Promise<ApiResult> {
  return sendJson('POST', dagsUrl(projectId), input);
}

export async function updateProjectDag(
  projectId: string,
  dagId: string,
  patch: { name?: string; description?: string; cards?: string[]; deps?: Record<string, string[]> },
): Promise<ApiResult> {
  return sendJson('PUT', dagsUrl(projectId, `/${encodeURIComponent(dagId)}`), patch);
}

export async function deleteProjectDag(projectId: string, dagId: string): Promise<ApiResult> {
  return sendJson('DELETE', dagsUrl(projectId, `/${encodeURIComponent(dagId)}`));
}

export async function validateProjectDag(projectId: string, dagId: string, deps: Record<string, string[]>): Promise<ValidationResult> {
  const res = await fetch(dagsUrl(projectId, `/${encodeURIComponent(dagId)}/validate`), {
    method: 'POST',
    headers: BOARD_HEADERS,
    body: JSON.stringify({ deps }),
  });
  if (!res.ok) throw new Error(`validate HTTP ${res.status}`);
  const v = (await res.json()) as any;
  return {
    ok: !!v.ok,
    waves: v.waves ?? [],
    levels: v.levels,
    criticalPath: v.criticalPath ?? [],
    conflicts: v.conflicts ?? [],
    issues: v.issues ?? [],
    added: v.added ?? [],
    removed: v.removed ?? [],
  };
}

export async function fetchDagLayout(projectId: string, dagId: string): Promise<BoardLayout | null> {
  try {
    return await getJson<BoardLayout>(dagsUrl(projectId, `/${encodeURIComponent(dagId)}/layout`));
  } catch {
    return null;
  }
}

export async function saveDagLayout(projectId: string, dagId: string, positions: Record<string, { x: number; y: number }>): Promise<void> {
  await sendJson('PUT', dagsUrl(projectId, `/${encodeURIComponent(dagId)}/layout`), { positions });
}

// ---------------------------------------------------------------------------
// requirement-scoped DAG
// ---------------------------------------------------------------------------

export interface ReqDagDraftInput {
  cards: string[];
  edges: { from: string; to: string; onFailure: EdgeFailurePolicy }[];
  /** Execution start mode; omitted = keep stored settings. */
  startMode?: 'manual' | 'scheduled';
  /** Schedule expression for scheduled mode (every 30m / every 2h / daily 09:00 / once YYYY-MM-DD HH:MM). */
  schedule?: string;
  /** Whole-DAG token quota across the requirement's cards (0 = unlimited). */
  tokenQuota?: number;
}

function reqDagUrl(id: string, suffix = ''): string {
  return `/api/requirements/${encodeURIComponent(id)}/dag${suffix}`;
}

export async function fetchRequirementDag(id: string): Promise<RequirementDagDetail> {
  return getJson<RequirementDagDetail>(reqDagUrl(id));
}

export async function saveRequirementDag(id: string, input: ReqDagDraftInput): Promise<ApiResult> {
  return sendJson('PUT', reqDagUrl(id), input);
}

export async function validateRequirementDag(id: string, input: ReqDagDraftInput): Promise<RequirementDagValidation> {
  const res = await fetch(reqDagUrl(id, '/validate'), {
    method: 'POST',
    headers: BOARD_HEADERS,
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(`validate HTTP ${res.status}`);
  const v = (await res.json()) as any;
  return {
    ok: !!v.ok,
    issues: v.issues ?? [],
    waves: v.waves ?? [],
    levels: v.levels ?? {},
    criticalPath: v.criticalPath ?? [],
  };
}

export async function fetchRequirementDagLayout(id: string): Promise<BoardLayout | null> {
  try {
    return await getJson<BoardLayout>(reqDagUrl(id, '/layout'));
  } catch {
    return null;
  }
}

export async function saveRequirementDagLayout(id: string, positions: Record<string, { x: number; y: number }>): Promise<void> {
  await sendJson('PUT', reqDagUrl(id, '/layout'), { positions });
}

// ---------------------------------------------------------------------------
// markdown export/download URLs (GET downloads with Content-Disposition)
// ---------------------------------------------------------------------------

export function exportAllUrl(): string {
  return '/api/export/all';
}

export function exportProjectUrl(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/export`;
}

export function exportRequirementUrl(id: string): string {
  return `/api/requirements/${encodeURIComponent(id)}/export`;
}

export function exportBugUrl(id: string): string {
  return `/api/bugs/${encodeURIComponent(id)}/export`;
}

// ---------------------------------------------------------------------------
// bug-fix workflow (workspace-level bugs, project via bug.project)
// ---------------------------------------------------------------------------

const bugCache = new Map<string, BugDetail>();
const bugInflight = new Map<string, Promise<BugDetail>>();
const bugBranchesCache = new Map<string, BugBranchesView>();
const bugBranchesInflight = new Map<string, Promise<BugBranchesView>>();

export function getCachedBug(id: string): BugDetail | null {
  return bugCache.get(id) ?? null;
}

export function rememberBug(detail: BugDetail): void {
  if (detail?.id) bugCache.set(detail.id, detail);
}

export function getCachedBugBranches(id: string): BugBranchesView | null {
  return bugBranchesCache.get(id) ?? null;
}

export function prefetchBug(id: string): void {
  if (!id) return;
  if (!bugCache.has(id) && !bugInflight.has(id)) void fetchBug(id).catch(() => {});
  if (!bugBranchesCache.has(id) && !bugBranchesInflight.has(id)) void fetchBugBranches(id).catch(() => {});
}

export async function fetchBugs(params: { project?: string; status?: string; severity?: string; q?: string } = {}): Promise<BugListResponse> {
  const qs = new URLSearchParams();
  if (params.project) qs.set('project', params.project);
  if (params.status) qs.set('status', params.status);
  if (params.severity) qs.set('severity', params.severity);
  if (params.q) qs.set('q', params.q);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return getJson<BugListResponse>(`/api/bugs${suffix}`);
}

export async function fetchBug(id: string): Promise<BugDetail> {
  const pending = bugInflight.get(id);
  if (pending) return pending;
  const task = getJson<BugDetail>(`/api/bugs/${encodeURIComponent(id)}`)
    .then((detail) => {
      bugCache.set(id, detail);
      return detail;
    })
    .finally(() => {
      bugInflight.delete(id);
    });
  bugInflight.set(id, task);
  return task;
}

export async function fetchBugBranches(id: string): Promise<BugBranchesView> {
  const pending = bugBranchesInflight.get(id);
  if (pending) return pending;
  const task = getJson<BugBranchesView>(`/api/bugs/${encodeURIComponent(id)}/branches`)
    .then((view) => {
      bugBranchesCache.set(id, view);
      return view;
    })
    .finally(() => {
      bugBranchesInflight.delete(id);
    });
  bugBranchesInflight.set(id, task);
  return task;
}

export async function createBug(input: Record<string, unknown>): Promise<ApiResult> {
  return sendJson('POST', '/api/bugs', input);
}

export async function saveBug(id: string, input: Record<string, unknown>): Promise<ApiResult> {
  return sendJson('PUT', `/api/bugs/${encodeURIComponent(id)}`, input);
}

export async function setBugDdl(id: string, ddl: string | null): Promise<ApiResult> {
  return sendJson('PUT', `/api/bugs/${encodeURIComponent(id)}/ddl`, { ddl });
}

export async function bugAction(id: string, action: string, body: Record<string, unknown> = {}): Promise<ApiResult> {
  return sendJson('POST', `/api/bugs/${encodeURIComponent(id)}/${action}`, body);
}

export async function splitBug(
  id: string,
  input: { cards?: number; writeScope?: string[]; verifyCommands?: string[]; fixScope?: string } = {},
): Promise<ApiResult> {
  return sendJson('POST', `/api/bugs/${encodeURIComponent(id)}/split`, input);
}

export async function setBugBranch(id: string, branch: string | null): Promise<ApiResult> {
  return sendJson('PUT', `/api/bugs/${encodeURIComponent(id)}/branch`, { branch });
}

export async function createBugBranch(id: string, input: { name?: string; from?: string } = {}): Promise<ApiResult> {
  return sendJson('POST', `/api/bugs/${encodeURIComponent(id)}/branch/create`, input);
}

export async function mergeBugBranch(
  id: string,
  input: { source?: string; target?: string; mode?: 'no-ff' | 'ff-only' } = {},
): Promise<ApiResult> {
  return sendJson('POST', `/api/bugs/${encodeURIComponent(id)}/branch/merge`, input);
}

export function exportCardUrl(apiBase: string, cardId: string): string {
  return apiBase ? `${apiBase}/cards/${encodeURIComponent(cardId)}/export` : `/api/cards/${encodeURIComponent(cardId)}/export`;
}

// ---------------------------------------------------------------------------
// agent roles & per-card role assignment
// ---------------------------------------------------------------------------

export async function fetchAgentRoles(): Promise<AgentRolesResponse> {
  return getJson<AgentRolesResponse>('/api/agents/roles');
}

export async function saveAgentRoles(roles: AgentRole[]): Promise<ApiResult> {
  return sendJson('PUT', '/api/agents/roles', { roles });
}

export async function fetchAgentAssignments(projectId: string): Promise<AgentAssignmentsResponse> {
  return getJson<AgentAssignmentsResponse>(`/api/projects/${encodeURIComponent(projectId)}/agent-assignments`);
}

export async function setCardAgentRole(projectId: string, cardId: string, roleId: string | null): Promise<ApiResult> {
  return sendJson('PUT', `/api/projects/${encodeURIComponent(projectId)}/cards/${encodeURIComponent(cardId)}/agent-role`, { roleId });
}

// ---------------------------------------------------------------------------
// skills (workspace-level skill management; AI optimize & distill from project sources)
// ---------------------------------------------------------------------------

export async function fetchSkills(): Promise<SkillListResponse> {
  return getJson<SkillListResponse>('/api/skills');
}

export async function fetchSkill(id: string): Promise<SkillDetail> {
  const res = await getJson<{ ok?: boolean; skill: SkillDetail }>(`/api/skills/${encodeURIComponent(id)}`);
  return res.skill;
}

export async function createSkill(input: {
  id?: string;
  name: string;
  description?: string;
  tags?: string[];
  body?: string;
  source?: string;
  sources?: string[];
}): Promise<ApiResult> {
  return sendJson('POST', '/api/skills', input);
}

export async function updateSkill(
  id: string,
  input: { name?: string; description?: string; tags?: string[]; body?: string },
): Promise<ApiResult> {
  return sendJson('PUT', `/api/skills/${encodeURIComponent(id)}`, input);
}

export async function deleteSkill(id: string): Promise<ApiResult> {
  return sendJson('DELETE', `/api/skills/${encodeURIComponent(id)}`);
}

export async function aiOptimizeSkill(input: {
  skillId?: string;
  name?: string;
  description?: string;
  tags?: string[];
  body?: string;
  instruction?: string;
}): Promise<ApiResult> {
  return sendJson('POST', '/api/skills/ai', input);
}

export async function distillSkill(input: {
  projectId: string;
  requirementIds?: string[];
  cardIds?: string[];
  instruction?: string;
  name?: string;
  description?: string;
  tags?: string[];
}): Promise<ApiResult> {
  return sendJson('POST', '/api/skills/distill', input);
}

export async function fetchSkillSources(projectId: string): Promise<SkillSourcesResponse> {
  return getJson<SkillSourcesResponse>(`/api/skills/sources?projectId=${encodeURIComponent(projectId)}`);
}

export type { SkillAiResult };
