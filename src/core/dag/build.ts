import type { DagConflict, DagInputCard, DagModel, DagWave } from '../model/dag';
import type { Config } from '../config/schema';
import { finding, type RuleFinding } from '../rules/registry';
import { runDagRules, type DagRuleContext } from '../rules/dag/rules';
import type { ContractRegistryEntry } from '../rules/dag/registry';
import { findScopeConflict } from './conflict';
import { entryTouchesPattern } from '../../adapters/fs/glob';

export interface DagBuildOptions {
  contractRegistry?: ContractRegistryEntry[];
}

function findCycle(cyclic: string[], dependents: Map<string, string[]>): string[] {
  const set = new Set(cyclic);
  const color = new Map<string, number>(); // 0 white 1 gray 2 black
  const stack: string[] = [];
  let found: string[] = [];

  const dfs = (u: string): boolean => {
    color.set(u, 1);
    stack.push(u);
    const next = [...(dependents.get(u) ?? [])].filter((v) => set.has(v)).sort();
    for (const v of next) {
      const c = color.get(v) ?? 0;
      if (c === 1) {
        const idx = stack.indexOf(v);
        found = [...stack.slice(idx), v];
        return true;
      }
      if (c === 0 && dfs(v)) return true;
    }
    stack.pop();
    color.set(u, 2);
    return false;
  };

  for (const id of [...cyclic].sort()) {
    if ((color.get(id) ?? 0) === 0) {
      if (dfs(id)) break;
    }
  }
  return found;
}

export function buildDag(cards: DagInputCard[], config: Config, opts: DagBuildOptions = {}): DagModel {
  const byId = new Map<string, DagInputCard>();
  for (const c of cards) byId.set(c.id, c);
  const ids = cards.map((c) => c.id).sort();
  const issues: RuleFinding[] = [];

  const depsOf = new Map<string, string[]>();
  const dependents = new Map<string, string[]>();
  for (const id of ids) dependents.set(id, []);
  for (const c of cards) {
    const unique = [...new Set(c.dependsOn)];
    for (const d of unique) {
      if (d === c.id) continue; // self-dependency handled by Kahn (stays cyclic)
      if (!byId.has(d)) {
        issues.push(
          finding('C006', 'error', `卡片 ${c.id} 依赖 ${d} 不存在`, {
            target: c.id,
            hint: '修正 depends_on，或先创建依赖卡',
          }),
        );
      }
    }
    const existing = unique.filter((d) => byId.has(d) || d === c.id);
    depsOf.set(c.id, existing);
    for (const d of existing) {
      if (!dependents.has(d)) dependents.set(d, []);
      dependents.get(d)!.push(c.id);
    }
  }

  // Kahn topological sort with deterministic ordering (sorted queue).
  const indeg = new Map<string, number>();
  for (const id of ids) indeg.set(id, depsOf.get(id)!.length);
  const queue = ids.filter((id) => (indeg.get(id) ?? 0) === 0).sort();
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const dep of [...(dependents.get(id) ?? [])].sort()) {
      const n = (indeg.get(dep) ?? 0) - 1;
      indeg.set(dep, n);
      if (n === 0) {
        queue.push(dep);
        queue.sort();
      }
    }
  }
  const cyclic = ids.filter((id) => !order.includes(id));
  const cyclePath = cyclic.length ? findCycle(cyclic, dependents) : [];

  // Layers
  const levels: Record<string, number> = {};
  for (const id of order) {
    const ds = (depsOf.get(id) ?? []).filter((d) => levels[d] !== undefined);
    levels[id] = ds.length ? 1 + Math.max(...ds.map((d) => levels[d])) : 1;
  }
  for (const id of cyclic) levels[id] = 1;

  const waveMap = new Map<number, string[]>();
  for (const id of ids) {
    const lvl = levels[id] ?? 1;
    if (!waveMap.has(lvl)) waveMap.set(lvl, []);
    waveMap.get(lvl)!.push(id);
  }
  const waves: DagWave[] = [...waveMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([level, cs]) => ({ level, cards: cs.sort() }));

  // Critical path (only meaningful when acyclic)
  let criticalPath: string[] = [];
  let criticalWeight = 0;
  if (cyclePath.length === 0) {
    const dist: Record<string, number> = {};
    const prev: Record<string, string | null> = {};
    for (const id of order) {
      const c = byId.get(id)!;
      const w = config.dag.weights[c.size] ?? 1;
      let best = 0;
      let bestDep: string | null = null;
      for (const d of depsOf.get(id) ?? []) {
        const dv = dist[d] ?? 0;
        if (dv > best || (dv === best && bestDep !== null && d < bestDep)) {
          best = dv;
          bestDep = d;
        }
      }
      dist[id] = w + best;
      prev[id] = bestDep;
    }
    let end: string | null = null;
    for (const id of order) {
      if (end === null || dist[id] > dist[end] || (dist[id] === dist[end] && id < end)) end = id;
    }
    if (end) {
      criticalWeight = dist[end];
      const path: string[] = [];
      let cur: string | null = end;
      while (cur) {
        path.unshift(cur);
        cur = prev[cur] ?? null;
      }
      criticalPath = path;
    }
  }

  // Conflicts per wave
  const conflicts: DagConflict[] = [];
  for (const w of waves) {
    for (let i = 0; i < w.cards.length; i++) {
      for (let j = i + 1; j < w.cards.length; j++) {
        const a = byId.get(w.cards[i])!;
        const b = byId.get(w.cards[j])!;
        const c = findScopeConflict(a, b);
        if (c) conflicts.push(c);
      }
    }
  }

  // Shared file hits
  const sharedHits: Record<string, string[]> = {};
  for (const c of cards) {
    const hits: string[] = [];
    for (const pattern of config.gate.shared_files) {
      if (c.writeScope.some((e) => entryTouchesPattern(e, pattern))) hits.push(pattern);
    }
    if (hits.length) sharedHits[c.id] = hits;
  }

  const ruleCtx: DagRuleContext = {
    cards,
    config,
    levels,
    waves,
    conflicts,
    sharedHits,
    cyclePath,
    contractRegistry: opts.contractRegistry ?? [],
  };
  issues.push(...runDagRules(ruleCtx));

  return {
    waves,
    levels,
    criticalPath,
    criticalWeight,
    parallelGroups: waves.map((w) => [...w.cards]),
    conflicts,
    issues,
    sharedHits,
  };
}
