import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BoardSnapshot } from '../../core/model/board';
import type { DraftValidation } from '../../core/board/dagEdit';
import { isValidHostHeader, checkWriteRequest, isWriteMethod } from './security';
import { serveStatic } from './static';

export type RequirementActionKind = 'create' | 'save' | 'ai-optimize' | 'confirm' | 'split' | 'submit-split' | 'import-cards' | 'start';

export type BugActionKind =
  | 'confirm'
  | 'reject'
  | 'duplicate'
  | 'wontfix'
  | 'analyze'
  | 'split'
  | 'start'
  | 'submit-verify'
  | 'reject-verification'
  | 'close'
  | 'reopen';

export interface RoutesContext {
  root: string;
  port: number;
  staticDir: string;
  defaultProjectId: string | null;
  /** projectId null → legacy default project. Returns null when the project does not exist. */
  getSnapshot: (projectId: string | null) => Promise<BoardSnapshot | null>;
  validateDraft: (projectId: string | null, deps: Record<string, string[]>) => Promise<DraftValidation | null>;
  saveDag: (projectId: string | null, body: any) => Promise<{ status: number; json: unknown }>;
  saveLayout: (projectId: string | null, body: any) => Promise<{ status: number; json: unknown }>;
  getLayout: (projectId: string | null) => Promise<unknown>;
  cardDetail: (projectId: string | null, cardId: string) => Promise<{ status: number; json: unknown }>;
  updateCard: (projectId: string | null, cardId: string, body: any) => Promise<{ status: number; json: unknown }>;
  moveCard: (projectId: string | null, cardId: string, body: any) => Promise<{ status: number; json: unknown }>;
  humanVerifyCard: (projectId: string | null, cardId: string, body: any) => Promise<{ status: number; json: unknown }>;
  subscribe: (projectId: string | null, res: ServerResponse, initial: BoardSnapshot) => void;
  workspaceOverview: () => Promise<unknown>;
  /** Workspace cockpit telemetry (project/requirement/card/agent/token/DAG progress + daily history). */
  cockpitOverview: () => Promise<unknown>;
  requirementsList: () => Promise<unknown>;
  requirementDetail: (id: string) => Promise<{ status: number; json: unknown }>;
  requirementAction: (action: RequirementActionKind, id: string | null, body: any) => Promise<{ status: number; json: unknown }>;
  /** Manually set/clear the requirement's DDL (deadline): { ddl: string | null }. */
  setRequirementDdl: (id: string, body: any) => Promise<{ status: number; json: unknown }>;
  // named DAG entities (per project, under .gatelane/dags/)
  listDags: (projectId: string) => Promise<{ status: number; json: unknown }>;
  createDag: (projectId: string, body: any) => Promise<{ status: number; json: unknown }>;
  getDag: (projectId: string, dagId: string) => Promise<{ status: number; json: unknown }>;
  updateDag: (projectId: string, dagId: string, body: any) => Promise<{ status: number; json: unknown }>;
  deleteDag: (projectId: string, dagId: string) => Promise<{ status: number; json: unknown }>;
  validateDagEntity: (projectId: string, dagId: string | null, body: any) => Promise<{ status: number; json: unknown }>;
  getDagLayout: (projectId: string, dagId: string) => Promise<{ status: number; json: unknown }>;
  saveDagLayout: (projectId: string, dagId: string, body: any) => Promise<{ status: number; json: unknown }>;
  // requirement-scoped DAG (start/end nodes, drag cards, edge failure policies)
  getRequirementDag: (id: string) => Promise<{ status: number; json: unknown }>;
  saveRequirementDag: (id: string, body: any) => Promise<{ status: number; json: unknown }>;
  validateRequirementDag: (id: string, body: any) => Promise<{ status: number; json: unknown }>;
  getRequirementDagLayout: (id: string) => Promise<{ status: number; json: unknown }>;
  saveRequirementDagLayout: (id: string, body: any) => Promise<{ status: number; json: unknown }>;
  // requirement branch management (select / create / merge git branches)
  getRequirementBranches: (id: string) => Promise<{ status: number; json: unknown }>;
  setRequirementBranch: (id: string, body: any) => Promise<{ status: number; json: unknown }>;
  createRequirementBranch: (id: string, body: any) => Promise<{ status: number; json: unknown }>;
  mergeRequirementBranch: (id: string, body: any) => Promise<{ status: number; json: unknown }>;
  // bug-fix workflow (workspace-level .gatelane/bugs, project via bug.project)
  bugsList: (filters: { project?: string; status?: string; severity?: string; q?: string }) => Promise<unknown>;
  bugDetail: (id: string) => Promise<{ status: number; json: unknown }>;
  bugCreate: (body: any) => Promise<{ status: number; json: unknown }>;
  bugSave: (id: string, body: any) => Promise<{ status: number; json: unknown }>;
  bugAction: (action: BugActionKind, id: string, body: any) => Promise<{ status: number; json: unknown }>;
  setBugDdl: (id: string, body: any) => Promise<{ status: number; json: unknown }>;
  getBugBranches: (id: string) => Promise<{ status: number; json: unknown }>;
  setBugBranch: (id: string, body: any) => Promise<{ status: number; json: unknown }>;
  createBugBranch: (id: string, body: any) => Promise<{ status: number; json: unknown }>;
  mergeBugBranch: (id: string, body: any) => Promise<{ status: number; json: unknown }>;
  /** Markdown downloads: workspace / project / single requirement / single card / single bug. */
  downloadExport: (
    kind: 'workspace' | 'project' | 'requirement' | 'card' | 'bug',
    id1: string | null,
    id2: string | null,
  ) => Promise<{ status: number; filename?: string; markdown?: string; json?: unknown }>;
  // Agent roles & per-card role assignment
  listAgentRoles: () => Promise<{ status: number; json: unknown }>;
  saveAgentRoles: (body: any) => Promise<{ status: number; json: unknown }>;
  getAgentAssignments: (projectId: string) => Promise<{ status: number; json: unknown }>;
  setCardAgentRole: (projectId: string, cardId: string, body: any) => Promise<{ status: number; json: unknown }>;
  /** Project basics (name, description, git URL, push account, AGENTS doc, stats). */
  getProjectInfo: (projectId: string) => Promise<{ status: number; json: unknown }>;
  /** Edit project basics (writes .gatelane/config.yaml and optionally the AGENTS doc). */
  updateProjectInfo: (projectId: string, body: any) => Promise<{ status: number; json: unknown }>;
  /** Test Git remote connectivity/credentials, pull and push using the project's Git config. */
  testProjectGit: (projectId: string, body: any) => Promise<{ status: number; json: unknown }>;
  pullProjectGit: (projectId: string, body: any) => Promise<{ status: number; json: unknown }>;
  pushProjectGit: (projectId: string, body: any) => Promise<{ status: number; json: unknown }>;
  // Skills (workspace-level skill management; distill uses project requirements/cards as sources)
  listSkills: () => Promise<{ status: number; json: unknown }>;
  getSkill: (id: string) => Promise<{ status: number; json: unknown }>;
  createSkill: (body: any) => Promise<{ status: number; json: unknown }>;
  updateSkill: (id: string, body: any) => Promise<{ status: number; json: unknown }>;
  deleteSkill: (id: string) => Promise<{ status: number; json: unknown }>;
  aiSkill: (body: any) => Promise<{ status: number; json: unknown }>;
  distillSkill: (body: any) => Promise<{ status: number; json: unknown }>;
  listSkillSources: (projectId: string) => Promise<{ status: number; json: unknown }>;
}

const BAD_JSON = Symbol('bad-json');
const MAX_BODY = 5 * 1024 * 1024;

function readRaw(req: IncomingMessage): Promise<string | typeof BAD_JSON> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        done = true;
        req.destroy();
        resolve(BAD_JSON);
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (done) return;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', () => resolve(BAD_JSON));
  });
}

async function readJson(req: IncomingMessage): Promise<unknown | typeof BAD_JSON> {
  const raw = await readRaw(req);
  if (raw === BAD_JSON) return BAD_JSON;
  const text = raw.trim();
  if (!text) return BAD_JSON;
  try {
    return JSON.parse(text);
  } catch {
    return BAD_JSON;
  }
}

/** Like readJson but treats an empty body as {}. */
async function readJsonOptional(req: IncomingMessage): Promise<Record<string, any> | typeof BAD_JSON> {
  const raw = await readRaw(req);
  if (raw === BAD_JSON) return BAD_JSON;
  const text = raw.trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return BAD_JSON;
    return parsed as Record<string, any>;
  } catch {
    return BAD_JSON;
  }
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

function isDepsShape(v: unknown): v is Record<string, string[]> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  return Object.values(v as Record<string, unknown>).every(isStringArray);
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function sendMarkdownDownload(res: ServerResponse, filename: string, markdown: string): void {
  const ascii = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  res.writeHead(200, {
    'Content-Type': 'text/markdown; charset=utf-8',
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Cache-Control': 'no-store',
  });
  res.end(markdown);
}

function shapeDagPayloadError(body: any): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return '需要 { baseHashes: Record<string,string>, deps: Record<string, string[]> }';
  if (!body.baseHashes || typeof body.baseHashes !== 'object' || Array.isArray(body.baseHashes)) return 'baseHashes 必须是对象';
  if (!isDepsShape(body.deps)) return 'deps 必须是 Record<cardId, string[]>';
  return null;
}

export function createHandler(ctx: RoutesContext): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const sendJson = (status: number, body: unknown): void => {
      if (!res.headersSent) {
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
      }
      res.end(JSON.stringify(body));
    };

    // No CORS headers are ever emitted.
    if (!isValidHostHeader(req.headers.host)) {
      sendJson(403, { ok: false, error: `非回环 Host 被拒绝：${req.headers.host ?? '(空)'}` });
      return;
    }
    if (isWriteMethod(method)) {
      const wc = checkWriteRequest(req, ctx.port);
      if (!wc.ok) {
        sendJson(403, { ok: false, error: wc.reason });
        return;
      }
    }

    try {
      if (!url.pathname.startsWith('/api/')) {
        if (method === 'GET' || method === 'HEAD') {
          if (serveStatic(ctx.staticDir, url.pathname, res)) return;
          sendJson(404, { ok: false, error: 'Not Found' });
          return;
        }
        sendJson(405, { ok: false, error: 'Method Not Allowed' });
        return;
      }

      const p = url.pathname;

      // ------------------------------------------------------------------ markdown exports (downloads)
      if (method === 'GET' && p === '/api/export/all') {
        const r = await ctx.downloadExport('workspace', null, null);
        if (r.status === 200 && r.filename && r.markdown !== undefined) {
          sendMarkdownDownload(res, r.filename, r.markdown);
          return;
        }
        sendJson(r.status, r.json ?? { ok: false, error: '导出失败' });
        return;
      }
      const reqExportMatch = p.match(/^\/api\/requirements\/([^/]+)\/export$/);
      if (reqExportMatch && method === 'GET') {
        const r = await ctx.downloadExport('requirement', safeDecode(reqExportMatch[1]), null);
        if (r.status === 200 && r.filename && r.markdown !== undefined) {
          sendMarkdownDownload(res, r.filename, r.markdown);
          return;
        }
        sendJson(r.status, r.json ?? { ok: false, error: '导出失败' });
        return;
      }
      const legacyCardExportMatch = p.match(/^\/api\/cards\/([^/]+)\/export$/);
      if (legacyCardExportMatch && method === 'GET') {
        const r = await ctx.downloadExport('card', null, safeDecode(legacyCardExportMatch[1]));
        if (r.status === 200 && r.filename && r.markdown !== undefined) {
          sendMarkdownDownload(res, r.filename, r.markdown);
          return;
        }
        sendJson(r.status, r.json ?? { ok: false, error: '导出失败' });
        return;
      }
      const bugExportMatch = p.match(/^\/api\/bugs\/([^/]+)\/export$/);
      if (bugExportMatch && method === 'GET') {
        const r = await ctx.downloadExport('bug', safeDecode(bugExportMatch[1]), null);
        if (r.status === 200 && r.filename && r.markdown !== undefined) {
          sendMarkdownDownload(res, r.filename, r.markdown);
          return;
        }
        sendJson(r.status, r.json ?? { ok: false, error: '导出失败' });
        return;
      }

      // ------------------------------------------------------------------ workspace overview
      if (method === 'GET' && p === '/api/workspace') {
        sendJson(200, await ctx.workspaceOverview());
        return;
      }
      if (method === 'GET' && p === '/api/cockpit') {
        sendJson(200, await ctx.cockpitOverview());
        return;
      }

      // ------------------------------------------------------------------ agent roles (workspace-level)
      if (p === '/api/agents/roles') {
        if (method === 'GET') {
          const r = await ctx.listAgentRoles();
          sendJson(r.status, r.json);
          return;
        }
        if (method === 'PUT') {
          const body = await readJson(req);
          if (body === BAD_JSON) {
            sendJson(400, { ok: false, error: '请求体不是合法 JSON' });
            return;
          }
          const r = await ctx.saveAgentRoles(body);
          sendJson(r.status, r.json);
          return;
        }
      }

      // ------------------------------------------------------------------ skills (workspace-level)
      if (p === '/api/skills') {
        if (method === 'GET') {
          const r = await ctx.listSkills();
          sendJson(r.status, r.json);
          return;
        }
        if (method === 'POST') {
          const body = await readJson(req);
          if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(400, { ok: false, error: '需要 JSON 对象请求体 { name, id?, description?, tags?, body? }' });
            return;
          }
          const r = await ctx.createSkill(body);
          sendJson(r.status, r.json);
          return;
        }
      }
      if (p === '/api/skills/ai') {
        if (method === 'POST') {
          const body = await readJson(req);
          if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(400, { ok: false, error: '需要 JSON 对象请求体 { skillId?, name?, description?, tags?, body?, instruction? }' });
            return;
          }
          const r = await ctx.aiSkill(body);
          sendJson(r.status, r.json);
          return;
        }
      }
      if (p === '/api/skills/distill') {
        if (method === 'POST') {
          const body = await readJson(req);
          if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(400, { ok: false, error: '需要 JSON 对象请求体 { projectId, requirementIds?, cardIds?, instruction?, name? }' });
            return;
          }
          const r = await ctx.distillSkill(body);
          sendJson(r.status, r.json);
          return;
        }
      }
      if (p === '/api/skills/sources' && method === 'GET') {
        const projectId = url.searchParams.get('projectId') ?? '';
        if (!projectId.trim()) {
          sendJson(400, { ok: false, error: '缺少 projectId 查询参数' });
          return;
        }
        const r = await ctx.listSkillSources(projectId);
        sendJson(r.status, r.json);
        return;
      }
      const skillIdMatch = p.match(/^\/api\/skills\/([^/]+)$/);
      if (skillIdMatch) {
        const id = safeDecode(skillIdMatch[1]);
        if (method === 'GET') {
          const r = await ctx.getSkill(id);
          sendJson(r.status, r.json);
          return;
        }
        if (method === 'PUT') {
          const body = await readJson(req);
          if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(400, { ok: false, error: '需要 JSON 对象请求体 { name?, description?, tags?, body? }' });
            return;
          }
          const r = await ctx.updateSkill(id, body);
          sendJson(r.status, r.json);
          return;
        }
        if (method === 'DELETE') {
          const r = await ctx.deleteSkill(id);
          sendJson(r.status, r.json);
          return;
        }
      }

      // ------------------------------------------------------------------ requirements
      if (p === '/api/requirements') {
        if (method === 'GET') {
          sendJson(200, await ctx.requirementsList());
          return;
        }
        if (method === 'POST') {
          const body = await readJson(req);
          if (body === BAD_JSON) {
            sendJson(400, { ok: false, error: '请求体不是合法 JSON' });
            return;
          }
          const r = await ctx.requirementAction('create', null, body);
          sendJson(r.status, r.json);
          return;
        }
      }
      // ------------------------------------------------------------------ bugs (workspace-level)
      if (p === '/api/bugs') {
        if (method === 'GET') {
          const filters = {
            ...(url.searchParams.get('project') ? { project: String(url.searchParams.get('project')) } : {}),
            ...(url.searchParams.get('status') ? { status: String(url.searchParams.get('status')) } : {}),
            ...(url.searchParams.get('severity') ? { severity: String(url.searchParams.get('severity')) } : {}),
            ...(url.searchParams.get('q') ? { q: String(url.searchParams.get('q')) } : {}),
          };
          sendJson(200, await ctx.bugsList(filters));
          return;
        }
        if (method === 'POST') {
          const body = await readJson(req);
          if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(400, { ok: false, error: '需要 JSON 对象请求体 { title, project, severity, ... }' });
            return;
          }
          const r = await ctx.bugCreate(body);
          sendJson(r.status, r.json);
          return;
        }
      }
      const bugBranchesMatch = p.match(/^\/api\/bugs\/([^/]+)\/branch(?:es)?$/);
      if (bugBranchesMatch && method === 'GET') {
        const r = await ctx.getBugBranches(safeDecode(bugBranchesMatch[1]));
        sendJson(r.status, r.json);
        return;
      }
      const bugBranchCreateMatch = p.match(/^\/api\/bugs\/([^/]+)\/branch\/create$/);
      if (bugBranchCreateMatch && method === 'POST') {
        const body = await readJsonOptional(req);
        if (body === BAD_JSON) {
          sendJson(400, { ok: false, error: '请求体不是合法 JSON' });
          return;
        }
        const r = await ctx.createBugBranch(safeDecode(bugBranchCreateMatch[1]), body);
        sendJson(r.status, r.json);
        return;
      }
      const bugBranchMergeMatch = p.match(/^\/api\/bugs\/([^/]+)\/branch\/merge$/);
      if (bugBranchMergeMatch && method === 'POST') {
        const body = await readJsonOptional(req);
        if (body === BAD_JSON) {
          sendJson(400, { ok: false, error: '请求体不是合法 JSON' });
          return;
        }
        const r = await ctx.mergeBugBranch(safeDecode(bugBranchMergeMatch[1]), body);
        sendJson(r.status, r.json);
        return;
      }
      const bugBranchMatch = p.match(/^\/api\/bugs\/([^/]+)\/branch$/);
      if (bugBranchMatch && method === 'PUT') {
        const body = await readJson(req);
        if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body) || !('branch' in body)) {
          sendJson(400, { ok: false, error: '需要 JSON 对象请求体 { branch: string | null }' });
          return;
        }
        const r = await ctx.setBugBranch(safeDecode(bugBranchMatch[1]), body);
        sendJson(r.status, r.json);
        return;
      }
      const bugDdlMatch = p.match(/^\/api\/bugs\/([^/]+)\/ddl$/);
      if (bugDdlMatch && method === 'PUT') {
        const body = await readJson(req);
        if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body) || !('ddl' in body)) {
          sendJson(400, { ok: false, error: '需要 JSON 对象请求体 { ddl: string | null }' });
          return;
        }
        const r = await ctx.setBugDdl(safeDecode(bugDdlMatch[1]), body);
        sendJson(r.status, r.json);
        return;
      }
      const bugActionMatch = p.match(/^\/api\/bugs\/([^/]+)\/(confirm|reject|duplicate|wontfix|analyze|split|start|submit-verify|reject-verification|close|reopen)$/);
      if (bugActionMatch && method === 'POST') {
        const id = safeDecode(bugActionMatch[1]);
        const action = bugActionMatch[2] as BugActionKind;
        const body = await readJsonOptional(req);
        if (body === BAD_JSON) {
          sendJson(400, { ok: false, error: '请求体不是合法 JSON' });
          return;
        }
        const r = await ctx.bugAction(action, id, body);
        sendJson(r.status, r.json);
        return;
      }
      const bugIdMatch = p.match(/^\/api\/bugs\/([^/]+)$/);
      if (bugIdMatch) {
        const id = safeDecode(bugIdMatch[1]);
        if (method === 'GET') {
          const r = await ctx.bugDetail(id);
          sendJson(r.status, r.json);
          return;
        }
        if (method === 'PUT') {
          const body = await readJson(req);
          if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(400, { ok: false, error: '需要 JSON 对象请求体（可编辑字段）' });
            return;
          }
          const r = await ctx.bugSave(id, body);
          sendJson(r.status, r.json);
          return;
        }
      }

      // ------------------------------------------------------------------ requirement branch management
      const reqBranchesMatch = p.match(/^\/api\/requirements\/([^/]+)\/branches$/);
      if (reqBranchesMatch && method === 'GET') {
        const r = await ctx.getRequirementBranches(safeDecode(reqBranchesMatch[1]));
        sendJson(r.status, r.json);
        return;
      }
      const reqBranchCreateMatch = p.match(/^\/api\/requirements\/([^/]+)\/branch\/create$/);
      if (reqBranchCreateMatch && method === 'POST') {
        const body = await readJson(req);
        if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
          sendJson(400, { ok: false, error: '需要 JSON 对象请求体 { name, from? }' });
          return;
        }
        const r = await ctx.createRequirementBranch(safeDecode(reqBranchCreateMatch[1]), body);
        sendJson(r.status, r.json);
        return;
      }
      const reqBranchMergeMatch = p.match(/^\/api\/requirements\/([^/]+)\/branch\/merge$/);
      if (reqBranchMergeMatch && method === 'POST') {
        const body = await readJsonOptional(req);
        if (body === BAD_JSON) {
          sendJson(400, { ok: false, error: '请求体不是合法 JSON' });
          return;
        }
        const r = await ctx.mergeRequirementBranch(safeDecode(reqBranchMergeMatch[1]), body);
        sendJson(r.status, r.json);
        return;
      }
      const reqBranchMatch = p.match(/^\/api\/requirements\/([^/]+)\/branch$/);
      if (reqBranchMatch && method === 'PUT') {
        const body = await readJson(req);
        if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body) || !('branch' in body)) {
          sendJson(400, { ok: false, error: '需要 JSON 对象请求体 { branch: string | null }' });
          return;
        }
        const r = await ctx.setRequirementBranch(safeDecode(reqBranchMatch[1]), body);
        sendJson(r.status, r.json);
        return;
      }

      const reqDagLayoutMatch = p.match(/^\/api\/requirements\/([^/]+)\/dag\/layout$/);
      if (reqDagLayoutMatch) {
        const id = safeDecode(reqDagLayoutMatch[1]);
        if (method === 'GET') {
          const r = await ctx.getRequirementDagLayout(id);
          sendJson(r.status, r.json);
          return;
        }
        if (method === 'PUT') {
          const body = await readJson(req);
          if (body === BAD_JSON) {
            sendJson(400, { ok: false, error: '请求体不是合法 JSON' });
            return;
          }
          const r = await ctx.saveRequirementDagLayout(id, body);
          sendJson(r.status, r.json);
          return;
        }
      }
      const reqDagValidateMatch = p.match(/^\/api\/requirements\/([^/]+)\/dag\/validate$/);
      if (reqDagValidateMatch && method === 'POST') {
        const id = safeDecode(reqDagValidateMatch[1]);
        const body = await readJsonOptional(req);
        if (body === BAD_JSON) {
          sendJson(400, { ok: false, error: '请求体不是合法 JSON' });
          return;
        }
        const r = await ctx.validateRequirementDag(id, body);
        sendJson(r.status, r.json);
        return;
      }
      const reqDagMatch = p.match(/^\/api\/requirements\/([^/]+)\/dag$/);
      if (reqDagMatch) {
        const id = safeDecode(reqDagMatch[1]);
        if (method === 'GET') {
          const r = await ctx.getRequirementDag(id);
          sendJson(r.status, r.json);
          return;
        }
        if (method === 'PUT') {
          const body = await readJson(req);
          if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(400, { ok: false, error: '需要 JSON 对象请求体 { cards, edges }' });
            return;
          }
          const r = await ctx.saveRequirementDag(id, body);
          sendJson(r.status, r.json);
          return;
        }
      }
      const splitResultMatch = p.match(/^\/api\/requirements\/([^/]+)\/split-result$/);
      if (splitResultMatch && (method === 'PUT' || method === 'POST')) {
        const id = safeDecode(splitResultMatch[1]);
        const body = await readJson(req);
        if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
          sendJson(400, { ok: false, error: '需要 JSON 对象请求体 { markdown }' });
          return;
        }
        const r = await ctx.requirementAction('submit-split', id, body);
        sendJson(r.status, r.json);
        return;
      }
      const reqActionMatch = p.match(/^\/api\/requirements\/([^/]+)\/(ai-optimize|confirm|split|submit-split|import-cards|start|complete)$/);
      if (reqActionMatch && method === 'POST') {
        const id = safeDecode(reqActionMatch[1]);
        const action = reqActionMatch[2] as RequirementActionKind;
        const body = await readJsonOptional(req);
        if (body === BAD_JSON) {
          sendJson(400, { ok: false, error: '请求体不是合法 JSON' });
          return;
        }
        const r = await ctx.requirementAction(action, id, body);
        sendJson(r.status, r.json);
        return;
      }
      const reqDdlMatch = p.match(/^\/api\/requirements\/([^/]+)\/ddl$/);
      if (reqDdlMatch && method === 'PUT') {
        const body = await readJson(req);
        if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body) || !('ddl' in body)) {
          sendJson(400, { ok: false, error: '需要 JSON 对象请求体 { ddl: string | null }' });
          return;
        }
        const r = await ctx.setRequirementDdl(safeDecode(reqDdlMatch[1]), body);
        sendJson(r.status, r.json);
        return;
      }
      const reqIdMatch = p.match(/^\/api\/requirements\/([^/]+)$/);
      if (reqIdMatch) {
        const id = safeDecode(reqIdMatch[1]);
        if (method === 'GET') {
          const r = await ctx.requirementDetail(id);
          sendJson(r.status, r.json);
          return;
        }
        if (method === 'PUT') {
          const body = await readJson(req);
          if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(400, { ok: false, error: '需要 JSON 对象请求体（title / content）' });
            return;
          }
          const r = await ctx.requirementAction('save', id, body);
          sendJson(r.status, r.json);
          return;
        }
      }

      // ------------------------------------------------------------------ project-scoped API
      const projMatch = p.match(/^\/api\/projects\/([^/]+)(\/.*)?$/);
      if (projMatch) {
        const projectId = safeDecode(projMatch[1]);
        const rest = projMatch[2] ?? '';
        const result = await handleProjectRoute(ctx, projectId, rest, method, req, res);
        if (result.handled) {
          if (result.error) sendJson(result.status ?? 404, { ok: false, error: result.error });
          return;
        }
        sendJson(404, { ok: false, error: '未知 API' });
        return;
      }

      // ------------------------------------------------------------------ legacy single-project API
      if (p === '/api/snapshot' && method === 'GET') {
        const snap = await ctx.getSnapshot(null);
        if (!snap) return sendJson(503, { ok: false, error: '当前工作台没有可用的项目' });
        sendJson(200, snap);
        return;
      }
      if (p === '/api/stream' && method === 'GET') {
        const snap = await ctx.getSnapshot(null);
        if (!snap) return sendJson(503, { ok: false, error: '当前工作台没有可用的项目' });
        ctx.subscribe(null, res, snap);
        return;
      }
      if (p.startsWith('/api/cards/') && method === 'GET') {
        const r = await ctx.cardDetail(null, safeDecode(p.slice('/api/cards/'.length)));
        sendJson(r.status, r.json);
        return;
      }
      if (p === '/api/dag/validate' && method === 'POST') {
        const body = await readJson(req);
        if (body === BAD_JSON) return sendJson(400, { ok: false, error: '请求体不是合法 JSON' });
        const deps = (body as any)?.deps;
        if (!isDepsShape(deps)) return sendJson(400, { ok: false, error: 'deps 必须是 Record<cardId, string[]>' });
        const v = await ctx.validateDraft(null, deps);
        if (!v) return sendJson(503, { ok: false, error: '当前工作台没有可用的项目' });
        sendJson(200, { ok: v.ok, waves: v.model.waves, levels: v.model.levels, criticalPath: v.model.criticalPath, conflicts: v.model.conflicts, issues: v.issues, added: v.added, removed: v.removed });
        return;
      }
      if (p === '/api/dag' && method === 'PUT') {
        const body = await readJson(req);
        if (body === BAD_JSON) return sendJson(400, { ok: false, error: '请求体不是合法 JSON' });
        const err = shapeDagPayloadError(body);
        if (err) return sendJson(400, { ok: false, error: err });
        const r = await ctx.saveDag(null, body);
        sendJson(r.status, r.json);
        return;
      }
      if (p === '/api/dag/layout' && method === 'PUT') {
        const body = await readJson(req);
        if (body === BAD_JSON) return sendJson(400, { ok: false, error: '请求体不是合法 JSON' });
        const r = await ctx.saveLayout(null, body);
        sendJson(r.status, r.json);
        return;
      }
      if (p === '/api/dag/layout' && method === 'GET') {
        sendJson(200, await ctx.getLayout(null));
        return;
      }

      sendJson(404, { ok: false, error: '未知 API' });
    } catch (e: any) {
      sendJson(500, { ok: false, error: e?.message ?? String(e) });
    }
  };
}

interface ProjectRouteResult {
  handled: boolean;
  status?: number;
  error?: string;
}

async function handleProjectRoute(
  ctx: RoutesContext,
  projectId: string,
  rest: string,
  method: string,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<ProjectRouteResult> {
  if (rest === '/snapshot' && method === 'GET') {
    const snap = await ctx.getSnapshot(projectId);
    if (!snap) return { handled: true, status: 404, error: `项目不存在：${projectId}` };
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(snap));
    return { handled: true };
  }
  if (rest === '/stream' && method === 'GET') {
    const snap = await ctx.getSnapshot(projectId);
    if (!snap) return { handled: true, status: 404, error: `项目不存在：${projectId}` };
    ctx.subscribe(projectId, res, snap);
    return { handled: true };
  }
  if (rest === '/export' && method === 'GET') {
    const r = await ctx.downloadExport('project', projectId, null);
    if (r.status === 200 && r.filename && r.markdown !== undefined) {
      sendMarkdownDownload(res, r.filename, r.markdown);
      return { handled: true };
    }
    return { handled: true, status: r.status, error: (r.json as any)?.error ?? '导出失败' };
  }
  const cardMoveMatch = rest.match(/^\/cards\/([^/]+)\/move$/);
  if (cardMoveMatch && method === 'POST') {
    const body = await readJson(req);
    if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
      return { handled: true, status: 400, error: '需要 JSON 对象请求体 { target, by?, reason?, force? }' };
    }
    const r = await ctx.moveCard(projectId, safeDecode(cardMoveMatch[1]), body);
    res.writeHead(r.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(r.json));
    return { handled: true };
  }
  const cardHvMatch = rest.match(/^\/cards\/([^/]+)\/human-verify$/);
  if (cardHvMatch && method === 'POST') {
    const body = await readJson(req);
    if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
      return { handled: true, status: 400, error: '需要 JSON 对象请求体 { by, note? }' };
    }
    const r = await ctx.humanVerifyCard(projectId, safeDecode(cardHvMatch[1]), body);
    res.writeHead(r.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(r.json));
    return { handled: true };
  }
  const cardExportMatch = rest.match(/^\/cards\/([^/]+)\/export$/);
  if (cardExportMatch && method === 'GET') {
    const r = await ctx.downloadExport('card', projectId, safeDecode(cardExportMatch[1]));
    if (r.status === 200 && r.filename && r.markdown !== undefined) {
      sendMarkdownDownload(res, r.filename, r.markdown);
      return { handled: true };
    }
    return { handled: true, status: r.status, error: (r.json as any)?.error ?? '导出失败' };
  }
  const cardMatch = rest.match(/^\/cards\/([^/]+)$/);
  if (cardMatch) {
    const cardId = safeDecode(cardMatch[1]);
    if (method === 'GET') {
      const r = await ctx.cardDetail(projectId, cardId);
      res.writeHead(r.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(r.json));
      return { handled: true };
    }
    if (method === 'PUT') {
      const body = await readJson(req);
      if (body === BAD_JSON) return { handled: true, status: 400, error: '请求体不是合法 JSON' };
      const r = await ctx.updateCard(projectId, cardId, body);
      res.writeHead(r.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(r.json));
      return { handled: true };
    }
  }
  const send = (status: number, body: unknown): ProjectRouteResult => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
    return { handled: true };
  };
  // ------------------------------------------------------------------ agent role assignments (project-scoped)
  if (rest === '/info' && method === 'GET') {
    const r = await ctx.getProjectInfo(projectId);
    return send(r.status, r.json);
  }
  if (rest === '/info' && method === 'PUT') {
    const body = await readJson(req);
    if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
      return send(400, { ok: false, error: '需要 JSON 对象请求体 { name?, description?, gitUrl?, gitUsername?, gitCredential?, pushAccount?, agentsDocPath?, agentsContent? }' });
    }
    const r = await ctx.updateProjectInfo(projectId, body);
    return send(r.status, r.json);
  }
  if (rest === '/git/test' && method === 'POST') {
    const body = await readJsonOptional(req);
    if (body === BAD_JSON) return send(400, { ok: false, error: '请求体不是合法 JSON' });
    const r = await ctx.testProjectGit(projectId, body);
    return send(r.status, r.json);
  }
  if (rest === '/git/pull' && method === 'POST') {
    const body = await readJsonOptional(req);
    if (body === BAD_JSON) return send(400, { ok: false, error: '请求体不是合法 JSON' });
    const r = await ctx.pullProjectGit(projectId, body);
    return send(r.status, r.json);
  }
  if (rest === '/git/push' && method === 'POST') {
    const body = await readJsonOptional(req);
    if (body === BAD_JSON) return send(400, { ok: false, error: '请求体不是合法 JSON' });
    const r = await ctx.pushProjectGit(projectId, body);
    return send(r.status, r.json);
  }
  if (rest === '/agent-assignments' && method === 'GET') {
    const r = await ctx.getAgentAssignments(projectId);
    return send(r.status, r.json);
  }
  const cardRoleMatch = rest.match(/^\/cards\/([^/]+)\/agent-role$/);
  if (cardRoleMatch && method === 'PUT') {
    const body = await readJson(req);
    if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) {
      return send(400, { ok: false, error: '需要 JSON 对象请求体 { roleId: string | null }' });
    }
    const r = await ctx.setCardAgentRole(projectId, safeDecode(cardRoleMatch[1]), body);
    return send(r.status, r.json);
  }
  // ------------------------------------------------------------------ named DAG entities
  if (rest === '/dags') {
    if (method === 'GET') {
      const r = await ctx.listDags(projectId);
      return send(r.status, r.json);
    }
    if (method === 'POST') {
      const body = await readJson(req);
      if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) return send(400, { ok: false, error: '需要 JSON 对象请求体 { name, description?, cards }' });
      const r = await ctx.createDag(projectId, body);
      return send(r.status, r.json);
    }
  }
  const dagValidateMatch = rest.match(/^\/dags\/([^/]+)\/validate$/);
  if (dagValidateMatch && method === 'POST') {
    const body = await readJsonOptional(req);
    if (body === BAD_JSON) return send(400, { ok: false, error: '请求体不是合法 JSON' });
    const r = await ctx.validateDagEntity(projectId, safeDecode(dagValidateMatch[1]), body);
    return send(r.status, r.json);
  }
  const dagLayoutMatch = rest.match(/^\/dags\/([^/]+)\/layout$/);
  if (dagLayoutMatch) {
    const dagId = safeDecode(dagLayoutMatch[1]);
    if (method === 'GET') {
      const r = await ctx.getDagLayout(projectId, dagId);
      return send(r.status, r.json);
    }
    if (method === 'PUT') {
      const body = await readJson(req);
      if (body === BAD_JSON) return send(400, { ok: false, error: '请求体不是合法 JSON' });
      const r = await ctx.saveDagLayout(projectId, dagId, body);
      return send(r.status, r.json);
    }
  }
  const dagMatch = rest.match(/^\/dags\/([^/]+)$/);
  if (dagMatch) {
    const dagId = safeDecode(dagMatch[1]);
    if (method === 'GET') {
      const r = await ctx.getDag(projectId, dagId);
      return send(r.status, r.json);
    }
    if (method === 'PUT') {
      const body = await readJson(req);
      if (body === BAD_JSON || !body || typeof body !== 'object' || Array.isArray(body)) return send(400, { ok: false, error: '需要 JSON 对象请求体' });
      const r = await ctx.updateDag(projectId, dagId, body);
      return send(r.status, r.json);
    }
    if (method === 'DELETE') {
      const r = await ctx.deleteDag(projectId, dagId);
      return send(r.status, r.json);
    }
  }
  if (rest === '/dag/validate' && method === 'POST') {
    const body = await readJson(req);
    if (body === BAD_JSON) return send(400, { ok: false, error: '请求体不是合法 JSON' });
    const deps = (body as any)?.deps;
    if (!isDepsShape(deps)) return send(400, { ok: false, error: 'deps 必须是 Record<cardId, string[]>' });
    const v = await ctx.validateDraft(projectId, deps);
    if (!v) return send(404, { ok: false, error: `项目不存在：${projectId}` });
    return send(200, { ok: v.ok, waves: v.model.waves, levels: v.model.levels, criticalPath: v.model.criticalPath, conflicts: v.model.conflicts, issues: v.issues, added: v.added, removed: v.removed });
  }
  if (rest === '/dag' && method === 'PUT') {
    const body = await readJson(req);
    if (body === BAD_JSON) return send(400, { ok: false, error: '请求体不是合法 JSON' });
    const err = shapeDagPayloadError(body);
    if (err) return send(400, { ok: false, error: err });
    const r = await ctx.saveDag(projectId, body);
    return send(r.status, r.json);
  }
  if (rest === '/dag/layout' && method === 'PUT') {
    const body = await readJson(req);
    if (body === BAD_JSON) return send(400, { ok: false, error: '请求体不是合法 JSON' });
    const r = await ctx.saveLayout(projectId, body);
    return send(r.status, r.json);
  }
  if (rest === '/dag/layout' && method === 'GET') {
    return send(200, await ctx.getLayout(projectId));
  }
  return { handled: false };
}
