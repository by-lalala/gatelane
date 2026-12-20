import type { Card } from '../model/card';
import { EDITABLE_DEP_STATUSES } from '../model/card';
import type { Config } from '../config/schema';
import type { DagModel } from '../model/dag';
import type { RuleFinding } from '../rules/registry';
import { finding } from '../rules/registry';
import { buildDag } from '../dag/build';
import { toDagCards } from '../dispatch/ready';
import type { ContractRegistryEntry } from '../rules/dag/registry';
import { updateFrontmatterFields } from '../../adapters/fs/frontmatter';
import { sha256Hex } from '../card/parse';

export interface RawCardEntry {
  card: Card;
  raw: string;
  hash: string;
}

export interface EdgeDiff {
  added: [string, string][];
  removed: [string, string][];
}

function existingEdges(cards: Card[]): [string, string][] {
  const out: [string, string][] = [];
  for (const c of cards) {
    for (const d of c.dependsOn) out.push([d, c.id]);
  }
  return out;
}

function draftEdges(cards: Card[], deps: Record<string, string[]>): [string, string][] {
  const out: [string, string][] = [];
  for (const c of cards) {
    const list = deps[c.id] ?? c.dependsOn;
    for (const d of [...new Set(list)]) out.push([d, c.id]);
  }
  return out;
}

export function diffEdges(cards: Card[], deps: Record<string, string[]>): EdgeDiff {
  const key = (e: [string, string]) => `${e[0]}→${e[1]}`;
  const before = new Map(existingEdges(cards).map((e) => [key(e), e]));
  const after = new Map(draftEdges(cards, deps).map((e) => [key(e), e]));
  const added: [string, string][] = [];
  const removed: [string, string][] = [];
  for (const [k, e] of after) if (!before.has(k)) added.push(e);
  for (const [k, e] of before) if (!after.has(k)) removed.push(e);
  return { added, removed };
}

function overlayCards(cards: Card[], deps: Record<string, string[]>): Card[] {
  return cards.map((c) => (deps[c.id] !== undefined ? { ...c, dependsOn: [...deps[c.id]] } : c));
}

export interface DraftValidation {
  ok: boolean;
  model: DagModel;
  added: [string, string][];
  removed: [string, string][];
  issues: RuleFinding[];
}

export function validateDagDraft(
  cards: Card[],
  deps: Record<string, string[]>,
  config: Config,
  contractRegistry: ContractRegistryEntry[] = [],
): DraftValidation {
  const issues: RuleFinding[] = [];
  const known = new Set(cards.map((c) => c.id));
  for (const id of Object.keys(deps)) {
    if (!known.has(id)) {
      issues.push(finding('C006', 'error', `卡片 ${id} 不存在`, { target: id, hint: '刷新快照后重试' }));
    }
  }
  for (const [id, list] of Object.entries(deps)) {
    for (const d of list) {
      if (d === id) {
        issues.push(finding('C006', 'error', `卡片 ${id} 依赖了自身`, { target: id, hint: '移除自依赖' }));
      } else if (!known.has(d)) {
        issues.push(finding('C006', 'error', `卡片 ${id} 依赖 ${d} 不存在`, { target: id, hint: '选择快照中存在的卡作为依赖' }));
      }
    }
  }
  const overlaid = overlayCards(cards, deps);
  const model = buildDag(toDagCards(overlaid), config, { contractRegistry });
  const allIssues = [...issues, ...model.issues];
  const { added, removed } = diffEdges(cards, deps);
  const ok = !allIssues.some((i) => i.level === 'error');
  return { ok, model, added, removed, issues: allIssues };
}

export type SaveStatus = 200 | 400 | 403 | 409 | 422;

export interface SaveDagInput {
  entries: RawCardEntry[];
  baseHashes: Record<string, string>;
  deps: Record<string, string[]>;
  config: Config;
  contractRegistry?: ContractRegistryEntry[];
}

export interface SaveDagResult {
  status: SaveStatus;
  error?: string;
  added: [string, string][];
  removed: [string, string][];
  issues: RuleFinding[];
  /** Cards whose depends_on actually changed; raw is the new full file content. */
  updated: { id: string; filePath: string; raw: string; before: string }[];
  model?: DagModel;
}

export function saveDagEdits(input: SaveDagInput): SaveDagResult {
  const entries = input.entries;
  const cards = entries.map((e) => e.card);
  const byId = new Map(entries.map((e) => [e.card.id, e]));
  const empty = { added: [] as [string, string][], removed: [] as [string, string][], issues: [] as RuleFinding[], updated: [] as SaveDagResult['updated'] };

  if (!input.deps || typeof input.deps !== 'object' || Array.isArray(input.deps)) {
    return { status: 400, error: 'deps 必须是 { cardId: depends_on[] } 对象', ...empty };
  }
  for (const id of Object.keys(input.deps)) {
    if (!byId.has(id)) return { status: 400, error: `卡片不存在：${id}`, ...empty };
    if (!Array.isArray(input.deps[id])) return { status: 400, error: `deps.${id} 必须是字符串数组`, ...empty };
  }
  // optimistic lock
  for (const id of Object.keys(input.deps)) {
    const entry = byId.get(id)!;
    const base = input.baseHashes?.[id];
    if (!base) return { status: 409, error: `缺少卡片 ${id} 的 baseHashes 基线，请刷新后重试`, ...empty };
    const current = sha256Hex(entry.raw);
    if (base !== current || entry.hash !== current) {
      return { status: 409, error: `卡片 ${id} 已被其他操作修改，请刷新后重试`, ...empty };
    }
  }
  // locked cards
  for (const id of Object.keys(input.deps)) {
    const card = byId.get(id)!.card;
    if (!EDITABLE_DEP_STATUSES.includes(card.status)) {
      return { status: 403, error: `卡片 ${id} 已锁定（状态 ${card.status}），依赖不可编辑`, ...empty };
    }
  }
  const validation = validateDagDraft(cards, input.deps, input.config, input.contractRegistry ?? []);
  if (!validation.ok) {
    return {
      status: 422,
      error: '候选 DAG 校验存在 error 级问题，未保存',
      added: validation.added,
      removed: validation.removed,
      issues: validation.issues,
      updated: [],
      model: validation.model,
    };
  }
  const updated: SaveDagResult['updated'] = [];
  for (const [id, list] of Object.entries(input.deps)) {
    const entry = byId.get(id)!;
    const before = entry.card.dependsOn;
    const after = [...new Set(list)];
    const same = before.length === after.length && before.every((v, i) => v === after[i]);
    if (same) continue;
    const raw = updateFrontmatterFields(entry.raw, { depends_on: after });
    updated.push({ id, filePath: entry.card.filePath, raw, before: entry.raw });
  }
  return {
    status: 200,
    added: validation.added,
    removed: validation.removed,
    issues: validation.issues,
    updated,
    model: validation.model,
  };
}

export function formatEdge(e: [string, string]): string {
  return `${e[0]}→${e[1]}`;
}
