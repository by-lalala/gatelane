import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { finding, type RuleFinding } from '../rules/registry';

/** Special node ids in a requirement DAG (start / end). */
export const REQ_DAG_START = '__start__';
export const REQ_DAG_END = '__end__';

/** What happens to downstream cards when an upstream card fails. */
export type EdgeFailurePolicy = 'stop' | 'retry' | 'continue';
export const EDGE_FAILURE_POLICIES: EdgeFailurePolicy[] = ['stop', 'retry', 'continue'];
export const EDGE_FAILURE_POLICY_LABELS: Record<EdgeFailurePolicy, string> = {
  stop: '就此停止',
  retry: '重试上级任务',
  continue: '继续执行下级任务',
};
export const EDGE_FAILURE_POLICY_SHORT: Record<EdgeFailurePolicy, string> = {
  stop: '失败停止',
  retry: '失败重试',
  continue: '失败继续',
};

export interface RequirementDagEdge {
  from: string;
  to: string;
  onFailure: EdgeFailurePolicy;
}

export interface RequirementDag {
  version: 1;
  requirement: string;
  project: string;
  /** Task cards placed on the canvas (order preserved). */
  cards: string[];
  /** All edges, including start → first card and last card → end. */
  edges: RequirementDagEdge[];
  /** Execution start mode: manual (需求页点击开始执行) or scheduled (auto-start on schedule). */
  startMode: 'manual' | 'scheduled';
  /** Schedule expression when startMode = scheduled, e.g. every 30m / daily 09:00 / once 2026-12-21 09:00 */
  schedule: string;
  /** Whole-DAG token quota across all task cards linked to this requirement (0 = unlimited). */
  tokenQuota: number;
  createdAt: string;
  updatedAt: string;
}

export function reqEdgeId(from: string, to: string): string {
  return `${from}->${to}`;
}

export function isPolicy(v: unknown): v is EdgeFailurePolicy {
  return v === 'stop' || v === 'retry' || v === 'continue';
}

/** Deterministic topological order of linked cards (ties by id); cyclic leftovers appended by id. */
export function orderRequirementCards(cards: { id: string; dependsOn: string[] }[]): string[] {
  const ids = cards.map((c) => c.id).sort();
  const set = new Set(ids);
  const deps = new Map<string, Set<string>>();
  for (const c of cards) {
    deps.set(c.id, new Set((c.dependsOn ?? []).filter((d) => set.has(d) && d !== c.id)));
  }
  const out: string[] = [];
  const done = new Set<string>();
  while (out.length < ids.length) {
    const ready = ids.filter((id) => !done.has(id) && [...(deps.get(id) ?? [])].every((d) => done.has(d)));
    if (!ready.length) {
      for (const id of ids) {
        if (!done.has(id)) {
          out.push(id);
          done.add(id);
        }
      }
      break;
    }
    out.push(ready[0]);
    done.add(ready[0]);
  }
  return out;
}

/** Default chain: START → card1 → card2 → … → cardN → END (or START → END when empty). */
export function defaultRequirementDag(input: { requirementId: string; project: string; cardIds: string[]; now: string }): RequirementDag {
  const cards = [...input.cardIds];
  const edges: RequirementDagEdge[] = [];
  if (cards.length === 0) {
    edges.push({ from: REQ_DAG_START, to: REQ_DAG_END, onFailure: 'stop' });
  } else {
    edges.push({ from: REQ_DAG_START, to: cards[0], onFailure: 'stop' });
    for (let i = 0; i < cards.length - 1; i++) {
      edges.push({ from: cards[i], to: cards[i + 1], onFailure: 'stop' });
    }
    edges.push({ from: cards[cards.length - 1], to: REQ_DAG_END, onFailure: 'stop' });
  }
  return {
    version: 1,
    requirement: input.requirementId,
    project: input.project,
    cards,
    edges,
    startMode: 'manual',
    schedule: '',
    tokenQuota: 0,
    createdAt: input.now,
    updatedAt: input.now,
  };
}

export function parseRequirementDag(raw: string): { ok: true; dag: RequirementDag } | { ok: false; error: string } {
  let data: any;
  try {
    data = parseYaml(raw);
  } catch (e: any) {
    return { ok: false, error: `YAML 解析失败：${e?.message ?? String(e)}` };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: '需求 DAG 文件内容必须是 YAML 对象' };
  }
  const requirement = String(data.requirement ?? '').trim();
  const project = String(data.project ?? '').trim();
  const cards: string[] = [];
  if (Array.isArray(data.cards)) {
    for (const x of data.cards) {
      const s = typeof x === 'string' ? x.trim() : '';
      if (s && !cards.includes(s)) cards.push(s);
    }
  }
  const edges: RequirementDagEdge[] = [];
  const seen = new Set<string>();
  if (Array.isArray(data.edges)) {
    for (const e of data.edges) {
      if (!e || typeof e !== 'object') continue;
      const from = String((e as any).from ?? '').trim();
      const to = String((e as any).to ?? '').trim();
      if (!from || !to) continue;
      const rawPolicy = (e as any).on_failure ?? (e as any).onFailure ?? 'stop';
      const policy: EdgeFailurePolicy = isPolicy(rawPolicy) ? rawPolicy : 'stop';
      const key = reqEdgeId(from, to);
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from, to, onFailure: policy });
    }
  }
  const createdAt = String(data.created_at ?? data.createdAt ?? '');
  const updatedAt = String(data.updated_at ?? data.updatedAt ?? createdAt);
  const rawStart = data.start_mode ?? data.startMode ?? 'manual';
  const startMode: 'manual' | 'scheduled' = rawStart === 'scheduled' ? 'scheduled' : 'manual';
  const schedule = typeof data.schedule === 'string' ? data.schedule.trim() : '';
  const rawQuota = data.token_quota ?? data.tokenQuota ?? 0;
  const quotaNum = Number(rawQuota);
  const tokenQuota = Number.isFinite(quotaNum) && quotaNum >= 0 ? Math.floor(quotaNum) : 0;
  return {
    ok: true,
    dag: {
      version: 1,
      requirement,
      project,
      cards,
      edges,
      startMode,
      schedule,
      tokenQuota,
      createdAt,
      updatedAt,
    },
  };
}

export function serializeRequirementDag(dag: RequirementDag): string {
  return stringifyYaml({
    version: 1,
    requirement: dag.requirement,
    project: dag.project,
    cards: dag.cards,
    edges: dag.edges.map((e) => ({ from: e.from, to: e.to, on_failure: e.onFailure })),
    start_mode: dag.startMode,
    schedule: dag.schedule,
    token_quota: dag.tokenQuota,
    created_at: dag.createdAt,
    updated_at: dag.updatedAt,
  });
}

export interface NormalizedRequirementDagDraft {
  ok: boolean;
  cards: string[];
  edges: RequirementDagEdge[];
  issues: RuleFinding[];
}

/**
 * Pure structural validation/normalization of a requirement DAG draft.
 * Checks: cards belong to the requirement's linked cards; edges refer to known nodes;
 * START cannot be a target; END cannot be a source; no self loops/duplicates; valid policies.
 * (Cycle detection runs separately via buildDag.)
 */
export function normalizeRequirementDagDraft(input: { cards: unknown; edges: unknown }, allowedCardIds: string[]): NormalizedRequirementDagDraft {
  const issues: RuleFinding[] = [];
  const allowed = new Set(allowedCardIds);
  const cards: string[] = [];
  if (Array.isArray(input.cards)) {
    for (const x of input.cards) {
      const s = typeof x === 'string' ? x.trim() : '';
      if (!s) continue;
      if (cards.includes(s)) {
        issues.push(finding('C006', 'error', `画布卡片 ${s} 重复出现`, { target: s, hint: '每张卡只能放入画布一次' }));
        continue;
      }
      if (!allowed.has(s)) {
        issues.push(finding('C006', 'error', `卡片 ${s} 不属于当前需求或不存在`, { target: s, hint: '只能把当前需求下的任务卡加入该 DAG' }));
        continue;
      }
      cards.push(s);
    }
  } else {
    issues.push(finding('C006', 'error', 'cards 必须是卡片 ID 数组'));
  }
  const cardSet = new Set(cards);
  const nodeSet = new Set<string>([...cards, REQ_DAG_START, REQ_DAG_END]);
  const edges: RequirementDagEdge[] = [];
  const seen = new Set<string>();
  if (Array.isArray(input.edges)) {
    for (const raw of input.edges) {
      if (!raw || typeof raw !== 'object') {
        issues.push(finding('C006', 'error', '连线格式非法（需要 { from, to, onFailure }）'));
        continue;
      }
      const e = raw as any;
      const from = String(e.from ?? '').trim();
      const to = String(e.to ?? '').trim();
      const onFailure = e.onFailure === undefined ? 'stop' : e.onFailure;
      if (!nodeSet.has(from) || !nodeSet.has(to)) {
        issues.push(finding('C006', 'error', `连线 ${from || '(空)'} → ${to || '(空)'} 引用了不在画布中的节点`, { target: from || to }));
        continue;
      }
      if (!isPolicy(onFailure)) {
        issues.push(finding('C006', 'error', `连线 ${from} → ${to} 的失败策略非法：${String(onFailure)}`, { hint: '可选 stop / retry / continue' }));
        continue;
      }
      if (from === to) {
        issues.push(finding('C006', 'error', `节点 ${from} 不能连接到自身`, { target: from }));
        continue;
      }
      if (to === REQ_DAG_START) {
        issues.push(finding('C006', 'error', '不能连线到「开始」节点', { target: REQ_DAG_START }));
        continue;
      }
      if (from === REQ_DAG_END) {
        issues.push(finding('C006', 'error', '不能从「结束」节点连线出去', { target: REQ_DAG_END }));
        continue;
      }
      const key = reqEdgeId(from, to);
      if (seen.has(key)) {
        issues.push(finding('C006', 'error', `连线 ${from} → ${to} 重复`, { target: from }));
        continue;
      }
      seen.add(key);
      edges.push({ from, to, onFailure });
    }
  } else {
    issues.push(finding('C006', 'error', 'edges 必须是连线数组'));
  }
  const ok = !issues.some((i) => i.level === 'error');
  return { ok, cards, edges, issues };
}

/** depends_on map among task cards derived from DAG edges (start/end ignored). */
export function taskDepsFromEdges(cards: string[], edges: RequirementDagEdge[]): Record<string, string[]> {
  const set = new Set(cards);
  const out: Record<string, string[]> = {};
  for (const c of cards) out[c] = [];
  for (const e of edges) {
    if (set.has(e.from) && set.has(e.to) && !out[e.to].includes(e.from)) out[e.to].push(e.from);
  }
  return out;
}

export function edgePolicyOf(edges: RequirementDagEdge[], from: string, to: string): EdgeFailurePolicy {
  return edges.find((e) => e.from === from && e.to === to)?.onFailure ?? 'stop';
}

export function isValidReqDagNode(id: string, cards: string[]): boolean {
  return id === REQ_DAG_START || id === REQ_DAG_END || cards.includes(id);
}
