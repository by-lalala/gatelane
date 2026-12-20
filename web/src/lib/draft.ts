export interface DraftCard {
  id: string;
  dependsOn: string[];
  locked: boolean;
}

export interface DraftEdge {
  id: string;
  source: string;
  target: string;
  kind: 'saved' | 'draft';
}

/** Effective depends_on map after applying draft overrides. */
export function effectiveDeps(cards: DraftCard[], draft: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const c of cards) {
    out[c.id] = draft[c.id] !== undefined ? [...draft[c.id]] : [...c.dependsOn];
  }
  return out;
}

/** Only the cards whose depends_on differs from the snapshot (what we send to validate/save). */
export function changedDeps(cards: DraftCard[], draft: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const c of cards) {
    const next = draft[c.id];
    if (next === undefined) continue;
    const same = next.length === c.dependsOn.length && next.every((v, i) => v === c.dependsOn[i]);
    if (!same) out[c.id] = [...new Set(next)];
  }
  return out;
}

export function buildEdges(cards: DraftCard[], draft: Record<string, string[]>): DraftEdge[] {
  const deps = effectiveDeps(cards, draft);
  const edges: DraftEdge[] = [];
  const seen = new Set<string>();
  for (const c of cards) {
    const original = new Set(c.dependsOn);
    for (const dep of deps[c.id] ?? []) {
      const id = `${dep}->${c.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      edges.push({ id, source: dep, target: c.id, kind: original.has(dep) ? 'saved' : 'draft' });
    }
  }
  return edges;
}

export interface DraftDiff {
  added: [string, string][];
  removed: [string, string][];
}

export function diffDraft(cards: DraftCard[], draft: Record<string, string[]>): DraftDiff {
  const before = new Set<string>();
  const after = new Set<string>();
  const beforePairs: [string, string][] = [];
  const afterPairs: [string, string][] = [];
  for (const c of cards) {
    for (const d of c.dependsOn) {
      before.add(`${d}->${c.id}`);
      beforePairs.push([d, c.id]);
    }
  }
  const deps = effectiveDeps(cards, draft);
  for (const c of cards) {
    for (const d of deps[c.id] ?? []) {
      after.add(`${d}->${c.id}`);
      afterPairs.push([d, c.id]);
    }
  }
  return {
    added: afterPairs.filter(([a, b]) => !before.has(`${a}->${b}`)),
    removed: beforePairs.filter(([a, b]) => !after.has(`${a}->${b}`)),
  };
}

/** Auto layout per baseline 15.4: x = (wave - 1) * 260, y = index * 140. */
export function autoLayout(waves: { level: number; cards: string[] }[]): Record<string, { x: number; y: number }> {
  const pos: Record<string, { x: number; y: number }> = {};
  for (const w of waves) {
    w.cards.forEach((id, i) => {
      pos[id] = { x: (w.level - 1) * 260, y: i * 140 };
    });
  }
  return pos;
}

/** Saved layout positions win; cards without coordinates fall back to auto layout. */
export function positionsWithFallback(
  waves: { level: number; cards: string[] }[],
  saved: Record<string, { x: number; y: number }>,
): Record<string, { x: number; y: number }> {
  const auto = autoLayout(waves);
  const out: Record<string, { x: number; y: number }> = { ...auto };
  for (const [id, p] of Object.entries(saved)) {
    out[id] = { x: p.x, y: p.y };
  }
  return out;
}

export function addDependency(draft: Record<string, string[]>, cards: DraftCard[], targetId: string, sourceId: string): Record<string, string[]> | null {
  const card = cards.find((c) => c.id === targetId);
  if (!card) return null;
  if (card.locked) return null;
  const base = draft[targetId] !== undefined ? draft[targetId] : card.dependsOn;
  if (base.includes(sourceId)) return draft;
  return { ...draft, [targetId]: [...base, sourceId] };
}

export function removeDependency(draft: Record<string, string[]>, cards: DraftCard[], targetId: string, sourceId: string): Record<string, string[]> | null {
  const card = cards.find((c) => c.id === targetId);
  if (!card) return null;
  if (card.locked) return null;
  const base = draft[targetId] !== undefined ? draft[targetId] : card.dependsOn;
  return { ...draft, [targetId]: base.filter((d) => d !== sourceId) };
}

export function formatDiff(diff: DraftDiff): string {
  return `+${diff.added.length}/-${diff.removed.length}`;
}
