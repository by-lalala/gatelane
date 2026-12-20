import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type NodeProps,
  type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type {
  AgentRole,
  AgentRoleAssignment,
  BoardCard,
  BoardIssue,
  BoardSnapshot,
  DagStartMode,
  EdgeFailurePolicy,
  ReqDagEdge,
  RequirementDagDetail,
  RequirementDagValidation,
} from '../api/types';
import {
  fetchAgentAssignments,
  fetchAgentRoles,
  fetchRequirementDag,
  fetchRequirementDagLayout,
  fetchSnapshot,
  projectApiBase,
  saveRequirementDag,
  saveRequirementDagLayout,
  setCardAgentRole,
  validateRequirementDag,
} from '../api/client';
import { CardDrawer } from '../components/CardDrawer';
import { IssueBanner } from '../components/IssueBanner';
import { ThemeToggle } from '../components/ThemeToggle';
import { Pagination, usePagination } from '../components/Pagination';

const START = '__start__';
const END = '__end__';

export const POLICY_ORDER: EdgeFailurePolicy[] = ['stop', 'retry', 'continue'];
export const POLICY_LABEL: Record<EdgeFailurePolicy, string> = {
  stop: '就此停止',
  retry: '重试上级任务',
  continue: '继续执行下级任务',
};
export const POLICY_SHORT: Record<EdgeFailurePolicy, string> = {
  stop: '失败停止',
  retry: '失败重试',
  continue: '失败继续',
};
export const POLICY_DESC: Record<EdgeFailurePolicy, string> = {
  stop: '上级任务失败后，不执行下级任务，本 DAG 就此停止。',
  retry: '上级任务失败后，先重试上级任务；重试仍失败则停止，不执行下级任务。',
  continue: '上级任务失败后，仍继续执行下级任务，不阻断下游。',
};

const SCHEDULE_PLACEHOLDER = '如 every 30m / every 2h / daily 09:00 / once 2026-12-21 09:00';

function fmtNumber(n: number | null | undefined): string {
  return Number(n ?? 0).toLocaleString();
}

function fmtClock(iso: string | null | undefined): string {
  if (!iso) return '';
  return String(iso).replace('T', ' ').slice(0, 16);
}

/** Human-readable summary for a schedule expression (mirrors core/requirement/schedule.ts). */
function describeScheduleClient(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  let m = s.match(/^every\s+(\d+)\s*(m|min|mins|minute|minutes)$/i);
  if (m) return `每 ${Number(m[1])} 分钟`;
  m = s.match(/^every\s+(\d+)\s*(h|hr|hour|hours)$/i);
  if (m) return `每 ${Number(m[1])} 小时`;
  m = s.match(/^daily\s+(\d{1,2}):(\d{2})$/i);
  if (m) return `每天 ${m[1].padStart(2, '0')}:${m[2]}`;
  m = s.match(/^once\s+(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})$/i);
  if (m) return `一次 · ${m[1]} ${m[2].padStart(2, '0')}:${m[3]}`;
  return '';
}

function settingsSignature(mode: string, schedule: string, quota: string | number): string {
  const q = typeof quota === 'number' ? quota : Number(String(quota ?? '').trim() === '' ? '0' : String(quota).trim());
  return `${mode}|${String(schedule ?? '').trim()}|${Number.isFinite(q) ? q : String(quota)}`;
}

/** Local validation for DAG start settings; backend repeats the same rules (SCHEDULE / QUOTA). */
function validateSettingsLocal(
  mode: DagStartMode,
  scheduleRaw: string,
  quotaRaw: string,
): { ok: boolean; error: string | null; tokenQuota: number; schedule: string } {
  const schedule = scheduleRaw.trim();
  const quotaText = String(quotaRaw ?? '').trim();
  const tokenQuota = quotaText === '' ? 0 : Number(quotaText);
  if (!Number.isFinite(tokenQuota) || tokenQuota < 0 || Math.floor(tokenQuota) !== tokenQuota) {
    return { ok: false, error: '整条 DAG Token 限额必须是非负整数（0 表示不限额）', tokenQuota: 0, schedule };
  }
  if (mode !== 'scheduled') return { ok: true, error: null, tokenQuota, schedule };
  if (!schedule) {
    return { ok: false, error: '定时启动需要填写定时表达式（如 every 30m、daily 09:00、once 2026-12-21 09:00）', tokenQuota, schedule };
  }
  let m = schedule.match(/^every\s+(\d+)\s*(m|min|mins|minute|minutes)$/i);
  if (m) {
    const n = Number(m[1]);
    if (!Number.isInteger(n) || n < 1 || n > 10080) return { ok: false, error: `every 分钟数需在 1–10080 之间：${schedule}`, tokenQuota, schedule };
    return { ok: true, error: null, tokenQuota, schedule };
  }
  m = schedule.match(/^every\s+(\d+)\s*(h|hr|hour|hours)$/i);
  if (m) {
    const n = Number(m[1]);
    if (!Number.isInteger(n) || n < 1 || n > 168) return { ok: false, error: `every 小时数需在 1–168 之间：${schedule}`, tokenQuota, schedule };
    return { ok: true, error: null, tokenQuota, schedule };
  }
  m = schedule.match(/^daily\s+(\d{1,2}):(\d{2})$/i);
  if (m) {
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh > 23 || mm > 59) return { ok: false, error: `daily 时间非法（需 HH:MM）：${schedule}`, tokenQuota, schedule };
    return { ok: true, error: null, tokenQuota, schedule };
  }
  m = schedule.match(/^once\s+(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})$/i);
  if (m) {
    const hh = Number(m[2]);
    const mm = Number(m[3]);
    if (hh > 23 || mm > 59) return { ok: false, error: `once 时间非法（需 HH:MM）：${schedule}`, tokenQuota, schedule };
    const at = new Date(`${m[1]}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+08:00`);
    if (Number.isNaN(at.getTime())) return { ok: false, error: `once 日期非法：${schedule}`, tokenQuota, schedule };
    if (at.getTime() <= Date.now()) return { ok: false, error: `定时启动时间必须晚于当前时间：${schedule}`, tokenQuota, schedule };
    return { ok: true, error: null, tokenQuota, schedule };
  }
  return {
    ok: false,
    error: `无法识别的定时表达式：${schedule}（支持 every 30m / every 2h / daily 09:00 / once 2026-12-21 09:00）`,
    tokenQuota,
    schedule,
  };
}

const LAST_STATUS_LABELS: Record<string, string> = {
  started: '已启动',
  failed: '启动失败',
  skipped: '已跳过',
};

interface Props {
  requirementId: string;
  onBack: () => void;
}

interface TaskNodeData {
  cardId: string;
  title: string;
  type: string;
  size: string;
  status: string;
  risk: string;
}

function TaskNode({ data, selected }: NodeProps) {
  const d = data as unknown as TaskNodeData;
  return (
    <div className={`req-dag-node req-dag-node-task risk-${d.risk} ${selected ? 'req-dag-node-selected' : ''}`}>
      <Handle type="target" id="in" position={Position.Left} className="req-dag-handle" />
      <div className="gl-node-id">
        {d.cardId} <span className={`gl-node-type t-${d.type}`}>{d.type}</span>
      </div>
      <div className="gl-node-title">{d.title}</div>
      <div className="gl-node-meta">
        {d.size} · {d.status}
      </div>
      <Handle type="source" id="out" position={Position.Right} className="req-dag-handle" />
    </div>
  );
}

function StartNode() {
  return (
    <div className="req-dag-node req-dag-node-terminal req-dag-node-start" title="开始节点（默认存在，不可删除）">
      <span>▶ 开始</span>
      <Handle type="source" id="out" position={Position.Right} className="req-dag-handle" />
    </div>
  );
}

function EndNode() {
  return (
    <div className="req-dag-node req-dag-node-terminal req-dag-node-end" title="结束节点（默认存在，不可删除）">
      <Handle type="target" id="in" position={Position.Left} className="req-dag-handle" />
      <span>■ 结束</span>
    </div>
  );
}

const REQ_NODE_TYPES = { task: TaskNode, start: StartNode, end: EndNode };

function mkEdge(from: string, to: string, onFailure: EdgeFailurePolicy = 'stop'): ReqDagEdge {
  return { id: `${from}->${to}`, from, to, onFailure };
}

function docSig(cards: string[], edges: { from: string; to: string; onFailure: EdgeFailurePolicy }[]): string {
  const c = [...cards].sort().join(',');
  const e = edges
    .map((x) => `${x.from}>${x.to}:${x.onFailure}`)
    .sort()
    .join('|');
  return `${c}#${e}`;
}

function computeFallbackPositions(cards: string[], validation: RequirementDagValidation | null): Record<string, { x: number; y: number }> {
  const pos: Record<string, { x: number; y: number }> = {};
  const waveOf = new Map<string, number>();
  for (const w of validation?.waves ?? []) for (const id of w.cards) waveOf.set(id, w.level);
  const groups = new Map<number, string[]>();
  let maxWave = 0;
  cards.forEach((id, i) => {
    const w = waveOf.get(id) ?? i + 1;
    maxWave = Math.max(maxWave, w);
    const arr = groups.get(w) ?? [];
    arr.push(id);
    groups.set(w, arr);
  });
  for (const [w, ids] of groups) {
    ids.forEach((id, i) => {
      pos[id] = { x: 190 + (w - 1) * 310, y: 36 + i * 112 };
    });
  }
  pos[START] = { x: 24, y: 64 };
  pos[END] = { x: 190 + Math.max(maxWave, 0) * 310, y: 64 };
  return pos;
}

export function RequirementDagView({ requirementId, onBack }: Props) {
  const [detail, setDetail] = useState<RequirementDagDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draftCards, setDraftCards] = useState<string[]>([]);
  const [draftEdges, setDraftEdges] = useState<ReqDagEdge[]>([]);
  const [validation, setValidation] = useState<RequirementDagValidation | null>(null);
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const [rfNodes, setRfNodes] = useState<Node[]>([]);
  const rfRef = useRef<ReactFlowInstance | null>(null);
  const layoutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [drawerCardId, setDrawerCardId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<BoardSnapshot | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [agentRoles, setAgentRoles] = useState<AgentRole[]>([]);
  const [cardAssignments, setCardAssignments] = useState<Record<string, AgentRoleAssignment>>({});
  const [assignBusyId, setAssignBusyId] = useState<string | null>(null);
  // DAG execution settings (start mode / schedule / whole-DAG token quota) edited as part of the draft
  const [draftStartMode, setDraftStartMode] = useState<DagStartMode>('manual');
  const [draftSchedule, setDraftSchedule] = useState('');
  const [draftTokenQuota, setDraftTokenQuota] = useState('0');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsMode, setSettingsMode] = useState<DagStartMode>('manual');
  const [settingsSchedule, setSettingsSchedule] = useState('');
  const [settingsQuota, setSettingsQuota] = useState('0');
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [cardQuery, setCardQuery] = useState('');

  const startId = detail?.startId ?? START;
  const endId = detail?.endId ?? END;

  const savedSig = useMemo(() => (detail ? docSig(detail.dag.cards, detail.dag.edges) : ''), [detail]);
  const draftSig = useMemo(() => docSig(draftCards, draftEdges), [draftCards, draftEdges]);
  const savedSettingsSig = detail ? settingsSignature(detail.dag.startMode, detail.dag.schedule, detail.dag.tokenQuota) : '';
  const draftSettingsSig = settingsSignature(draftStartMode, draftSchedule, draftTokenQuota);
  const dirty = !!detail && (draftSig !== savedSig || draftSettingsSig !== savedSettingsSig);

  const sideCards = detail?.cards ?? [];
  const filteredSideCards = (() => {
    const q = cardQuery.trim().toLowerCase();
    if (!q) return sideCards;
    return sideCards.filter((c) =>
      [c.id, c.title, c.type, c.size, c.risk, c.status].join('\n').toLowerCase().includes(q),
    );
  })();
  const sidePager = usePagination(filteredSideCards.length, `${requirementId}|${cardQuery.trim()}`, 10);
  const pagedSideCards = filteredSideCards.slice(sidePager.start, sidePager.end);

  const loadSnapshot = useCallback(async (projectId: string) => {
    try {
      const s = await fetchSnapshot(projectApiBase(projectId));
      setSnapshot(s);
      return s;
    } catch {
      return null;
    }
  }, []);

  // initial load: fetch requirement DAG (first open auto-creates default START → cards → END chain)
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError(null);
    setDetail(null);
    setMessage(null);
    setSelectedEdgeId(null);
    setDrawerCardId(null);
    setPositions({});
    positionsRef.current = {};
    setSnapshot(null);
    setDraftStartMode('manual');
    setDraftSchedule('');
    setDraftTokenQuota('0');
    setSettingsOpen(false);
    setSettingsError(null);
    (async () => {
      try {
        const d = await fetchRequirementDag(requirementId);
        if (!alive) return;
        setDetail(d);
        setDraftCards(d.dag.cards);
        setDraftEdges(d.dag.edges.map((e) => ({ ...e })));
        setDraftStartMode(d.dag.startMode ?? 'manual');
        setDraftSchedule(d.dag.schedule ?? '');
        setDraftTokenQuota(String(d.dag.tokenQuota ?? 0));
        setValidation(d.validation);
        const layout = await fetchRequirementDagLayout(requirementId).catch(() => null);
        if (alive && layout?.positions) setPositions(layout.positions);
        if (alive && d.initialized) {
          setMessage({
            kind: 'info',
            text: d.dag.cards.length
              ? `已按需求下的任务卡生成默认 DAG（开始 → ${d.dag.cards.join(' → ')} → 结束），可拖拽卡片、修改连线或设置失败策略后保存。`
              : '已生成默认 DAG（开始 → 结束）；把左侧任务卡拖入画布即可开始编排。',
          });
        }
      } catch (e: any) {
        if (alive) setLoadError(e?.message ?? String(e));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [requirementId]);

  useEffect(() => {
    if (detail?.project) void loadSnapshot(detail.project);
  }, [detail?.project, loadSnapshot]);

  const loadRoleAssignments = useCallback(async (projectId: string) => {
    try {
      const [r, a] = await Promise.all([fetchAgentRoles(), fetchAgentAssignments(projectId)]);
      setAgentRoles(r.roles);
      const map: Record<string, AgentRoleAssignment> = {};
      for (const c of a.cards) map[c.id] = c;
      setCardAssignments(map);
    } catch {
      // role config is optional for the DAG editor
    }
  }, []);
  useEffect(() => {
    if (detail?.project) void loadRoleAssignments(detail.project);
  }, [detail?.project, loadRoleAssignments]);

  const changeCardRole = async (cardId: string, value: string) => {
    if (!detail || assignBusyId) return;
    setAssignBusyId(cardId);
    try {
      const res = await setCardAgentRole(detail.project, cardId, value === 'auto' ? null : value);
      if (res.status === 200 && res.body?.ok) {
        const a: AgentRoleAssignment = res.body.assignment;
        setCardAssignments((prev) => ({ ...prev, [cardId]: a }));
        setMessage({
          kind: 'info',
          text: `任务卡 ${cardId} 的 Agent 角色：${a.source === 'manual' ? `手动指定为「${a.resolvedRoleName}」` : `自动解析为「${a.resolvedRoleName}」`} · 模型 ${a.model ?? '—'}${a.tokenQuota ? ` · 额度 ${a.tokenQuota.toLocaleString()} tokens` : ''}`,
        });
      } else {
        setMessage({ kind: 'err', text: res.body?.error ?? `设置 Agent 角色失败（HTTP ${res.status}）` });
      }
    } catch (e: any) {
      setMessage({ kind: 'err', text: `设置 Agent 角色失败：${e?.message ?? e}` });
    } finally {
      setAssignBusyId(null);
    }
  };

  // debounced live validation of the draft
  useEffect(() => {
    if (!detail) return;
    if (!dirty) {
      setValidation(detail.validation);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      validateRequirementDag(requirementId, {
        cards: draftCards,
        edges: draftEdges.map(({ from, to, onFailure }) => ({ from, to, onFailure })),
      })
        .then((v) => {
          if (alive) setValidation(v);
        })
        .catch(() => {});
    }, 150);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [detail, dirty, draftCards, draftEdges, requirementId]);

  const persistLayout = useCallback(
    (posMap: Record<string, { x: number; y: number }>) => {
      if (layoutTimer.current) clearTimeout(layoutTimer.current);
      layoutTimer.current = setTimeout(() => {
        saveRequirementDagLayout(requirementId, posMap).catch(() => {});
      }, 500);
    },
    [requirementId],
  );
  useEffect(
    () => () => {
      if (layoutTimer.current) clearTimeout(layoutTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const errorTargets = useMemo(() => {
    const set = new Set<string>();
    for (const i of validation?.issues ?? []) {
      if (i.level === 'error' && i.target) set.add(i.target);
    }
    return set;
  }, [validation]);

  const fallbackPositions = useMemo(() => computeFallbackPositions(draftCards, validation), [draftCards, validation]);
  const effectivePositions = useMemo(() => {
    const out: Record<string, { x: number; y: number }> = { ...fallbackPositions };
    const valid = new Set<string>([startId, endId, ...draftCards]);
    for (const [id, p] of Object.entries(positions)) {
      if (valid.has(id) && p && typeof p.x === 'number' && typeof p.y === 'number') out[id] = p;
    }
    return out;
  }, [fallbackPositions, positions, draftCards, startId, endId]);

  // rebuild React Flow nodes when data / layout changes
  useEffect(() => {
    if (!detail) {
      setRfNodes([]);
      return;
    }
    const cardMap = new Map(detail.cards.map((c) => [c.id, c]));
    const nodes: Node[] = [];
    nodes.push({
      id: startId,
      type: 'start',
      position: effectivePositions[startId] ?? { x: 24, y: 64 },
      data: { label: '开始' },
      draggable: false,
      selectable: false,
      deletable: false,
      connectable: true,
    });
    for (const id of draftCards) {
      const c = cardMap.get(id);
      nodes.push({
        id,
        type: 'task',
        position: effectivePositions[id] ?? { x: 190, y: 36 },
        className: errorTargets.has(id) ? 'req-dag-flow-node req-dag-flow-node-error' : 'req-dag-flow-node',
        data: {
          cardId: id,
          title: c?.title ?? id,
          type: c?.type ?? 'feature',
          size: c?.size ?? 'M',
          status: c?.status ?? 'backlog',
          risk: c?.risk ?? 'low',
        },
        draggable: true,
        selectable: true,
        deletable: true,
      });
    }
    nodes.push({
      id: endId,
      type: 'end',
      position: effectivePositions[endId] ?? { x: 190, y: 64 },
      data: { label: '结束' },
      draggable: false,
      selectable: false,
      deletable: false,
      connectable: true,
    });
    setRfNodes(nodes);
  }, [detail, draftCards, effectivePositions, startId, endId, errorTargets]);

  const rfEdges: Edge[] = useMemo(() => {
    return draftEdges.map((e) => {
      const isTaskEdge = e.from !== startId && e.to !== endId;
      const selected = e.id === selectedEdgeId;
      const color = isTaskEdge ? (e.onFailure === 'retry' ? '#f5b942' : e.onFailure === 'continue' ? '#4fb477' : '#8b93a7') : '#5b6478';
      const edge = {
        id: e.id,
        source: e.from,
        target: e.to,
        sourceHandle: 'out',
        targetHandle: 'in',
        type: 'smoothstep',
        className: `req-dag-edge ${isTaskEdge ? `policy-${e.onFailure}` : 'edge-terminal'} ${selected ? 'req-dag-edge-selected' : ''}`,
        selected,
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color },
        style: { stroke: color, strokeWidth: selected ? 3 : 2 },
        ...(isTaskEdge
          ? {
              label: POLICY_SHORT[e.onFailure],
              labelStyle: { fill: color, fontSize: 11, fontWeight: 700 },
              labelBgStyle: { fill: '#141924', stroke: color },
              labelBgPadding: [6, 3],
              labelBgBorderRadius: 4,
            }
          : {}),
        animated: isTaskEdge && e.onFailure === 'retry',
      } as unknown as Edge;
      return edge;
    });
  }, [draftEdges, selectedEdgeId, startId, endId]);

  const nodeName = (id: string): string => {
    if (id === startId) return '开始';
    if (id === endId) return '结束';
    return id;
  };

  const persistPosition = (id: string, pos: { x: number; y: number }) => {
    const next = { ...positionsRef.current, [id]: { x: Math.round(pos.x), y: Math.round(pos.y) } };
    positionsRef.current = next;
    setPositions(next);
    persistLayout(next);
  };

  const addCardToCanvas = (id: string, dropPos?: { x: number; y: number }) => {
    if (!detail) return;
    if (draftCards.includes(id)) {
      setMessage({ kind: 'info', text: `卡片 ${id} 已在画布中` });
      return;
    }
    if (!detail.cards.some((c) => c.id === id)) return;
    const nextCards = [...draftCards, id];
    const intoEnd = draftEdges.filter((e) => e.to === endId);
    let nextEdges = draftEdges;
    let chained = '';
    if (intoEnd.length === 1) {
      const tailEdge = intoEnd[0];
      const tail = tailEdge.from;
      const rest = draftEdges.filter((e) => e.id !== tailEdge.id);
      nextEdges = [...rest, mkEdge(tail, id, 'stop'), mkEdge(id, endId, 'stop')];
      chained = `（已自动串入 ${tail === startId ? '开始' : tail} → ${id} → 结束）`;
    } else if (intoEnd.length === 0) {
      nextEdges = [...draftEdges, mkEdge(id, endId, 'stop')];
      chained = `（已自动连接 ${id} → 结束）`;
    }
    setDraftCards(nextCards);
    setDraftEdges(nextEdges);
    setSelectedEdgeId(null);
    if (dropPos) persistPosition(id, dropPos);
    setMessage({ kind: 'info', text: `已把 ${id} 加入画布${chained}` });
  };

  const removeCardsFromCanvas = (ids: string[]) => {
    if (!ids.length) return;
    const set = new Set(ids);
    setDraftCards((prev) => prev.filter((id) => !set.has(id)));
    setDraftEdges((prev) => prev.filter((e) => !set.has(e.from) && !set.has(e.to)));
    if (selectedEdgeId) {
      const e = draftEdges.find((x) => x.id === selectedEdgeId);
      if (e && (set.has(e.from) || set.has(e.to))) setSelectedEdgeId(null);
    }
    setMessage({ kind: 'info', text: `已从画布移除：${ids.join('、')}` });
  };

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      setRfNodes((nds) => applyNodeChanges(changes, nds));
      for (const ch of changes) {
        if (ch.type === 'position' && ch.position && ch.dragging === false) {
          const next = { ...positionsRef.current, [ch.id]: { x: Math.round(ch.position.x), y: Math.round(ch.position.y) } };
          positionsRef.current = next;
          setPositions(next);
          persistLayout(next);
        }
      }
    },
    [persistLayout],
  );

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    for (const ch of changes) {
      if (ch.type === 'select' && ch.selected) setSelectedEdgeId(ch.id);
    }
  }, []);

  const onNodesDelete = useCallback(
    (deleted: Node[]) => {
      const ids = deleted.map((n) => n.id).filter((id) => id !== startId && id !== endId && draftCards.includes(id));
      if (!ids.length) return;
      const set = new Set(ids);
      setDraftCards((prev) => prev.filter((id) => !set.has(id)));
      setDraftEdges((prev) => prev.filter((e) => !set.has(e.from) && !set.has(e.to)));
      setSelectedEdgeId((prev) => {
        if (!prev) return prev;
        const e = draftEdges.find((x) => x.id === prev);
        return e && (set.has(e.from) || set.has(e.to)) ? null : prev;
      });
      setMessage({ kind: 'info', text: `已从画布移除：${ids.join('、')}` });
    },
    [draftCards, draftEdges, startId, endId],
  );

  const onEdgesDelete = useCallback((deleted: Edge[]) => {
    const ids = new Set(deleted.map((e) => e.id));
    if (!ids.size) return;
    setDraftEdges((prev) => prev.filter((e) => !ids.has(e.id)));
    setSelectedEdgeId((prev) => (prev && ids.has(prev) ? null : prev));
    setMessage({ kind: 'info', text: '已删除连线（保存后生效）' });
  }, []);

  const onConnect = (conn: Connection) => {
    const { source, target } = conn;
    if (!source || !target) return;
    if (source === endId) {
      setMessage({ kind: 'err', text: '不能从「结束」节点连线出去' });
      return;
    }
    if (target === startId) {
      setMessage({ kind: 'err', text: '不能连线到「开始」节点' });
      return;
    }
    if (source === target) {
      setMessage({ kind: 'err', text: '不能把节点连接到自身' });
      return;
    }
    if (draftEdges.some((e) => e.from === source && e.to === target)) {
      setMessage({ kind: 'err', text: '这两个节点之间已有连线' });
      return;
    }
    const ne = mkEdge(source, target, 'stop');
    setDraftEdges([...draftEdges, ne]);
    setSelectedEdgeId(ne.id);
    setDrawerCardId(null);
    setMessage({ kind: 'info', text: `已连线 ${nodeName(source)} → ${nodeName(target)}；可在左侧设置上级失败后的处理策略` });
  };

  const updateEdgePolicy = (edgeId: string, policy: EdgeFailurePolicy) => {
    setDraftEdges((prev) => prev.map((e) => (e.id === edgeId ? { ...e, onFailure: policy } : e)));
    setMessage({ kind: 'info', text: `失败策略已改为「${POLICY_LABEL[policy]}」（保存后生效）` });
  };

  const removeEdge = (edgeId: string) => {
    const e = draftEdges.find((x) => x.id === edgeId);
    setDraftEdges((prev) => prev.filter((x) => x.id !== edgeId));
    setSelectedEdgeId(null);
    setMessage({ kind: 'info', text: e ? `已删除连线 ${nodeName(e.from)} → ${nodeName(e.to)}` : '已删除连线' });
  };

  const openCard = async (cardId: string) => {
    setSelectedEdgeId(null);
    setDrawerCardId(cardId);
    if (detail && (!snapshot || !snapshot.cards.some((c) => c.id === cardId))) {
      await loadSnapshot(detail.project);
    }
  };

  const discard = () => {
    if (!detail) return;
    setDraftCards(detail.dag.cards);
    setDraftEdges(detail.dag.edges.map((e) => ({ ...e })));
    setDraftStartMode(detail.dag.startMode ?? 'manual');
    setDraftSchedule(detail.dag.schedule ?? '');
    setDraftTokenQuota(String(detail.dag.tokenQuota ?? 0));
    setValidation(detail.validation);
    setSelectedEdgeId(null);
    setMessage(null);
  };

  const openSettings = () => {
    setSettingsMode(draftStartMode);
    setSettingsSchedule(draftSchedule);
    setSettingsQuota(draftTokenQuota);
    setSettingsError(null);
    setSettingsOpen(true);
  };

  const applySettings = () => {
    const v = validateSettingsLocal(settingsMode, settingsSchedule, settingsQuota);
    if (!v.ok) {
      setSettingsError(v.error);
      return;
    }
    setDraftStartMode(settingsMode);
    setDraftSchedule(v.schedule);
    setDraftTokenQuota(String(v.tokenQuota));
    setSettingsOpen(false);
    setSettingsError(null);
    setMessage({
      kind: 'info',
      text: `已更新启动与限额设置（${settingsMode === 'scheduled' ? `定时启动 ${v.schedule}` : '手动启动'} · 整条 Token 限额 ${v.tokenQuota > 0 ? fmtNumber(v.tokenQuota) : '不限额'}），点击「保存」生效`,
    });
  };

  const doSave = async () => {
    if (!detail || !validation?.ok || saving || !dirty) return;
    const settingsCheck = validateSettingsLocal(draftStartMode, draftSchedule, draftTokenQuota);
    if (!settingsCheck.ok) {
      setMessage({ kind: 'err', text: `${settingsCheck.error ?? '启动与限额设置非法'}（点击「⚙ 启动与限额」修改）` });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const res = await saveRequirementDag(requirementId, {
        cards: draftCards,
        edges: draftEdges.map(({ from, to, onFailure }) => ({ from, to, onFailure })),
        startMode: draftStartMode,
        schedule: settingsCheck.schedule,
        tokenQuota: settingsCheck.tokenQuota,
      });
      setSaving(false);
      if (res.status === 200 && res.body?.ok && res.body.detail) {
        const d = res.body.detail as RequirementDagDetail;
        setDetail(d);
        setDraftCards(d.dag.cards);
        setDraftEdges(d.dag.edges.map((e) => ({ ...e })));
        setDraftStartMode(d.dag.startMode ?? 'manual');
        setDraftSchedule(d.dag.schedule ?? '');
        setDraftTokenQuota(String(d.dag.tokenQuota ?? 0));
        setValidation(d.validation);
        const modeText = d.dag.startMode === 'scheduled' ? `定时启动 ${d.dag.schedule}` : '手动启动';
        const quotaText = d.dag.tokenQuota > 0 ? `整条 Token 限额 ${fmtNumber(d.dag.tokenQuota)}` : '整条 Token 不限额';
        setMessage({
          kind: 'ok',
          text: `已保存需求 DAG：${d.dag.cards.length} 张任务卡 · ${d.dag.edges.length} 条连线 · ${modeText} · ${quotaText} → ${d.dagPath}`,
        });
        void loadSnapshot(d.project);
      } else if (res.status === 422) {
        const issues: BoardIssue[] = res.body?.issues ?? [];
        const settingsIssue = issues.some((i) => i.rule === 'SCHEDULE' || i.rule === 'QUOTA');
        if (settingsIssue) {
          setMessage({
            kind: 'err',
            text: `启动与限额设置校验未通过：${issues.filter((i) => i.rule === 'SCHEDULE' || i.rule === 'QUOTA').map((i) => i.message).join('；')}`,
          });
        } else {
          setValidation((prev) => ({
            ok: false,
            issues,
            waves: prev?.waves ?? [],
            levels: prev?.levels ?? {},
            criticalPath: prev?.criticalPath ?? [],
          }));
          setMessage({ kind: 'err', text: res.body?.error ?? '保存被拒绝（422）：需求 DAG 校验未通过' });
        }
      } else {
        setMessage({ kind: 'err', text: res.body?.error ?? `保存失败（HTTP ${res.status}）` });
      }
    } catch (e: any) {
      setSaving(false);
      setMessage({ kind: 'err', text: `保存失败：${e?.message ?? e}` });
    }
  };

  const onDragOverCanvas = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const onDropCanvas = (e: React.DragEvent) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('application/x-gatelane-card') || e.dataTransfer.getData('text/plain');
    setDraggingId(null);
    if (!id || !detail?.cards.some((c) => c.id === id)) return;
    let pos: { x: number; y: number } | undefined;
    try {
      const inst = rfRef.current;
      if (inst && typeof (inst as any).screenToFlowPosition === 'function') {
        pos = (inst as any).screenToFlowPosition({ x: e.clientX, y: e.clientY });
      }
    } catch {
      pos = undefined;
    }
    addCardToCanvas(id, pos);
  };

  // ---------------- render ----------------

  if (loading) {
    return (
      <div className="app project-view req-dag-page">
        <div className="project-backbar">
          <button className="btn btn-sm" onClick={onBack}>
            ← 返回需求详情
          </button>
          <span className="muted">需求：{requirementId}</span>
          <span className="req-dag-toolbar-right">
            <ThemeToggle />
          </span>
        </div>
        <div className="loading">正在读取需求 DAG…</div>
      </div>
    );
  }
  if (loadError || !detail) {
    return (
      <div className="app project-view req-dag-page">
        <div className="project-backbar">
          <button className="btn btn-sm" onClick={onBack}>
            ← 返回需求详情
          </button>
          <span className="muted">需求：{requirementId}</span>
          <span className="req-dag-toolbar-right">
            <ThemeToggle />
          </span>
        </div>
        <div className="empty-state">
          <div>读取需求 DAG 失败：{loadError ?? '未知错误'}</div>
          <button className="btn" onClick={onBack}>
            返回需求详情
          </button>
        </div>
      </div>
    );
  }

  const errorCount = (validation?.issues ?? []).filter((i) => i.level === 'error').length;
  const quotaNum = Number(draftTokenQuota === '' ? '0' : draftTokenQuota);
  const draftQuota = Number.isFinite(quotaNum) && quotaNum > 0 ? Math.floor(quotaNum) : 0;
  const tokenUsed = detail.tokenUsage?.used ?? 0;
  const tokenUsedPctRaw = draftQuota > 0 ? Math.round((tokenUsed / draftQuota) * 100) : 0;
  const tokenQuotaBarPct = Math.min(100, Math.max(0, tokenUsedPctRaw));
  const tokenRemaining = draftQuota > 0 ? Math.max(0, draftQuota - tokenUsed) : null;
  const selectedEdge = selectedEdgeId ? draftEdges.find((e) => e.id === selectedEdgeId) ?? null : null;
  const drawerCard = drawerCardId && snapshot ? snapshot.cards.find((c) => c.id === drawerCardId) ?? null : null;
  const nodeLabel = (id: string): string => {
    if (id === startId) return '▶ 开始';
    if (id === endId) return '■ 结束';
    const c = detail.cards.find((x) => x.id === id);
    return c ? `${c.id} · ${c.title}` : id;
  };

  return (
    <div className="app project-view req-dag-page">
      <div className="project-backbar">
        <button className="btn btn-sm" onClick={onBack}>
          ← 返回需求详情
        </button>
        <span className="req-id">{detail.requirementId}</span>
        <b className="req-dag-title">{detail.requirementTitle}</b>
        <span className="folder-chip">📁 {detail.projectFolder}</span>
        <span className="muted">需求 DAG：{detail.dagPath}</span>
        <span className="req-dag-toolbar-right">
          <span className={`draft-pill ${dirty ? 'draft-dirty' : ''}`}>{dirty ? '有未保存改动' : '无未保存改动'}</span>
          <span className={`valid-pill ${validation ? (validation.ok ? 'valid-ok' : 'valid-bad') : ''}`}>
            {validation ? (validation.ok ? '✓ 校验通过' : `✗ ${errorCount} 个阻断`) : '—'}
          </span>
          <button className="btn btn-primary btn-sm" onClick={doSave} disabled={!dirty || saving || !validation?.ok}>
            {saving ? '保存中…' : '保存'}
          </button>
          <button className="btn btn-sm" onClick={discard} disabled={!dirty || saving}>
            放弃
          </button>
          <ThemeToggle />
        </span>
      </div>

      {message ? <div className={`req-dag-msg req-dag-msg-${message.kind}`}>{message.text}</div> : null}

      <div className="req-dag-settings-bar">
        <div className="req-dag-settings-main">
          <span className={`dag-mode-chip ${draftStartMode === 'scheduled' ? 'dag-mode-scheduled' : 'dag-mode-manual'}`}>
            {draftStartMode === 'scheduled' ? '⏱ 定时启动' : '▶ 手动启动'}
          </span>
          {draftStartMode === 'scheduled' ? (
            <span className="dag-settings-text">
              <code>{draftSchedule.trim() || '（未填写表达式）'}</code>
              {describeScheduleClient(draftSchedule) ? ` · ${describeScheduleClient(draftSchedule)}` : ''}
            </span>
          ) : (
            <span className="muted dag-settings-text">由人在需求详情页点击「开始执行」启动本 DAG</span>
          )}
          <span className="dag-settings-divider">|</span>
          <span className="dag-settings-text">
            整条 DAG Token 限额：
            {draftQuota > 0 ? (
              <>
                <b>{fmtNumber(tokenUsed)}</b> / {fmtNumber(draftQuota)}
                <span className="muted">
                  （{tokenUsedPctRaw}% · 剩余 {fmtNumber(tokenRemaining ?? 0)}）
                </span>
                <span className="dag-quota-bar" title={`已用 ${fmtNumber(tokenUsed)} / 限额 ${fmtNumber(draftQuota)}`}>
                  <span
                    className={`dag-quota-fill ${tokenUsedPctRaw >= 100 ? 'dag-quota-danger' : tokenUsedPctRaw >= 80 ? 'dag-quota-warn' : ''}`}
                    style={{ width: `${tokenQuotaBarPct}%` }}
                  />
                </span>
              </>
            ) : (
              <span className="muted">不限额（已用 {fmtNumber(tokenUsed)}）</span>
            )}
          </span>
          {detail.scheduleState?.nextRunAt ? (
            <span className="dag-schedule-meta dag-next-run">
              下次定时启动：<b>{fmtClock(detail.scheduleState.nextRunAt)}</b>
            </span>
          ) : null}
          {detail.scheduleState?.lastStatus ? (
            <span
              className={`dag-schedule-meta dag-last-run dag-last-${detail.scheduleState.lastStatus}`}
              title={detail.scheduleState.lastError ?? undefined}
            >
              上次：{LAST_STATUS_LABELS[detail.scheduleState.lastStatus] ?? detail.scheduleState.lastStatus}
              {detail.scheduleState.lastRunAt ? ` ${fmtClock(detail.scheduleState.lastRunAt)}` : ''}
              {detail.scheduleState.lastError ? `（${detail.scheduleState.lastError}）` : ''}
            </span>
          ) : null}
        </div>
        <button className="btn btn-sm" onClick={openSettings}>
          ⚙ 启动与限额
        </button>
      </div>

      <div className="req-dag-body">
        <aside className="req-dag-side">
          {selectedEdge ? (
            <div className="req-dag-edge-panel">
              <div className="req-dag-side-head">
                <b>连线设置</b>
                <button className="btn btn-sm" onClick={() => setSelectedEdgeId(null)}>
                  ← 卡片列表
                </button>
              </div>
              <div className="edge-endpoints">
                <div className="edge-endpoint">
                  <span className="muted">上级任务（失败方）</span>
                  <div>{nodeLabel(selectedEdge.from)}</div>
                </div>
                <div className="edge-arrow">↓ 上级任务失败之后</div>
                <div className="edge-endpoint">
                  <span className="muted">下级任务（受影响方）</span>
                  <div>{nodeLabel(selectedEdge.to)}</div>
                </div>
              </div>
              {selectedEdge.from !== startId && selectedEdge.to !== endId ? (
                <>
                  <div className="muted req-dag-policy-hint">选择上级任务失败后对下级任务的处理方式：</div>
                  {POLICY_ORDER.map((p) => (
                    <label key={p} className={`policy-option ${selectedEdge.onFailure === p ? 'policy-option-active' : ''}`}>
                      <input type="radio" name="req-dag-edge-policy" checked={selectedEdge.onFailure === p} onChange={() => updateEdgePolicy(selectedEdge.id, p)} />
                      <div>
                        <div className="policy-title">{POLICY_LABEL[p]}</div>
                        <div className="muted policy-desc">{POLICY_DESC[p]}</div>
                      </div>
                    </label>
                  ))}
                </>
              ) : (
                <div className="req-msg req-msg-info">开始/结束节点的连线没有失败策略；只有任务卡之间的连线可配置失败处理。</div>
              )}
              <div className="req-actions">
                <button className="btn btn-danger btn-sm" onClick={() => removeEdge(selectedEdge.id)}>
                  删除这条连线
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="req-dag-side-head">
                <b>当前需求的任务卡（{detail.cards.length}）</b>
                <span className="muted">已上画布 {draftCards.length}</span>
              </div>
              <div className="muted req-dag-side-hint">拖拽卡片到右侧画布（或点「＋ 加入」）；点击卡片查看内容；点击画布中的连线可在此设置失败策略。</div>
              {detail.cards.length === 0 ? (
                <div className="muted req-dag-side-empty">当前需求还没有导入任务卡。请先在需求详情页完成拆卡并导入任务卡。</div>
              ) : (
                <>
                <div className="roster-search">
                  <input
                    className="search-input"
                    placeholder="搜索任务卡 ID / 标题 / 类型 / 状态…"
                    aria-label="搜索当前需求任务卡"
                    value={cardQuery}
                    onChange={(e) => setCardQuery(e.target.value)}
                  />
                </div>
                <div className="req-dag-card-list">
                  {pagedSideCards.map((c) => {
                    const onCanvas = draftCards.includes(c.id);
                    return (
                      <div
                        key={c.id}
                        className={`req-dag-card-item ${onCanvas ? 'on-canvas' : ''} ${draggingId === c.id ? 'dragging' : ''}`}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/x-gatelane-card', c.id);
                          e.dataTransfer.setData('text/plain', c.id);
                          e.dataTransfer.effectAllowed = 'copy';
                          setDraggingId(c.id);
                        }}
                        onDragEnd={() => setDraggingId(null)}
                        onClick={() => void openCard(c.id)}
                        title="点击查看任务卡内容；按住拖拽到右侧画布"
                      >
                        <span className="drag-grip" aria-hidden>
                          ⋮⋮
                        </span>
                        <div className="req-dag-card-info">
                          <div className="req-dag-card-title-line">
                            <span className="card-id">{c.id}</span>
                            <span className="req-dag-card-title">{c.title}</span>
                          </div>
                          <div className="req-dag-card-meta">
                            <span className="badge">{c.type}</span>
                            <span className="badge">{c.size}</span>
                            <span className={`badge badge-risk-${c.risk}`}>{c.risk}</span>
                            <span className={`status-chip st-${c.status}`}>{c.status}</span>
                            {onCanvas ? <span className="status-chip st-done">已在画布</span> : null}
                          </div>
                          <div className="req-dag-card-role" onClick={(e) => e.stopPropagation()}>
                            <span className="muted">Agent 角色</span>
                            <select
                              className="role-select-sm"
                              value={cardAssignments[c.id]?.manualRoleId ?? 'auto'}
                              disabled={assignBusyId === c.id}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => void changeCardRole(c.id, e.target.value)}
                              title="DAG 执行时调用哪个角色的 Agent：自动按卡片类型/范围解析，或手动指定"
                            >
                              <option value="auto">自动（{cardAssignments[c.id]?.resolvedRoleName ?? '—'}）</option>
                              {agentRoles.map((r) => (
                                <option key={r.id} value={r.id} disabled={!r.enabled}>
                                  {r.name}（{r.id}
                                  {r.enabled ? '' : ' · 已禁用'}）
                                </option>
                              ))}
                            </select>
                            {cardAssignments[c.id]?.model ? <span className="muted role-model-hint">{cardAssignments[c.id]?.model}</span> : null}
                          </div>
                        </div>
                        <button
                          className="btn btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (onCanvas) removeCardsFromCanvas([c.id]);
                            else addCardToCanvas(c.id);
                          }}
                        >
                          {onCanvas ? '移除' : '＋ 加入'}
                        </button>
                      </div>
                    );
                  })}
                  {filteredSideCards.length === 0 ? <div className="muted req-dag-side-empty">当前搜索条件下没有任务卡。</div> : null}
                </div>
                {filteredSideCards.length > 0 ? <Pagination state={sidePager} unit="张任务卡" className="list-pager roster-pager" /> : null}
                </>
              )}
              <div className="req-dag-side-foot muted">
                默认链：开始 → 任务卡 → 结束；新加入的卡片会自动串到「结束」前，可再自由连线调整。点击任务卡会打开与项目看板一致的卡片详情内容。
              </div>
            </>
          )}
        </aside>

        <div className="req-dag-canvas-area">
          {(validation?.issues?.length ?? 0) > 0 ? <IssueBanner issues={validation?.issues ?? []} /> : null}
          <div className={`req-dag-canvas-wrap ${draggingId ? 'drag-over-ready' : ''}`} onDragOver={onDragOverCanvas} onDrop={onDropCanvas}>
            <ReactFlow
              nodes={rfNodes}
              edges={rfEdges}
              nodeTypes={REQ_NODE_TYPES}
              onInit={(inst) => {
                rfRef.current = inst;
              }}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodesDelete={onNodesDelete}
              onEdgesDelete={onEdgesDelete}
              onNodeClick={(_e, node) => {
                if (node.id === startId || node.id === endId) return;
                void openCard(node.id);
              }}
              onEdgeClick={(_e, edge) => {
                setSelectedEdgeId(edge.id);
              }}
              onPaneClick={() => setSelectedEdgeId(null)}
              deleteKeyCode={['Backspace', 'Delete']}
              fitView
              fitViewOptions={{ padding: 0.2 }}
              proOptions={{ hideAttribution: true }}
            >
              <Background gap={20} />
              <Controls />
            </ReactFlow>
            {draggingId ? (
              <div className="req-dag-drop-hint">松开鼠标，把卡片 {draggingId} 放到画布中</div>
            ) : (
              <div className="req-dag-canvas-hint">
                拖拽左侧任务卡到画布 · 从上游卡片右侧圆点拖到下游卡片左侧连线 · 点击连线设置失败策略 · 点击任务卡查看内容 · Delete 删除选中连线/卡片 · 拖动节点调整布局（自动保存）
              </div>
            )}
          </div>
        </div>

        {drawerCard ? <CardDrawer card={drawerCard} apiBase={projectApiBase(detail.project)} onClose={() => setDrawerCardId(null)} /> : null}
      </div>

      {settingsOpen ? (
        <div className="modal-mask" onClick={() => setSettingsOpen(false)}>
          <div className="modal-card dag-settings-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <b>⚙ 启动与限额</b>
                <span className="muted"> · 配置需求 DAG 的启动方式、定时表达式与整条 DAG Token 限额</span>
              </div>
              <button className="btn-ghost" onClick={() => setSettingsOpen(false)} aria-label="关闭">
                ✕
              </button>
            </div>
            <div className="dag-settings-form">
              <div className="dag-settings-field">
                <div className="dag-settings-label">启动方式</div>
                <div className="dag-mode-options">
                  <label className={`dag-mode-option ${settingsMode === 'manual' ? 'active' : ''}`}>
                    <input
                      type="radio"
                      name="gly-dag-start-mode"
                      checked={settingsMode === 'manual'}
                      onChange={() => {
                        setSettingsMode('manual');
                        setSettingsError(null);
                      }}
                    />
                    <div>
                      <b>手动启动</b>
                      <div className="muted">由人在需求详情页点击「开始执行」时启动本 DAG。</div>
                    </div>
                  </label>
                  <label className={`dag-mode-option ${settingsMode === 'scheduled' ? 'active' : ''}`}>
                    <input
                      type="radio"
                      name="gly-dag-start-mode"
                      checked={settingsMode === 'scheduled'}
                      onChange={() => {
                        setSettingsMode('scheduled');
                        setSettingsError(null);
                      }}
                    />
                    <div>
                      <b>定时启动</b>
                      <div className="muted">看板服务运行期间按表达式自动触发；仅当需求处于「任务拆分」阶段时真正开始执行，否则记为跳过。</div>
                    </div>
                  </label>
                </div>
              </div>
              {settingsMode === 'scheduled' ? (
                <label className="dag-settings-field">
                  <span className="dag-settings-label">定时表达式</span>
                  <input
                    className="text-input"
                    value={settingsSchedule}
                    placeholder={SCHEDULE_PLACEHOLDER}
                    onChange={(e) => {
                      setSettingsSchedule(e.target.value);
                      setSettingsError(null);
                    }}
                  />
                  <span className="muted dag-settings-hint">
                    支持 every 30m（每 30 分钟，1–10080）、every 2h（每 2 小时，1–168）、daily 09:00（每天 09:00，+08:00）、once 2026-12-21 09:00（指定时间一次，+08:00）。
                    {settingsSchedule.trim() ? ` 当前解析：${describeScheduleClient(settingsSchedule) || '无法识别'}` : ''}
                  </span>
                </label>
              ) : null}
              <label className="dag-settings-field">
                <span className="dag-settings-label">整条 DAG Token 限额</span>
                <input
                  className="text-input"
                  type="number"
                  min={0}
                  step={1000}
                  value={settingsQuota}
                  placeholder="0 表示不限额"
                  onChange={(e) => {
                    setSettingsQuota(e.target.value);
                    setSettingsError(null);
                  }}
                />
                <span className="muted dag-settings-hint">
                  0 表示不限额；大于 0 时，按该需求下所有任务卡 Agent 上报的 Token 用量累计校验，超额会拒绝新的上报（角色 Token 额度仍同时生效）。当前已用 {fmtNumber(detail.tokenUsage?.used ?? 0)} tokens。
                </span>
              </label>
              {settingsError ? <div className="modal-error">✗ {settingsError}</div> : null}
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={() => setSettingsOpen(false)}>
                取消
              </button>
              <button className="btn btn-primary" onClick={applySettings}>
                应用到草稿（点「保存」生效）
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
