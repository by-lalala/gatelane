import path from 'node:path';
import { loadWorkspace, workspacePaths } from '../workspace';
import { loadRawAgents, projectPaths } from '../fs/project';
import { readEvents } from '../fs/events';
import { parseAgentRuntime } from '../../core/agents/runtime';
import { readRequirementDagYaml } from '../requirement/store';
import { parseRequirementDag } from '../../core/requirement/dag';
import {
  svcGetRequirement,
  svcListRequirements,
  svcWorkspaceOverview,
} from '../requirement/service';
import { svcListAgentRoles } from '../agents/service';
import { svcListProjectDags } from '../dag/service';
import { svcListBugs } from '../bug/service';
import { BUG_SEVERITIES, BUG_STATUSES, BUG_STATUS_LABELS, type BugStatus } from '../../core/bug/model';
import { isBugOpen } from '../../core/bug/status';
import { aggregateDailyExecution, type DailyExecutionPoint } from '../../core/metrics/daily';
import {
  REQUIREMENT_STATUSES,
  type RequirementStatus,
} from '../../core/requirement/model';
import { CARD_STATUSES } from '../../core/model/card';
import type { GatelaneEvent } from '../../core/model/event';
import { dateOnly, isoNow } from '../../shared/time';

export interface CockpitProjectView {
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
  bugsTotal: number;
  bugsOpen: number;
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

export interface CockpitOverviewView {
  name: string;
  rootFolder: string;
  generatedAt: string;
  projects: CockpitProjectView[];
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
    byStatus: Record<BugStatus, number>;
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
    items: DailyExecutionPoint[];
  };
}

function clampPercent(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function ddlDueAt(ddl: string | null | undefined): number | null {
  if (!ddl) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/.exec(ddl.trim());
  if (!m) return null;
  const hasTime = m[4] !== undefined;
  return new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    hasTime ? Number(m[4]) : 23,
    hasTime ? Number(m[5]) : 59,
    hasTime ? 0 : 59,
    hasTime ? 0 : 999,
  ).getTime();
}

/**
 * Workspace-wide cockpit telemetry: project / requirement / card / agent / token / DAG progress
 * plus the last 30 days of execution history aggregated from workspace and project event logs.
 */
export async function svcCockpitOverview(root: string): Promise<CockpitOverviewView> {
  const ws = await loadWorkspace(root);
  const now = new Date();
  const nowMs = now.getTime();
  const [overview, reqList, rolesData, bugList] = await Promise.all([
    svcWorkspaceOverview(root),
    svcListRequirements(root),
    svcListAgentRoles(root),
    svcListBugs(root).catch(() => ({ bugs: [], counts: {} as Record<BugStatus, number>, total: 0 })),
  ]);
  const bugById = new Map(bugList.bugs.map((b) => [b.id, b]));

  // ---- projects (+ runtime token usage per project) --------------------------------
  const projectDirById = new Map(ws.projects.map((p) => [p.id, p.dir]));
  const projects: CockpitProjectView[] = [];
  for (const p of overview.projects) {
    let tokensUsed = 0;
    const dir = projectDirById.get(p.id);
    const rawAgents = dir ? await loadRawAgents(dir).catch(() => []) : [];
    for (const file of rawAgents) {
      const rt = parseAgentRuntime(file.raw);
      if (rt) tokensUsed += Number(rt.tokens_used ?? 0) || 0;
    }
    projects.push({
      id: p.id,
      name: p.name,
      folder: p.folder,
      cardsTotal: p.cardsTotal,
      finished: p.finished,
      inProgress: p.inProgress,
      todo: p.todo,
      blocked: p.blocked,
      percent: clampPercent(p.percent),
      requirementsTotal: p.requirementsTotal,
      requirementsActive: p.requirementsActive,
      agents: p.agents,
      dagErrors: p.dagErrors,
      tokensUsed,
      bugsTotal: p.bugsTotal ?? 0,
      bugsOpen: p.bugsOpen ?? 0,
      lastEventAt: p.lastEventAt,
    });
  }

  // ---- requirements ----------------------------------------------------------------
  const byStatus = Object.fromEntries(REQUIREMENT_STATUSES.map((s) => [s, 0])) as Record<RequirementStatus, number>;
  let progressSum = 0;
  let ddlOverdue = 0;
  let ddlSoon = 0;
  for (const r of reqList.requirements) {
    byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    progressSum += r.status === 'completed' ? 100 : clampPercent(r.progress.percent);
    if (r.status !== 'completed') {
      const due = ddlDueAt(r.ddl);
      if (due !== null) {
        if (due < nowMs) ddlOverdue++;
        else if (due - nowMs <= 3 * 86400000) ddlSoon++;
      }
    }
  }
  const reqTotal = reqList.requirements.length;
  const reqCompleted = byStatus.completed ?? 0;
  const activeList: CockpitRequirementItem[] = reqList.requirements
    .filter((r) => r.status !== 'completed')
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.id.localeCompare(b.id))
    .slice(0, 8)
    .map((r) => ({
      id: r.id,
      title: r.title,
      project: r.project,
      projectName: r.projectName,
      status: r.status,
      statusLabel: r.statusLabel,
      percent: clampPercent(r.progress.percent),
      done: r.progress.done,
      total: r.progress.total,
      ddl: r.ddl ?? null,
      updatedAt: r.updatedAt,
    }));

  // ---- bugs ------------------------------------------------------------------------
  const bugByStatus = Object.fromEntries(BUG_STATUSES.map((s) => [s, 0])) as Record<BugStatus, number>;
  for (const [k, v] of Object.entries(bugList.counts ?? {})) {
    if ((BUG_STATUSES as string[]).includes(k)) bugByStatus[k as BugStatus] = Number(v) || 0;
  }
  const openBugs = bugList.bugs.filter((b) => isBugOpen(b.status));
  const bugBySeverity: Record<string, number> = Object.fromEntries(BUG_SEVERITIES.map((s) => [s, 0]));
  let bugDdlOverdue = 0;
  let bugDdlSoon = 0;
  let fixHoursSum = 0;
  let fixHoursCount = 0;
  for (const b of openBugs) {
    bugBySeverity[b.severity] = (bugBySeverity[b.severity] ?? 0) + 1;
    const due = ddlDueAt(b.ddl);
    if (due !== null) {
      if (due < nowMs) bugDdlOverdue++;
      else if (due - nowMs <= 3 * 86400000) bugDdlSoon++;
    }
  }
  for (const b of bugList.bugs) {
    if (b.status === 'closed' && b.closedAt && b.createdAt) {
      const delta = Date.parse(b.closedAt) - Date.parse(b.createdAt);
      if (Number.isFinite(delta) && delta >= 0) {
        fixHoursSum += delta / 3600000;
        fixHoursCount++;
      }
    }
  }
  const reopenedBugs = bugList.bugs.filter((b) => Number(b.reopenedCount ?? 0) > 0).length;
  const bugActiveList: CockpitBugItem[] = [...openBugs]
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || b.id.localeCompare(a.id))
    .slice(0, 8)
    .map((b) => ({
      id: b.id,
      title: b.title,
      project: b.project,
      projectName: b.projectName,
      status: b.status,
      statusLabel: b.statusLabel || BUG_STATUS_LABELS[b.status] || b.status,
      severity: b.severity,
      fixMode: b.fixMode,
      owner: b.owner ?? '',
      percent: clampPercent(b.progress?.percent ?? 0),
      done: b.progress?.done ?? 0,
      total: b.progress?.total ?? 0,
      ddl: b.ddl ?? null,
      updatedAt: b.updatedAt,
    }));

  // ---- cards -----------------------------------------------------------------------
  const cardByStatus: Record<string, number> = Object.fromEntries(CARD_STATUSES.map((s) => [s, 0]));
  for (const p of overview.projects) {
    for (const [k, v] of Object.entries(p.byStatus ?? {})) {
      cardByStatus[k] = (cardByStatus[k] ?? 0) + (Number(v) || 0);
    }
  }
  const cardsTotal = overview.totals.cards;
  const cardsDone = overview.totals.finished;

  // ---- agents ----------------------------------------------------------------------
  const agentSums = { working: 0, waitingApproval: 0, blocked: 0, stale: 0, exited: 0, slotsUsed: 0, slotsTotal: 0 };
  const activeAgents: CockpitActiveAgent[] = [];
  for (const p of overview.projects) {
    agentSums.working += p.agents.working;
    agentSums.waitingApproval += p.agents.waitingApproval;
    agentSums.blocked += p.agents.blocked;
    agentSums.stale += p.agents.stale;
    agentSums.exited += p.agents.exited;
    agentSums.slotsUsed += p.agents.slotsUsed;
    agentSums.slotsTotal += p.agents.slotsTotal;
    for (const a of p.activeAgents ?? []) {
      activeAgents.push({
        card: a.card,
        agent: a.agent,
        state: a.state,
        ...(a.step ? { step: a.step } : {}),
        category: a.category,
        heartbeatAgeMs: a.heartbeatAgeMs,
        project: p.id,
        projectName: p.name,
      });
    }
  }
  activeAgents.sort((a, b) => a.heartbeatAgeMs - b.heartbeatAgeMs || a.card.localeCompare(b.card));
  const agentsTotal = agentSums.working + agentSums.waitingApproval + agentSums.blocked + agentSums.stale + agentSums.exited;

  // ---- tokens ----------------------------------------------------------------------
  const tokenRoles: CockpitTokenRole[] = rolesData.roles.map((r) => {
    const used = Number(r.usage?.usedTokens ?? 0) || 0;
    const quota = Math.max(0, Number(r.tokenQuota ?? 0) || 0);
    return {
      id: r.id,
      name: r.name,
      kindLabel: r.kindLabel,
      model: r.model,
      used,
      quota,
      percent: quota > 0 ? clampPercent((used / quota) * 100) : 0,
      activeAgents: Number(r.usage?.activeAgents ?? 0) || 0,
      assignedCards: Number(r.usage?.assignedCards ?? 0) || 0,
      enabled: r.enabled !== false,
    };
  });
  const tokensUsed = tokenRoles.reduce((n, r) => n + r.used, 0);
  const tokensQuota = tokenRoles.reduce((n, r) => n + r.quota, 0);

  // ---- DAGs ------------------------------------------------------------------------
  const reqDags: CockpitRequirementDagItem[] = [];
  for (const r of reqList.requirements) {
    const raw = await readRequirementDagYaml(root, r.id).catch(() => null);
    if (!raw) continue;
    const parsed = parseRequirementDag(raw);
    let canvasCards: string[] = [];
    let startMode: 'manual' | 'scheduled' = 'manual';
    let schedule = '';
    let tokenQuota = 0;
    let updatedAt = r.updatedAt;
    if (parsed.ok) {
      canvasCards = parsed.dag.cards;
      startMode = parsed.dag.startMode;
      schedule = parsed.dag.schedule;
      tokenQuota = parsed.dag.tokenQuota;
      updatedAt = parsed.dag.updatedAt || r.updatedAt;
    }
    const detail = await svcGetRequirement(root, r.id).catch(() => null);
    const statusById = new Map((detail?.linkedCards ?? []).map((c) => [c.id, c.status]));
    const cardsDone = canvasCards.filter((id) => statusById.get(id) === 'done').length;
    reqDags.push({
      requirementId: r.id,
      title: r.title,
      project: r.project,
      projectName: r.projectName,
      status: r.status,
      statusLabel: r.statusLabel,
      cardsTotal: canvasCards.length,
      cardsDone,
      percent: canvasCards.length ? clampPercent((cardsDone / canvasCards.length) * 100) : 0,
      startMode,
      schedule,
      tokenQuota,
      updatedAt,
    });
  }
  reqDags.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.requirementId.localeCompare(b.requirementId));
  const reqDagCardsTotal = reqDags.reduce((n, d) => n + d.cardsTotal, 0);
  const reqDagCardsDone = reqDags.reduce((n, d) => n + d.cardsDone, 0);

  const namedDags: CockpitNamedDagItem[] = [];
  for (const p of projects) {
    const list = await svcListProjectDags(root, p.id).catch(() => null);
    if (!list) continue;
    const statusById = new Map<string, string>();
    for (const c of list.cards ?? []) statusById.set(c.id, c.status);
    for (const d of list.dags ?? []) {
      const ids = Array.isArray(d.cards) ? d.cards : [];
      const cardsDone = ids.filter((id) => statusById.get(id) === 'done').length;
      namedDags.push({
        id: d.id,
        name: d.name,
        project: p.id,
        projectName: p.name,
        cards: ids.length,
        cardsDone,
        percent: ids.length ? clampPercent((cardsDone / ids.length) * 100) : 0,
        valid: !!d.valid,
        warnings: Number(d.warnings ?? 0) || 0,
        updatedAt: d.updatedAt,
      });
    }
  }
  namedDags.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.id.localeCompare(b.id));
  const namedCardsTotal = namedDags.reduce((n, d) => n + d.cards, 0);
  const namedCardsDone = namedDags.reduce((n, d) => n + d.cardsDone, 0);

  // ---- daily execution history (30 days) -------------------------------------------
  const allEvents: GatelaneEvent[] = [];
  const seenFiles = new Set<string>();
  const addEventFile = async (file: string) => {
    const abs = path.resolve(file);
    if (seenFiles.has(abs)) return;
    seenFiles.add(abs);
    const evs = await readEvents(abs).catch(() => []);
    allEvents.push(...evs);
  };
  await addEventFile(workspacePaths(root).workspaceEvents);
  for (const p of ws.projects) await addEventFile(projectPaths(p.dir).events);
  const dailyItems = aggregateDailyExecution(allEvents, 30, dateOnly(now));

  return {
    name: overview.name,
    rootFolder: overview.rootFolder,
    generatedAt: isoNow(now),
    projects,
    requirements: {
      total: reqTotal,
      active: reqTotal - reqCompleted,
      completed: reqCompleted,
      completionPercent: reqTotal ? clampPercent((reqCompleted / reqTotal) * 100) : 0,
      avgProgress: reqTotal ? clampPercent(progressSum / reqTotal) : 0,
      byStatus,
      ddlOverdue,
      ddlSoon,
      activeList,
    },
    bugs: {
      total: bugList.bugs.length,
      open: openBugs.length,
      closed: bugByStatus.closed ?? 0,
      bySeverity: bugBySeverity,
      byStatus: bugByStatus,
      ddlOverdue: bugDdlOverdue,
      ddlSoon: bugDdlSoon,
      avgFixHours: fixHoursCount ? Math.round((fixHoursSum / fixHoursCount) * 10) / 10 : null,
      reopenRate: bugList.bugs.length ? Math.round((reopenedBugs / bugList.bugs.length) * 1000) / 10 : 0,
      activeList: bugActiveList,
    },
    cards: {
      total: cardsTotal,
      done: cardsDone,
      inProgress: overview.totals.inProgress,
      todo: overview.totals.todo,
      blocked: overview.totals.blocked,
      percent: cardsTotal ? clampPercent((cardsDone / cardsTotal) * 100) : 0,
      byStatus: cardByStatus,
    },
    agents: {
      total: agentsTotal,
      ...agentSums,
      active: activeAgents.slice(0, 12),
    },
    tokens: {
      used: tokensUsed,
      quota: tokensQuota,
      remaining: tokensQuota > 0 ? Math.max(0, tokensQuota - tokensUsed) : null,
      percent: tokensQuota > 0 ? clampPercent((tokensUsed / tokensQuota) * 100) : 0,
      byRole: tokenRoles,
    },
    dags: {
      requirement: {
        total: reqDags.length,
        completed: reqDags.filter((d) => d.cardsTotal > 0 && d.cardsDone === d.cardsTotal).length,
        avgPercent: reqDagCardsTotal ? clampPercent((reqDagCardsDone / reqDagCardsTotal) * 100) : 0,
        cardsTotal: reqDagCardsTotal,
        cardsDone: reqDagCardsDone,
        items: reqDags,
      },
      named: {
        total: namedDags.length,
        valid: namedDags.filter((d) => d.valid).length,
        invalid: namedDags.filter((d) => !d.valid).length,
        cardsTotal: namedCardsTotal,
        cardsDone: namedCardsDone,
        avgPercent: namedCardsTotal ? clampPercent((namedCardsDone / namedCardsTotal) * 100) : 0,
        items: namedDags,
      },
      errors: projects.reduce((n, p) => n + p.dagErrors, 0),
    },
    daily: {
      days: 30,
      rangeStart: dailyItems[0]?.date ?? dateOnly(now),
      rangeEnd: dailyItems[dailyItems.length - 1]?.date ?? dateOnly(now),
      items: dailyItems,
    },
  };
}
