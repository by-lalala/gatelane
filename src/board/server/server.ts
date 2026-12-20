import http from 'node:http';
import path from 'node:path';
import fsSync from 'node:fs';
import { loadProjectConfig, projectPaths, loadRawCards, loadRawSpecs, loadRawAgents, loadRawFlowRuntimes, type ProjectPaths } from '../../adapters/fs/project';
import { readTextFile, writeFileAtomic, writeJsonAtomic, ensureDir, removeFile, readJsonFile } from '../../adapters/fs/atomic';
import { readEvents, appendEvent, makeEvent } from '../../adapters/fs/events';
import { parseCard, sha256Hex } from '../../core/card/parse';
import type { Card } from '../../core/model/card';
import type { AgentRuntimeFile } from '../../core/model/agent';
import type { FlowRuntime } from '../../core/model/flow';
import type { BoardSnapshot } from '../../core/model/board';
import { buildBoardSnapshot } from '../../core/board/snapshot';
import { validateDagDraft, saveDagEdits, formatEdge, type RawCardEntry, type DraftValidation } from '../../core/board/dagEdit';
import { parseLayout, serializeLayout, isValidLayoutPayload } from '../../core/board/layout';
import { parseContractRegistry, type ContractRegistryEntry } from '../../core/rules/dag/registry';
import { parseAgentRuntime } from '../../core/agents/runtime';
import { evaluateAgent } from '../../core/agents/heartbeat';
import { runCardRules } from '../../core/rules/card/rules';
import { parseVerifyJson, parseManualYaml } from '../../core/verify/evidence';
import { parseSpec } from '../../core/spec/parse';
import { defaultConfig } from '../../core/config/schema';
import { GatelaneError } from '../../shared/errors';
import { isoNow } from '../../shared/time';
import { findPackageRoot } from '../../adapters/prompts';
import { SseHub } from './sse';
import { watchDirs, boardWatchDirs, type DirWatcher } from './watcher';
import { isLoopbackHost } from './security';
import { createHandler, type BugActionKind, type RequirementActionKind } from './routes';
import { loadWorkspace, workspacePaths, type ProjectDescriptor, type WorkspaceDescriptor } from '../../adapters/workspace';
import * as reqService from '../../adapters/requirement/service';
import * as dagService from '../../adapters/dag/service';
import * as exportService from '../../adapters/export/service';
import * as cardService from '../../adapters/card/service';
import * as agentsService from '../../adapters/agents/service';
import * as scheduleService from '../../adapters/requirement/scheduleService';
import * as skillsService from '../../adapters/skills/service';
import * as projectInfoService from '../../adapters/project/info';
import * as reqBranchService from '../../adapters/requirement/branchService';
import * as gitRemoteService from '../../adapters/git/remoteService';
import * as bugService from '../../adapters/bug/service';
import * as bugBranchService from '../../adapters/bug/branchService';
import * as bugStore from '../../adapters/bug/store';
import * as cockpitService from '../../adapters/cockpit/service';

export interface BoardServerOptions {
  root: string;
  port?: number;
  host?: string;
  open?: boolean;
  staticDir?: string;
  ttlCheckMs?: number;
  debounceMs?: number;
  /** How often scheduled requirement DAGs are checked for due starts (default 30000ms; 0 disables). */
  scheduleTickMs?: number;
  ignoreLock?: boolean;
}

export interface BoardServerHandle {
  port: number;
  host: string;
  url: string;
  reused: boolean;
  close(): Promise<void>;
}

async function pidAlive(pid: number): Promise<boolean> {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code === 'EPERM';
  }
}

function resolveStaticDir(opt?: string): string {
  const dir = opt ?? process.env.GATELANE_WEB_DIR ?? path.join(findPackageRoot(), 'dist', 'board-web');
  if (!fsSync.existsSync(path.join(dir, 'index.html'))) {
    throw new GatelaneError('USAGE', `缺少看板静态资源：${dir}`, '先执行 pnpm --dir web build 生成 dist/board-web');
  }
  return dir;
}

async function readCards(projectDir: string): Promise<RawCardEntry[]> {
  const raw = await loadRawCards(projectDir);
  return raw.map((r) => {
    const parsed = parseCard(r.raw, r.filePath);
    return { card: parsed.card, raw: r.raw, hash: parsed.hash };
  });
}

async function readFlowRuntimes(projectDir: string): Promise<FlowRuntime[]> {
  const out: FlowRuntime[] = [];
  for (const r of await loadRawFlowRuntimes(projectDir)) {
    try {
      const o = JSON.parse(r.raw);
      if (o && o.card && o.flowId) out.push(o as FlowRuntime);
    } catch {
      // skip broken runtime
    }
  }
  return out;
}

async function readAgentFiles(projectDir: string): Promise<AgentRuntimeFile[]> {
  const out: AgentRuntimeFile[] = [];
  for (const r of await loadRawAgents(projectDir)) {
    const parsed = parseAgentRuntime(r.raw);
    if (parsed) out.push(parsed);
  }
  return out;
}

async function readContractRegistry(projectDir: string): Promise<ContractRegistryEntry[]> {
  const specs = await loadRawSpecs(projectDir);
  const out: ContractRegistryEntry[] = [];
  for (const s of specs) {
    try {
      const spec = parseSpec(s.raw, s.filePath);
      out.push(...parseContractRegistry(spec.body, spec.id));
    } catch {
      // ignore broken spec
    }
  }
  return out;
}

async function buildSnapshotFor(projectDir: string, seq: number): Promise<BoardSnapshot> {
  const { config } = await loadProjectConfig(projectDir);
  const entries = await readCards(projectDir);
  const hashByCard: Record<string, string> = {};
  for (const e of entries) hashByCard[e.card.id] = e.hash;
  const paths = projectPaths(projectDir);
  const events = await readEvents(paths.events);
  const agentFiles = await readAgentFiles(projectDir);
  const flowRuntimes = await readFlowRuntimes(projectDir);
  const contractRegistry = await readContractRegistry(projectDir);
  return buildBoardSnapshot({
    project: config.project.name,
    config,
    cards: entries.map((e) => e.card),
    hashByCard,
    events,
    agentFiles,
    flowRuntimes,
    contractRegistry,
    seq,
    now: new Date(),
  });
}

function listenWithRetry(server: http.Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const tryListen = (p: number): void => {
      const onError = (err: any): void => {
        server.removeListener('listening', onListening);
        if ((err?.code === 'EADDRINUSE' || err?.code === 'EACCES') && attempt < 10) {
          attempt++;
          tryListen(p + 1);
        } else {
          reject(err);
        }
      };
      const onListening = (): void => {
        server.removeListener('error', onError);
        const addr = server.address();
        resolve(typeof addr === 'object' && addr ? addr.port : p);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(p, host);
    };
    tryListen(port);
  });
}

interface ProjectCtx {
  desc: ProjectDescriptor;
  paths: ProjectPaths;
  seq: number;
  hub: SseHub;
  watcher: DirWatcher | null;
  lastAgentSig: string;
}

export async function createBoardServer(opts: BoardServerOptions): Promise<BoardServerHandle> {
  const root = path.resolve(opts.root);
  const ws: WorkspaceDescriptor = await loadWorkspace(root);
  const rootPaths = projectPaths(root);
  const rootCfg = (await loadProjectConfig(root).catch(() => ({ config: defaultConfig({ projectName: path.basename(root) }) }))).config;
  const host = opts.host ?? rootCfg.board.host;
  if (!isLoopbackHost(host)) {
    throw new GatelaneError('USAGE', `拒绝绑定非回环地址：${host}`, '看板只允许 127.0.0.1 / localhost / ::1');
  }
  const staticDir = resolveStaticDir(opts.staticDir);

  // board.lock: reuse a live instance or replace a stale lock
  if (!opts.ignoreLock) {
    const lock = await readJsonFile<{ pid?: number; port?: number }>(rootPaths.boardLock);
    if (lock && typeof lock.pid === 'number' && (await pidAlive(lock.pid)) && lock.port) {
      const url = `http://${host.includes(':') ? `[${host}]` : host}:${lock.port}`;
      return {
        port: lock.port,
        host,
        url,
        reused: true,
        async close() {
          // do not remove another instance's lock
        },
      };
    }
  }

  // Workspace-level runtime dirs (board.lock, AI optimizer runtime, requirements store)
  await ensureDir(rootPaths.runtime);
  await ensureDir(workspacePaths(root).runtimeAiDir);
  await ensureDir(workspacePaths(root).gatelane);

  const contexts = new Map<string, ProjectCtx>();
  for (const desc of ws.projects) {
    const paths = projectPaths(desc.dir);
    await ensureDir(paths.runtimeAgents);
    await ensureDir(paths.runtimeFlows);
    await ensureDir(paths.metrics);
    await ensureDir(path.dirname(paths.boardLayout));
    contexts.set(desc.id, { desc, paths, seq: 0, hub: new SseHub(), watcher: null, lastAgentSig: '' });
  }
  const defaultProjectId: string | null = ws.projects.find((p) => p.dir === root)?.id ?? ws.projects[0]?.id ?? null;

  const resolveCtx = (projectId: string | null | undefined): ProjectCtx | null => {
    if (projectId === null || projectId === undefined) return defaultProjectId ? contexts.get(defaultProjectId) ?? null : null;
    const exact = contexts.get(projectId);
    if (exact) return exact;
    return [...contexts.values()].find((c) => c.desc.id.toLowerCase() === String(projectId).toLowerCase()) ?? null;
  };

  const snapshotFor = async (ctx: ProjectCtx): Promise<BoardSnapshot> => {
    ctx.seq += 1;
    return buildSnapshotFor(ctx.desc.dir, ctx.seq);
  };

  const broadcastProject = async (ctx: ProjectCtx): Promise<BoardSnapshot> => {
    const snap = await snapshotFor(ctx);
    ctx.hub.broadcast(snap);
    return snap;
  };

  const debounceMs = opts.debounceMs ?? rootCfg.board.snapshot_debounce_ms;
  const ttlCheckMs = opts.ttlCheckMs ?? 5000;
  let portHolder = { port: opts.port ?? rootCfg.board.port };

  // single write queue (promise chain) shared by DAG save / layout save / card edit
  let chain: Promise<unknown> = Promise.resolve();
  function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = chain.then(fn, fn);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  const validateDraft = async (projectId: string | null, deps: Record<string, string[]>): Promise<DraftValidation | null> => {
    const ctx = resolveCtx(projectId);
    if (!ctx) return null;
    const cfg = (await loadProjectConfig(ctx.desc.dir)).config;
    const entries = await readCards(ctx.desc.dir);
    const registry = await readContractRegistry(ctx.desc.dir);
    return validateDagDraft(entries.map((e) => e.card), deps, cfg, registry);
  };

  const saveDag = async (projectId: string | null, body: any): Promise<{ status: number; json: unknown }> =>
    enqueue(async () => {
      const ctx = resolveCtx(projectId);
      if (!ctx) return { status: 404, json: { ok: false, error: `项目不存在：${projectId ?? '(default)'}` } };
      const cfg = (await loadProjectConfig(ctx.desc.dir)).config;
      const entries = await readCards(ctx.desc.dir);
      const registry = await readContractRegistry(ctx.desc.dir);
      const result = saveDagEdits({
        entries,
        baseHashes: body.baseHashes,
        deps: body.deps,
        config: cfg,
        contractRegistry: registry,
      });
      if (result.status !== 200) {
        return {
          status: result.status,
          json: { ok: false, error: result.error, issues: result.issues, added: result.added, removed: result.removed },
        };
      }
      const written: { filePath: string; before: string }[] = [];
      try {
        for (const u of result.updated) {
          await writeFileAtomic(u.filePath, u.raw);
          written.push({ filePath: u.filePath, before: u.before });
        }
      } catch (e: any) {
        for (const w of written.reverse()) {
          await writeFileAtomic(w.filePath, w.before).catch(() => {});
        }
        return { status: 500, json: { ok: false, error: `写入失败，已尽力回滚：${e?.message ?? String(e)}` } };
      }
      const evt = makeEvent(
        'dag_edited',
        { by: 'board', added: result.added.map(formatEdge), removed: result.removed.map(formatEdge) },
        null,
        new Date(),
      );
      await appendEvent(ctx.paths.events, evt);
      const snapshot = await broadcastProject(ctx);
      return { status: 200, json: { ok: true, added: result.added, removed: result.removed, snapshot } };
    });

  const saveLayout = async (projectId: string | null, body: any): Promise<{ status: number; json: unknown }> =>
    enqueue(async () => {
      const ctx = resolveCtx(projectId);
      if (!ctx) return { status: 404, json: { ok: false, error: `项目不存在：${projectId ?? '(default)'}` } };
      if (!isValidLayoutPayload(body)) {
        return { status: 400, json: { ok: false, error: '需要 { positions: Record<id,{x,y}>, viewport?: {x,y,zoom} }' } };
      }
      let existingRaw: string | null = null;
      try {
        existingRaw = await readTextFile(ctx.paths.boardLayout);
      } catch {
        existingRaw = null;
      }
      const existing = parseLayout(existingRaw);
      const merged = {
        version: 1,
        viewport: body.viewport ?? existing.viewport,
        positions: { ...existing.positions, ...body.positions },
      };
      await ensureDir(path.dirname(ctx.paths.boardLayout));
      await writeFileAtomic(ctx.paths.boardLayout, serializeLayout(merged));
      return { status: 200, json: { ok: true } };
    });

  const getLayout = async (projectId: string | null): Promise<unknown> => {
    const ctx = resolveCtx(projectId);
    if (!ctx) return parseLayout(null);
    return parseLayout(await readTextFile(ctx.paths.boardLayout).catch(() => null));
  };

  const cardDetail = async (projectId: string | null, id: string): Promise<{ status: number; json: unknown }> => {
    const ctx = resolveCtx(projectId);
    if (!ctx) return { status: 404, json: { ok: false, error: `项目不存在：${projectId ?? '(default)'}` } };
    const cfg = (await loadProjectConfig(ctx.desc.dir)).config;
    const entries = await readCards(ctx.desc.dir);
    const entry = entries.find((e) => e.card.id === id);
    if (!entry) return { status: 404, json: { ok: false, error: `卡片不存在：${id}` } };
    const card: Card = entry.card;
    const specs: Record<string, { status: string; version: number }> = {};
    for (const s of await loadRawSpecs(ctx.desc.dir)) {
      try {
        const spec = parseSpec(s.raw, s.filePath);
        specs[spec.id] = { status: spec.status, version: spec.version };
      } catch {
        // ignore
      }
    }
    const planText = await readTextFile(path.join(ctx.paths.plans, `${card.id}.md`)).catch(() => null);
    const checkIssues = runCardRules(card, {
      config: cfg,
      allCardIds: entries.map((e) => e.card.id),
      specs,
      planText,
      bugIds: await bugStore.listBugIds(root).catch(() => []),
    });
    const verifyRaw = await readTextFile(path.join(ctx.paths.evidenceDir(card.id), 'verify.json')).catch(() => null);
    const verify = parseVerifyJson(verifyRaw);
    const manualRaw = await readTextFile(path.join(ctx.paths.evidenceDir(card.id), 'manual.yaml')).catch(() => null);
    const manual = parseManualYaml(manualRaw, card.id);

    let latestGate: any = null;
    try {
      const files = (await import('node:fs/promises')).readdir(ctx.paths.gateDir);
      const names = (await files).filter((n) => n.startsWith(`${card.id}-`) && n.endsWith('.json')).sort();
      if (names.length) {
        const raw = await readTextFile(path.join(ctx.paths.gateDir, names[names.length - 1]));
        if (raw) {
          try {
            latestGate = JSON.parse(raw);
          } catch {
            latestGate = null;
          }
        }
      }
    } catch {
      latestGate = null;
    }

    return {
      status: 200,
      json: {
        id: card.id,
        title: card.title,
        type: card.type,
        status: card.status,
        risk: card.risk,
        size: card.size,
        requirement: card.requirement ?? null,
        bug: card.bug ?? null,
        dependsOn: card.dependsOn,
        writeScope: card.writeScope,
        readOnly: card.readOnly,
        acceptance: card.acceptance,
        verifyCommands: card.verifyCommands,
        outOfScope: card.outOfScope,
        body: card.body,
        raw: entry.raw,
        fileName: path.basename(card.filePath || '') || `${card.id}.md`,
        agentRole: await agentsService.svcGetCardRoleInfo(root, ctx.desc.id, card).catch(() => null),
        checkIssues,
        evidence: {
          verify: verify ? { passed: verify.passed, head_sha: verify.head_sha, finished_at: verify.finished_at } : null,
          manual: manual ? manual.confirmations : [],
          humanVerification: manual?.verification ?? null,
        },
        transitions: await cardService.svcGetCardTransitions(ctx.desc.dir, card.id).catch(() => null),
        latestGate: latestGate
          ? {
              passed: latestGate.passed,
              head: latestGate.head,
              generatedAt: latestGate.generatedAt,
              violations: (latestGate.violations ?? []).map((v: any) => ({
                rule: v.rule,
                level: v.effectiveLevel ?? v.level,
                message: v.message,
                waived: !!v.waived,
              })),
            }
          : null,
      },
    };
  };

  const moveCard = async (projectId: string | null, cardId: string, body: any): Promise<{ status: number; json: unknown }> =>
    enqueue(async () => {
      const ctx = resolveCtx(projectId);
      if (!ctx) return { status: 404, json: { ok: false, error: `项目不存在：${projectId ?? '(default)'}` } };
      try {
        const res = await cardService.svcMoveCard(ctx.desc.dir, cardId, {
          target: String(body?.target ?? ''),
          by: body?.by ? String(body.by) : undefined,
          reason: body?.reason ? String(body.reason) : undefined,
          force: !!body?.force,
        });
        if (!res.ok) {
          const missing = res.missing ?? [];
          return {
            status: 422,
            json: {
              ok: false,
              error: `不能把 ${cardId} 迁移到 ${String(body?.target ?? '')}`,
              missing,
              issues: missing.map((m) => ({ rule: 'STATE', level: 'error', message: m })),
            },
          };
        }
        await broadcastProject(ctx);
        return { status: 200, json: { ok: true, id: cardId, from: res.from, to: res.to, ...(res.data ?? {}) } };
      } catch (e) {
        return dagError(e);
      }
    });

  const humanVerifyCard = async (projectId: string | null, cardId: string, body: any): Promise<{ status: number; json: unknown }> =>
    enqueue(async () => {
      const ctx = resolveCtx(projectId);
      if (!ctx) return { status: 404, json: { ok: false, error: `项目不存在：${projectId ?? '(default)'}` } };
      try {
        const res = await cardService.svcHumanVerifyCard(ctx.desc.dir, cardId, {
          by: body?.by !== undefined ? String(body.by) : undefined,
          note: body?.note ? String(body.note) : undefined,
        });
        await broadcastProject(ctx);
        return { status: 200, json: { ok: true, ...res } };
      } catch (e) {
        return dagError(e);
      }
    });

  const updateCard = async (projectId: string | null, cardId: string, body: any): Promise<{ status: number; json: unknown }> =>
    enqueue(async () => {
      const ctx = resolveCtx(projectId);
      if (!ctx) return { status: 404, json: { ok: false, error: `项目不存在：${projectId ?? '(default)'}` } };
      const res = await reqService.svcUpdateProjectCard(ctx.desc.dir, cardId, body?.markdown);
      if (res.status === 200) await broadcastProject(ctx).catch(() => {});
      return res;
    });

  const requirementDetail = async (id: string): Promise<{ status: number; json: unknown }> => {
    const detail = await reqService.svcGetRequirement(root, id);
    if (!detail) return { status: 404, json: { ok: false, error: `需求不存在：${id}` } };
    return { status: 200, json: detail };
  };

  const setRequirementDdl = async (id: string, body: any): Promise<{ status: number; json: unknown }> => {
    try {
      const res = await reqService.svcSetRequirementDdl(root, id, body?.ddl ?? null);
      await publishProjectById(res.detail.project);
      return { status: 200, json: { ok: true, ...res } };
    } catch (e) {
      return dagError(e);
    }
  };

  const publishProjectById = async (projectId: string | null | undefined): Promise<void> => {
    if (!projectId) return;
    const ctx = resolveCtx(projectId);
    if (ctx) await broadcastProject(ctx).catch(() => {});
  };

  const requirementAction = async (action: RequirementActionKind, id: string | null, body: any): Promise<{ status: number; json: unknown }> => {
    try {
      const editInput = () => ({
        ...(body?.title !== undefined ? { title: String(body.title) } : {}),
        ...(body?.content !== undefined ? { content: String(body.content) } : {}),
      });
      if (action === 'create') {
        const detail = await reqService.svcCreateRequirement(root, {
          title: String(body?.title ?? ''),
          project: String(body?.project ?? ''),
          content: body?.content !== undefined ? String(body.content) : '',
          owner: body?.owner ? String(body.owner) : undefined,
          sourceName: body?.sourceName ? String(body.sourceName) : null,
        });
        return { status: 200, json: { ok: true, detail } };
      }
      if (!id) return { status: 400, json: { ok: false, error: '缺少需求 ID' } };
      if (action === 'save') {
        const detail = await reqService.svcSaveRequirement(root, id, editInput());
        await publishProjectById(detail.project);
        return { status: 200, json: { ok: true, detail } };
      }
      if (action === 'ai-optimize') {
        const detail = await reqService.svcAiOptimizeRequirement(root, id, editInput(), { wait: false });
        return { status: 200, json: { ok: true, detail } };
      }
      if (action === 'confirm') {
        const detail = await reqService.svcConfirmRequirement(root, id, { ...editInput(), ...(body?.by ? { by: String(body.by) } : {}) });
        return { status: 200, json: { ok: true, detail } };
      }
      if (action === 'split') {
        const detail = await reqService.svcSplitRequirement(root, id);
        return { status: 200, json: { ok: true, detail } };
      }
      if (action === 'submit-split') {
        const detail = await reqService.svcSubmitSplitResult(root, id, typeof body?.markdown === 'string' ? body.markdown : '');
        return { status: 200, json: { ok: true, detail } };
      }
      if (action === 'import-cards') {
        const res = await reqService.svcImportRequirementCards(root, id, {
          ...(Array.isArray(body?.selected) ? { selected: body.selected.map((x: unknown) => String(x)) } : {}),
          ...(typeof body?.markdown === 'string' ? { markdown: body.markdown } : {}),
        });
        await publishProjectById(res.detail.project);
        if (!res.ok) {
          return {
            status: 422,
            json: { ok: false, error: '拆卡结果校验未通过，未写入任何卡片', issues: res.issues, results: res.results, count: res.count, detail: res.detail },
          };
        }
        return { status: 200, json: { ok: true, count: res.count, results: res.results, issues: res.issues, detail: res.detail } };
      }
      if (action === 'start') {
        const res = await reqService.svcStartRequirement(root, id);
        await publishProjectById(res.detail?.project);
        if (!res.ok) {
          return { status: 422, json: { ok: false, error: '开始执行校验未通过', issues: res.issues, detail: res.detail } };
        }
        return { status: 200, json: { ok: true, detail: res.detail, next: res.next ?? [], promoted: res.promoted ?? [], issues: [] } };
      }
      if (action === 'complete') {
        const res = await reqService.svcCompleteRequirement(root, id);
        await publishProjectById(res.detail?.project);
        if (!res.ok) {
          return { status: 422, json: { ok: false, error: '需求尚不能确认开发完毕', issues: res.issues, detail: res.detail } };
        }
        return { status: 200, json: { ok: true, detail: res.detail, issues: [] } };
      }
      return { status: 400, json: { ok: false, error: `未知操作：${action}` } };
    } catch (e: any) {
      if (e instanceof GatelaneError) {
        return {
          status: e.code === 'NOT_FOUND' ? 404 : 422,
          json: { ok: false, error: e.message, ...(e.hint ? { hint: e.hint } : {}) },
        };
      }
      return { status: 500, json: { ok: false, error: e?.message ?? String(e) } };
    }
  };

  // ---------------------------------------------------------------------------
  // named DAG entities (project-scoped)
  // ---------------------------------------------------------------------------
  const dagError = (e: any): { status: number; json: unknown } => {
    if (e instanceof GatelaneError) {
      return {
        status: e.code === 'NOT_FOUND' ? 404 : e.code === 'USAGE' ? 400 : 422,
        json: {
          ok: false,
          error: e.message,
          ...(e.hint ? { hint: e.hint } : {}),
          ...(Array.isArray(e.details) ? { issues: e.details } : {}),
        },
      };
    }
    return { status: 500, json: { ok: false, error: e?.message ?? String(e) } };
  };
  const listDags = async (projectId: string) => {
    try {
      return { status: 200, json: { ...(await dagService.svcListProjectDags(root, projectId)), ok: true } };
    } catch (e) {
      return dagError(e);
    }
  };
  const createDag = async (projectId: string, body: any) => {
    try {
      const detail = await dagService.svcCreateProjectDag(root, projectId, body);
      return { status: 200, json: { ok: true, detail } };
    } catch (e) {
      return dagError(e);
    }
  };
  const getDag = async (projectId: string, dagId: string) => {
    try {
      return { status: 200, json: await dagService.svcGetProjectDag(root, projectId, dagId) };
    } catch (e) {
      return dagError(e);
    }
  };
  const updateDag = async (projectId: string, dagId: string, body: any) => {
    try {
      const detail = await dagService.svcUpdateProjectDag(root, projectId, dagId, body);
      return { status: 200, json: { ok: true, detail } };
    } catch (e) {
      return dagError(e);
    }
  };
  const deleteDag = async (projectId: string, dagId: string) => {
    try {
      const res = await dagService.svcDeleteProjectDag(root, projectId, dagId);
      return { status: 200, json: res };
    } catch (e) {
      return dagError(e);
    }
  };
  const validateDagEntity = async (projectId: string, dagId: string | null, body: any) => {
    try {
      return { status: 200, json: await dagService.svcValidateDagEntityDraft(root, projectId, dagId, body) };
    } catch (e) {
      return dagError(e);
    }
  };
  const getDagLayout = async (projectId: string, dagId: string) => {
    try {
      return { status: 200, json: await dagService.svcGetDagLayout(root, projectId, dagId) };
    } catch (e) {
      return dagError(e);
    }
  };
  const saveDagLayout = async (projectId: string, dagId: string, body: any) => {
    try {
      return { status: 200, json: await dagService.svcSaveDagLayout(root, projectId, dagId, body) };
    } catch (e) {
      return dagError(e);
    }
  };

  // ---------------------------------------------------------------------------
  // requirement-scoped DAG (start/end, drag cards on canvas, edge failure policies)
  // ---------------------------------------------------------------------------
  const getRequirementDag = async (id: string) => {
    try {
      return { status: 200, json: await reqService.svcGetRequirementDag(root, id) };
    } catch (e) {
      return dagError(e);
    }
  };
  const saveRequirementDag = async (id: string, body: any): Promise<{ status: number; json: unknown }> =>
    enqueue(async () => {
      try {
        const detail = await reqService.svcSaveRequirementDag(root, id, body);
        await publishProjectById(detail.project);
        return { status: 200, json: { ok: true, detail } };
      } catch (e) {
        return dagError(e);
      }
    });
  const validateRequirementDag = async (id: string, body: any) => {
    try {
      return { status: 200, json: await reqService.svcValidateRequirementDagDraft(root, id, body) };
    } catch (e) {
      return dagError(e);
    }
  };
  const getRequirementDagLayout = async (id: string) => {
    try {
      return { status: 200, json: await reqService.svcGetRequirementDagLayout(root, id) };
    } catch (e) {
      return dagError(e);
    }
  };
  const saveRequirementDagLayout = async (id: string, body: any) => {
    try {
      return { status: 200, json: await reqService.svcSaveRequirementDagLayout(root, id, body) };
    } catch (e) {
      return dagError(e);
    }
  };

  // ---------------------------------------------------------------------------
  // requirement branch management (select / create / merge)
  // ---------------------------------------------------------------------------
  const getRequirementBranches = async (id: string) => {
    try {
      return { status: 200, json: await reqBranchService.svcGetRequirementBranches(root, id) };
    } catch (e) {
      return dagError(e);
    }
  };
  const setRequirementBranch = async (id: string, body: any) => {
    try {
      const res = await reqBranchService.svcSetRequirementBranch(root, id, body?.branch ?? null);
      return { status: 200, json: { ok: true, ...res } };
    } catch (e) {
      return dagError(e);
    }
  };
  const createRequirementBranch = async (id: string, body: any) => {
    try {
      const res = await reqBranchService.svcCreateRequirementBranch(root, id, body);
      return { status: 200, json: { ok: true, ...res } };
    } catch (e) {
      return dagError(e);
    }
  };
  const mergeRequirementBranch = async (id: string, body: any) => {
    try {
      const res = await reqBranchService.svcMergeRequirementBranch(root, id, body);
      return { status: 200, json: { ok: true, ...res } };
    } catch (e) {
      return dagError(e);
    }
  };

  // ---------------------------------------------------------------------------
  // bug-fix workflow (workspace-level; project via bug.project)
  // ---------------------------------------------------------------------------
  const bugsList = async (filters: { project?: string; status?: string; severity?: string; q?: string }) =>
    bugService.svcListBugs(root, filters);
  const bugDetail = async (id: string) => {
    const detail = await bugService.svcGetBug(root, id);
    if (!detail) return { status: 404, json: { ok: false, error: `缺陷不存在：${id}` } };
    return { status: 200, json: detail };
  };
  const bugCreate = async (body: any) => {
    try {
      const detail = await bugService.svcCreateBug(root, {
        title: String(body?.title ?? ''),
        project: String(body?.project ?? ''),
        ...(body?.severity !== undefined ? { severity: String(body.severity) } : {}),
        ...(body?.fixMode !== undefined ? { fixMode: String(body.fixMode) } : {}),
        ...(body?.owner !== undefined ? { owner: String(body.owner) } : {}),
        ...(body?.reporter !== undefined ? { reporter: String(body.reporter) } : {}),
        ...(body?.environment !== undefined ? { environment: String(body.environment) } : {}),
        ...(body?.affectedVersion !== undefined ? { affectedVersion: String(body.affectedVersion) } : {}),
        ...(body?.requirement !== undefined ? { requirement: body.requirement === null ? null : String(body.requirement) } : {}),
        ...(body?.ddl !== undefined ? { ddl: body.ddl === null ? null : String(body.ddl) } : {}),
        ...(body?.content !== undefined ? { content: String(body.content) } : {}),
        ...(body?.phenomenon !== undefined ? { phenomenon: String(body.phenomenon) } : {}),
        ...(body?.reproSteps !== undefined ? { reproSteps: String(body.reproSteps) } : {}),
        ...(body?.expected !== undefined ? { expected: String(body.expected) } : {}),
        ...(body?.actual !== undefined ? { actual: String(body.actual) } : {}),
        ...(body?.evidence !== undefined ? { evidence: String(body.evidence) } : {}),
      });
      await publishProjectById(detail.project);
      return { status: 200, json: { ok: true, detail } };
    } catch (e) {
      return dagError(e);
    }
  };
  const bugSave = async (id: string, body: any) => {
    try {
      const input: any = {};
      for (const k of ['title', 'severity', 'fixMode', 'owner', 'reporter', 'environment', 'affectedVersion', 'requirement', 'rootCause', 'rootCauseCategory', 'reproVerified', 'reproCommand', 'fixedVersion', 'content', 'phenomenon', 'reproSteps', 'expected', 'actual', 'evidence', 'rootCauseAnalysis', 'fixPlan']) {
        if (body?.[k] !== undefined) input[k] = body[k];
      }
      const detail = await bugService.svcSaveBug(root, id, input);
      await publishProjectById(detail.project);
      return { status: 200, json: { ok: true, detail } };
    } catch (e) {
      return dagError(e);
    }
  };
  const bugAction = async (action: BugActionKind, id: string, body: any): Promise<{ status: number; json: unknown }> => {
    try {
      if (action === 'confirm') {
        const detail = await bugService.svcConfirmBug(root, id, {
          ...(body?.owner !== undefined ? { owner: String(body.owner) } : {}),
          ...(body?.severity !== undefined ? { severity: String(body.severity) } : {}),
          ...(body?.fixMode !== undefined ? { fixMode: String(body.fixMode) } : {}),
          ...(body?.title !== undefined ? { title: String(body.title) } : {}),
          ...(body?.content !== undefined ? { content: String(body.content) } : {}),
        });
        await publishProjectById(detail.project);
        return { status: 200, json: { ok: true, detail } };
      }
      if (action === 'reject') {
        const detail = await bugService.svcRejectBug(root, id, { reason: body?.reason });
        await publishProjectById(detail.project);
        return { status: 200, json: { ok: true, detail } };
      }
      if (action === 'duplicate') {
        const detail = await bugService.svcDuplicateBug(root, id, { of: body?.of ?? body?.duplicateOf, reason: body?.reason });
        await publishProjectById(detail.project);
        return { status: 200, json: { ok: true, detail } };
      }
      if (action === 'wontfix') {
        const detail = await bugService.svcWontfixBug(root, id, { reason: body?.reason });
        await publishProjectById(detail.project);
        return { status: 200, json: { ok: true, detail } };
      }
      if (action === 'analyze') {
        const detail = await bugService.svcAnalyzeBug(root, id);
        await publishProjectById(detail.project);
        return { status: 200, json: { ok: true, detail } };
      }
      if (action === 'split') {
        const res = await bugService.svcSplitBug(root, id, {
          ...(body?.cards !== undefined ? { cards: Number(body.cards) } : {}),
          ...(body?.count !== undefined ? { cards: Number(body.count) } : {}),
          ...(body?.writeScope !== undefined ? { writeScope: body.writeScope } : {}),
          ...(body?.verifyCommands !== undefined ? { verifyCommands: body.verifyCommands } : {}),
          ...(body?.fixScope !== undefined ? { fixScope: String(body.fixScope) } : {}),
          ...(Array.isArray(body?.dependsOn) ? { dependsOn: body.dependsOn.map((x: unknown) => String(x)) } : {}),
        });
        await publishProjectById(res.detail.project);
        return { status: 200, json: { ok: true, cards: res.cards, issues: res.issues, detail: res.detail } };
      }
      if (action === 'start') {
        const res = await bugService.svcStartBug(root, id);
        await publishProjectById(res.detail.project);
        if (!res.ok) {
          return { status: 422, json: { ok: false, error: res.issues[0]?.message ? `开始修复校验未通过：${res.issues[0].message}` : '开始修复校验未通过', issues: res.issues, detail: res.detail } };
        }
        return { status: 200, json: { ok: true, detail: res.detail, promoted: res.promoted ?? [], issues: [] } };
      }
      if (action === 'submit-verify') {
        const res = await bugService.svcSubmitBugVerify(root, id);
        await publishProjectById(res.detail.project);
        if (!res.ok) {
          return { status: 422, json: { ok: false, error: res.issues[0]?.message ? `提交验证校验未通过：${res.issues[0].message}` : '提交验证校验未通过', issues: res.issues, detail: res.detail } };
        }
        return { status: 200, json: { ok: true, detail: res.detail, issues: [] } };
      }
      if (action === 'reject-verification') {
        const res = await bugService.svcRejectBugVerification(root, id, { reason: body?.reason });
        await publishProjectById(res.detail.project);
        if (!res.ok) {
          return { status: 422, json: { ok: false, error: res.issues[0]?.message ? `验证退回校验未通过：${res.issues[0].message}` : '验证退回校验未通过', issues: res.issues, detail: res.detail } };
        }
        return { status: 200, json: { ok: true, detail: res.detail, issues: [] } };
      }
      if (action === 'close') {
        const res = await bugService.svcCloseBug(root, id, {
          ...(body?.by !== undefined ? { by: body.by } : {}),
          ...(body?.acceptedBy !== undefined ? { acceptedBy: body.acceptedBy } : {}),
          ...(body?.fixedVersion !== undefined ? { fixedVersion: body.fixedVersion } : {}),
          ...(body?.rootCauseCategory !== undefined ? { rootCauseCategory: body.rootCauseCategory } : {}),
          ...(body?.rootCause !== undefined ? { rootCause: body.rootCause } : {}),
          ...(body?.note !== undefined ? { note: body.note } : {}),
        });
        await publishProjectById(res.detail.project);
        if (!res.ok) {
          return { status: 422, json: { ok: false, error: res.issues[0]?.message ? `关闭缺陷校验未通过：${res.issues[0].message}` : '关闭缺陷校验未通过', issues: res.issues, detail: res.detail } };
        }
        return { status: 200, json: { ok: true, detail: res.detail, issues: [] } };
      }
      if (action === 'reopen') {
        const res = await bugService.svcReopenBug(root, id, { reason: body?.reason });
        await publishProjectById(res.detail.project);
        if (!res.ok) {
          return { status: 422, json: { ok: false, error: res.issues[0]?.message ? `重新打开缺陷校验未通过：${res.issues[0].message}` : '重新打开缺陷校验未通过', issues: res.issues, detail: res.detail } };
        }
        return { status: 200, json: { ok: true, detail: res.detail, issues: [] } };
      }
      return { status: 400, json: { ok: false, error: `未知缺陷操作：${action}` } };
    } catch (e) {
      return dagError(e);
    }
  };
  const setBugDdl = async (id: string, body: any) => {
    try {
      const res = await bugService.svcSetBugDdl(root, id, body?.ddl ?? null);
      await publishProjectById(res.detail.project);
      return { status: 200, json: { ok: true, ...res } };
    } catch (e) {
      return dagError(e);
    }
  };
  const getBugBranches = async (id: string) => {
    try {
      return { status: 200, json: await bugBranchService.svcGetBugBranches(root, id) };
    } catch (e) {
      return dagError(e);
    }
  };
  const setBugBranch = async (id: string, body: any) => {
    try {
      const res = await bugBranchService.svcSetBugBranch(root, id, body?.branch ?? null);
      return { status: 200, json: { ok: true, ...res } };
    } catch (e) {
      return dagError(e);
    }
  };
  const createBugBranch = async (id: string, body: any) => {
    try {
      const res = await bugBranchService.svcCreateBugBranch(root, id, body);
      return { status: 200, json: { ok: true, ...res } };
    } catch (e) {
      return dagError(e);
    }
  };
  const mergeBugBranch = async (id: string, body: any) => {
    try {
      const res = await bugBranchService.svcMergeBugBranch(root, id, body);
      await publishProjectById(res.detail.project);
      return { status: 200, json: { ok: true, ...res } };
    } catch (e) {
      return dagError(e);
    }
  };

  // ---------------------------------------------------------------------------
  // agent roles (workspace-level) & per-card role assignment
  // ---------------------------------------------------------------------------
  const listAgentRoles = async () => {
    try {
      return { status: 200, json: { ok: true, ...(await agentsService.svcListAgentRoles(root)) } };
    } catch (e) {
      return dagError(e);
    }
  };
  const saveAgentRoles = async (body: any) => {
    try {
      return { status: 200, json: { ok: true, ...(await agentsService.svcSaveAgentRoles(root, body)) } };
    } catch (e) {
      return dagError(e);
    }
  };
  const getAgentAssignments = async (projectId: string) => {
    try {
      return { status: 200, json: { ok: true, ...(await agentsService.svcGetProjectAssignments(root, projectId)) } };
    } catch (e) {
      return dagError(e);
    }
  };
  const setCardAgentRole = async (projectId: string, cardId: string, body: any): Promise<{ status: number; json: unknown }> =>
    enqueue(async () => {
      const ctx = resolveCtx(projectId);
      if (!ctx) return { status: 404, json: { ok: false, error: `项目不存在：${projectId}` } };
      try {
        const assignment = await agentsService.svcSetCardAgentRole(root, ctx.desc.id, cardId, body?.roleId ?? null);
        await broadcastProject(ctx);
        return { status: 200, json: { ok: true, assignment } };
      } catch (e) {
        return dagError(e);
      }
    });

  const getProjectInfo = async (projectId: string) => {
    try {
      return { status: 200, json: { ok: true, info: await projectInfoService.svcGetProjectInfo(root, projectId) } };
    } catch (e) {
      return dagError(e);
    }
  };
  const updateProjectInfo = async (projectId: string, body: any) => {
    try {
      return { status: 200, json: { ok: true, info: await projectInfoService.svcUpdateProjectInfo(root, projectId, body) } };
    } catch (e) {
      return dagError(e);
    }
  };
  const gitOverrides = (body: any) => ({
    ...(body?.gitUrl !== undefined ? { gitUrl: body.gitUrl } : {}),
    ...(body?.gitUsername !== undefined ? { gitUsername: body.gitUsername } : {}),
    ...(body?.gitCredential !== undefined ? { gitCredential: body.gitCredential } : {}),
  });
  const testProjectGit = async (projectId: string, body: any) => {
    try {
      const res = await gitRemoteService.svcTestProjectGitRemote(root, projectId, gitOverrides(body));
      return { status: 200, json: { ...res } };
    } catch (e) {
      return dagError(e);
    }
  };
  const pullProjectGit = async (projectId: string, body: any): Promise<{ status: number; json: unknown }> =>
    enqueue(async () => {
      try {
        const res = await gitRemoteService.svcPullProjectGit(root, projectId, { ...gitOverrides(body), ...(body?.branch !== undefined ? { branch: body.branch } : {}) });
        await publishProjectById(projectId);
        return { status: 200, json: { ...res } };
      } catch (e) {
        return dagError(e);
      }
    });
  const pushProjectGit = async (projectId: string, body: any): Promise<{ status: number; json: unknown }> =>
    enqueue(async () => {
      try {
        const res = await gitRemoteService.svcPushProjectGit(root, projectId, { ...gitOverrides(body), ...(body?.branch !== undefined ? { branch: body.branch } : {}) });
        return { status: 200, json: { ...res } };
      } catch (e) {
        return dagError(e);
      }
    });

  // ---------------------------------------------------------------------------
  // skills (workspace-level skill management; AI optimize & distill from project sources)
  // ---------------------------------------------------------------------------
  const listSkills = async () => {
    try {
      return { status: 200, json: { ok: true, ...(await skillsService.svcListSkills(root)) } };
    } catch (e) {
      return dagError(e);
    }
  };
  const getSkill = async (id: string) => {
    try {
      return { status: 200, json: { ok: true, skill: await skillsService.svcGetSkill(root, id) } };
    } catch (e) {
      return dagError(e);
    }
  };
  const createSkill = async (body: any) => {
    try {
      return { status: 200, json: { ok: true, skill: await skillsService.svcCreateSkill(root, body) } };
    } catch (e) {
      return dagError(e);
    }
  };
  const updateSkill = async (id: string, body: any) => {
    try {
      return { status: 200, json: { ok: true, skill: await skillsService.svcUpdateSkill(root, id, body) } };
    } catch (e) {
      return dagError(e);
    }
  };
  const deleteSkill = async (id: string) => {
    try {
      return { status: 200, json: { ...(await skillsService.svcDeleteSkill(root, id)) } };
    } catch (e) {
      return dagError(e);
    }
  };
  const aiSkill = async (body: any) => {
    try {
      return { status: 200, json: { ok: true, ...(await skillsService.svcAiSkill(root, body)) } };
    } catch (e) {
      return dagError(e);
    }
  };
  const distillSkill = async (body: any) => {
    try {
      return { status: 200, json: { ok: true, ...(await skillsService.svcDistillSkill(root, body)) } };
    } catch (e) {
      return dagError(e);
    }
  };
  const listSkillSources = async (projectId: string) => {
    try {
      return { status: 200, json: { ok: true, ...(await skillsService.svcListSkillSources(root, projectId)) } };
    } catch (e) {
      return dagError(e);
    }
  };

  // ---------------------------------------------------------------------------
  // markdown exports (workspace / project / requirement / card downloads)
  // ---------------------------------------------------------------------------
  const downloadExport = async (
    kind: 'workspace' | 'project' | 'requirement' | 'card' | 'bug',
    id1: string | null,
    id2: string | null,
  ): Promise<{ status: number; filename?: string; markdown?: string; json?: unknown }> => {
    try {
      if (kind === 'workspace') return { status: 200, ...(await exportService.buildWorkspaceExport(root)) };
      if (kind === 'project') return { status: 200, ...(await exportService.buildProjectExport(root, String(id1 ?? ''))) };
      if (kind === 'requirement') return { status: 200, ...(await exportService.buildRequirementExport(root, String(id1 ?? ''))) };
      if (kind === 'card') return { status: 200, ...(await exportService.buildCardExport(root, id1, String(id2 ?? ''))) };
      if (kind === 'bug') return { status: 200, ...(await exportService.buildBugExport(root, String(id1 ?? ''))) };
      return { status: 400, json: { ok: false, error: `未知导出类型：${kind}` } };
    } catch (e) {
      return dagError(e);
    }
  };

  const subscribe = (projectId: string | null, res: import('node:http').ServerResponse, initial: BoardSnapshot): void => {
    const ctx = resolveCtx(projectId);
    if (!ctx) return;
    ctx.hub.add(res, initial);
  };

  const handler = createHandler({
    root,
    get port() {
      return portHolder.port;
    },
    staticDir,
    defaultProjectId,
    getSnapshot: async (projectId) => {
      const ctx = resolveCtx(projectId);
      return ctx ? snapshotFor(ctx) : null;
    },
    validateDraft,
    saveDag,
    saveLayout,
    getLayout,
    cardDetail,
    updateCard,
    moveCard,
    humanVerifyCard,
    subscribe,
    workspaceOverview: () => reqService.svcWorkspaceOverview(root),
    cockpitOverview: () => cockpitService.svcCockpitOverview(root),
    requirementsList: () => reqService.svcListRequirements(root),
    requirementDetail,
    requirementAction,
    setRequirementDdl,
    listDags,
    createDag,
    getDag,
    updateDag,
    deleteDag,
    validateDagEntity,
    getDagLayout,
    saveDagLayout,
    getRequirementDag,
    saveRequirementDag,
    validateRequirementDag,
    getRequirementDagLayout,
    saveRequirementDagLayout,
    getRequirementBranches,
    setRequirementBranch,
    createRequirementBranch,
    mergeRequirementBranch,
    bugsList,
    bugDetail,
    bugCreate,
    bugSave,
    bugAction,
    setBugDdl,
    getBugBranches,
    setBugBranch,
    createBugBranch,
    mergeBugBranch,
    downloadExport,
    listAgentRoles,
    saveAgentRoles,
    getAgentAssignments,
    setCardAgentRole,
    getProjectInfo,
    updateProjectInfo,
    testProjectGit,
    pullProjectGit,
    pushProjectGit,
    listSkills,
    getSkill,
    createSkill,
    updateSkill,
    deleteSkill,
    aiSkill,
    distillSkill,
    listSkillSources,
  });

  const server = http.createServer((req, res) => {
    handler(req, res).catch((e) => {
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: e?.message ?? String(e) }));
    });
  });

  let actualPort: number;
  try {
    actualPort = await listenWithRetry(server, portHolder.port, host);
  } catch (e: any) {
    throw new GatelaneError('USAGE', `看板启动失败：${e?.message ?? String(e)}`, '换一个 --port 或检查端口占用');
  }
  portHolder.port = actualPort;

  await writeJsonAtomic(rootPaths.boardLock, { pid: process.pid, port: actualPort, startedAt: isoNow() });

  // Debounced snapshot rebuild per project on file changes
  const timers = new Map<string, NodeJS.Timeout>();
  const scheduleBroadcast = (ctx: ProjectCtx): void => {
    const existing = timers.get(ctx.desc.id);
    if (existing) clearTimeout(existing);
    timers.set(
      ctx.desc.id,
      setTimeout(() => {
        timers.delete(ctx.desc.id);
        broadcastProject(ctx).catch(() => {});
      }, debounceMs),
    );
  };
  for (const ctx of contexts.values()) {
    ctx.watcher = watchDirs(boardWatchDirs(ctx.paths.gatelane), () => scheduleBroadcast(ctx));
  }

  // TTL re-evaluation: broadcast only when a project's agent statuses change
  const agentSigFor = async (projectDir: string): Promise<string> => {
    const cfg = (await loadProjectConfig(projectDir)).config;
    const files = await readAgentFiles(projectDir);
    const now = new Date();
    return files
      .map((f) => {
        const ev = evaluateAgent(f, now, cfg.board.heartbeat_ttl_seconds);
        return `${f.card}:${ev.category}:${ev.state}`;
      })
      .sort()
      .join('|');
  };
  for (const ctx of contexts.values()) {
    ctx.lastAgentSig = await agentSigFor(ctx.desc.dir).catch(() => '');
  }
  const ttlTimer = setInterval(() => {
    for (const ctx of contexts.values()) {
      agentSigFor(ctx.desc.dir)
        .then(async (sig) => {
          if (sig !== ctx.lastAgentSig) {
            ctx.lastAgentSig = sig;
            await broadcastProject(ctx);
          }
        })
        .catch(() => {});
    }
  }, ttlCheckMs);
  ttlTimer.unref?.();

  // Scheduled requirement DAG starts: due checks run through the single write queue.
  const scheduleTickMs = opts.scheduleTickMs ?? 30000;
  let scheduleTimer: NodeJS.Timeout | null = null;
  if (scheduleTickMs > 0) {
    scheduleTimer = setInterval(() => {
      void enqueue(async () => {
        const res = await scheduleService.svcRunDueSchedules(root).catch(() => null);
        if (!res || (!res.started.length && !res.failed.length && !res.skipped.length)) return;
        for (const ctx of contexts.values()) {
          await broadcastProject(ctx).catch(() => {});
        }
      }).catch(() => {});
    }, scheduleTickMs);
    scheduleTimer.unref?.();
  }

  const url = `http://${host.includes(':') ? `[${host}]` : host}:${actualPort}`;

  let closed = false;
  return {
    port: actualPort,
    host,
    url,
    reused: false,
    async close() {
      if (closed) return;
      closed = true;
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      clearInterval(ttlTimer);
      if (scheduleTimer) clearInterval(scheduleTimer);
      for (const ctx of contexts.values()) {
        ctx.watcher?.close();
        ctx.hub.closeAll();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
      try {
        const lock = await readJsonFile<{ pid?: number }>(rootPaths.boardLock);
        if (lock?.pid === process.pid) await removeFile(rootPaths.boardLock);
      } catch {
        // ignore
      }
    },
  };
}
