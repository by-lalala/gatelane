import { describe, it, expect } from 'vitest';
import {
  buildEdges,
  changedDeps,
  diffDraft,
  autoLayout,
  positionsWithFallback,
  effectiveDeps,
  addDependency,
  removeDependency,
  formatDiff,
  type DraftCard,
} from '../../../web/src/lib/draft';

const cards: DraftCard[] = [
  { id: 'T1', dependsOn: [], locked: true },
  { id: 'T2', dependsOn: ['T1'], locked: false },
  { id: 'T3', dependsOn: ['T1'], locked: false },
  { id: 'T4', dependsOn: ['T2'], locked: false },
];

describe('web draft helpers', () => {
  it('buildEdges distinguishes saved and draft edges', () => {
    const edges = buildEdges(cards, { T4: ['T3'] });
    expect(edges).toContainEqual({ id: 'T1->T2', source: 'T1', target: 'T2', kind: 'saved' });
    expect(edges).toContainEqual({ id: 'T3->T4', source: 'T3', target: 'T4', kind: 'draft' });
    expect(edges.some((e) => e.id === 'T2->T4')).toBe(false);
  });

  it('diffDraft computes +n/-n and changedDeps only sends modified cards', () => {
    const draft = { T4: ['T3'], T2: ['T1'] }; // T2 unchanged
    const diff = diffDraft(cards, draft);
    expect(diff.added).toEqual([['T3', 'T4']]);
    expect(diff.removed).toEqual([['T2', 'T4']]);
    expect(formatDiff(diff)).toBe('+1/-1');
    expect(changedDeps(cards, draft)).toEqual({ T4: ['T3'] });
    expect(effectiveDeps(cards, draft).T4).toEqual(['T3']);
    expect(changedDeps(cards, {})).toEqual({});
  });

  it('autoLayout follows x=(wave-1)*260 and y=index*140; saved positions win', () => {
    const waves = [{ level: 1, cards: ['T1'] }, { level: 2, cards: ['T2', 'T3'] }, { level: 4, cards: ['T4'] }];
    const auto = autoLayout(waves);
    expect(auto.T1).toEqual({ x: 0, y: 0 });
    expect(auto.T2).toEqual({ x: 260, y: 0 });
    expect(auto.T3).toEqual({ x: 260, y: 140 });
    expect(auto.T4).toEqual({ x: 780, y: 0 });
    const merged = positionsWithFallback(waves, { T2: { x: 10, y: 20 } });
    expect(merged.T2).toEqual({ x: 10, y: 20 });
    expect(merged.T3).toEqual({ x: 260, y: 140 });
  });

  it('addDependency/removeDependency respect locked cards', () => {
    const added = addDependency({}, cards, 'T3', 'T2');
    expect(added?.T3).toEqual(['T1', 'T2']);
    expect(addDependency({}, cards, 'T1', 'T2')).toBeNull(); // T1 locked
    expect(addDependency({}, cards, 'T2', 'T1')).toEqual({}); // already present, unchanged draft
    const removed = removeDependency({}, cards, 'T2', 'T1');
    expect(removed?.T2).toEqual([]);
    expect(removeDependency({}, cards, 'T1', 'T2')).toBeNull();
  });
});
