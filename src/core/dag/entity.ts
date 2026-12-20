import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { Card } from '../model/card';

/**
 * A named DAG entity: a subset of project cards plus the dependency edges among them.
 * Stored per project in `.gatelane/dags/<id>.yaml`. Edges only reference member cards.
 */
export interface DagEntity {
  version: 1;
  id: string;
  name: string;
  description: string;
  cards: string[];
  deps: Record<string, string[]>;
  createdAt: string;
  updatedAt: string;
}

export const DAG_ID_RE = /^dag-\d{4,}$/;

export function nextDagId(existingIds: string[]): string {
  let max = 0;
  for (const id of existingIds) {
    const m = id.match(/^dag-(\d+)$/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `dag-${String(max + 1).padStart(4, '0')}`;
}

function uniqueStrings(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const s = typeof x === 'string' ? x.trim() : '';
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** Keep only edges whose both ends stay within the member set (and drop self loops / duplicates). */
export function pruneDagDeps(memberIds: string[], deps: Record<string, string[]> | undefined): Record<string, string[]> {
  const set = new Set(memberIds);
  const out: Record<string, string[]> = {};
  if (!deps) return out;
  for (const id of memberIds) {
    const list = deps[id];
    if (!Array.isArray(list)) continue;
    const filtered: string[] = [];
    for (const d of list) {
      if (typeof d !== 'string') continue;
      if (d === id || !set.has(d)) continue;
      if (!filtered.includes(d)) filtered.push(d);
    }
    if (filtered.length) out[id] = filtered;
  }
  return out;
}

/** Default DAG edges for a member set: restrict each member's card `depends_on` to the member set. */
export function deriveDagDeps(memberIds: string[], cardDependsOn: Record<string, string[]>): Record<string, string[]> {
  return pruneDagDeps(memberIds, cardDependsOn);
}

/** Member cards with `dependsOn` overlaid from the DAG entity (source of truth for a DAG's edges). */
export function buildEntityDagCards(allCards: Card[], dag: Pick<DagEntity, 'cards' | 'deps'>): Card[] {
  const set = new Set(dag.cards);
  const pruned = pruneDagDeps(dag.cards, dag.deps);
  return allCards.filter((c) => set.has(c.id)).map((c) => ({ ...c, dependsOn: [...(pruned[c.id] ?? [])] }));
}

export function parseDagEntity(raw: string): { ok: true; dag: DagEntity } | { ok: false; error: string } {
  let data: any;
  try {
    data = parseYaml(raw);
  } catch (e: any) {
    return { ok: false, error: `YAML 解析失败：${e?.message ?? String(e)}` };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: 'DAG 文件内容必须是 YAML 对象' };
  }
  const id = String(data.id ?? '').trim();
  if (!DAG_ID_RE.test(id)) {
    return { ok: false, error: `DAG id 非法：${id || '(空)'}（应形如 dag-0001）` };
  }
  const name = String(data.name ?? '').trim() || id;
  const description = String(data.description ?? '').trim();
  const cards = uniqueStrings(data.cards);
  const rawDeps: Record<string, string[]> = {};
  if (data.deps && typeof data.deps === 'object' && !Array.isArray(data.deps)) {
    for (const [k, v] of Object.entries(data.deps)) rawDeps[String(k)] = uniqueStrings(v);
  }
  const deps = pruneDagDeps(cards, rawDeps);
  const createdAt = String(data.created_at ?? data.createdAt ?? '');
  const updatedAt = String(data.updated_at ?? data.updatedAt ?? createdAt);
  return {
    ok: true,
    dag: {
      version: 1,
      id,
      name,
      description,
      cards,
      deps,
      createdAt,
      updatedAt,
    },
  };
}

export function serializeDagEntity(dag: DagEntity): string {
  const deps: Record<string, string[]> = {};
  const pruned = pruneDagDeps(dag.cards, dag.deps);
  for (const id of dag.cards) {
    const list = pruned[id];
    if (list && list.length) deps[id] = [...list];
  }
  return stringifyYaml({
    version: 1,
    id: dag.id,
    name: dag.name,
    description: dag.description,
    cards: dag.cards,
    deps,
    created_at: dag.createdAt,
    updated_at: dag.updatedAt,
  });
}
