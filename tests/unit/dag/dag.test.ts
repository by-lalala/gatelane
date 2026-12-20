import { describe, it, expect } from 'vitest';
import { buildDag } from '../../../src/core/dag/build';
import { renderDagText, renderDagMarkdown, renderDagMermaid, renderDagDot, maxParallelism } from '../../../src/core/dag/render';
import { defaultConfig } from '../../../src/core/config/schema';
import { parseContractRegistry } from '../../../src/core/rules/dag/registry';
import type { DagInputCard } from '../../../src/core/model/dag';
import {
  buildEntityDagCards,
  deriveDagDeps,
  nextDagId,
  parseDagEntity,
  pruneDagDeps,
  serializeDagEntity,
  type DagEntity,
} from '../../../src/core/dag/entity';

const config = defaultConfig();

function c(id: string, deps: string[] = [], over: Partial<DagInputCard> = {}): DagInputCard {
  return { id, title: `Card ${id}`, type: 'feature', dependsOn: deps, writeScope: [`src/${id.toLowerCase()}/**`], size: 'M', status: 'ready', estimatedFiles: 2, ...over };
}

describe('dag: layering & critical path', () => {
  it('chain T1→T2→T3 produces 3 layers and critical path T1→T2→T3', () => {
    const m = buildDag([c('T1'), c('T2', ['T1']), c('T3', ['T2'])], config);
    expect(m.waves).toEqual([{ level: 1, cards: ['T1'] }, { level: 2, cards: ['T2'] }, { level: 3, cards: ['T3'] }]);
    expect(m.criticalPath).toEqual(['T1', 'T2', 'T3']);
    expect(m.criticalWeight).toBe(6);
    expect(m.issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('diamond T1→{T2,T3}→T4 has wave 2 parallel group and deterministic tie-break by smaller id', () => {
    const m = buildDag([c('T1'), c('T2', ['T1']), c('T3', ['T1']), c('T4', ['T2', 'T3'], { size: 'S' })], config);
    expect(m.waves[1]).toEqual({ level: 2, cards: ['T2', 'T3'] });
    expect(m.parallelGroups).toEqual([['T1'], ['T2', 'T3'], ['T4']]);
    expect(maxParallelism(m)).toBe(2);
    expect(m.criticalPath).toEqual(['T1', 'T2', 'T4']); // T2 and T3 tie -> smaller id wins
    expect(m.criticalWeight).toBe(5);
  });

  it('weights from config dag.weights drive the critical path', () => {
    const m = buildDag([c('A', [], { size: 'S' }), c('B', [], { size: 'L' })], config);
    expect(m.criticalPath).toEqual(['B']);
    expect(m.criticalWeight).toBe(3);
  });

  it('cycle T2↔T3 reports D001 with cycle path', () => {
    const m = buildDag([c('T1'), c('T2', ['T3']), c('T3', ['T2'])], config);
    const d001 = m.issues.find((i) => i.rule === 'D001');
    expect(d001?.level).toBe('error');
    expect(d001?.message).toMatch(/T2 → T3 → T2|T3 → T2 → T3/);
    expect(m.criticalPath).toEqual([]);
  });

  it('self dependency stays cyclic (D001) and missing dep reports C006', () => {
    const self = buildDag([c('T1', ['T1'])], config);
    expect(self.issues.some((i) => i.rule === 'D001')).toBe(true);
    const missing = buildDag([c('T1', ['T9'])], config);
    expect(missing.issues.some((i) => i.rule === 'C006')).toBe(true);
  });

  it('output ordering is fixed (layer → id) and rendering is deterministic', () => {
    const cards = [c('T3', []), c('T1', []), c('T2', [])];
    const m = buildDag(cards, config);
    expect(m.waves[0].cards).toEqual(['T1', 'T2', 'T3']);
    const info = cards.map((x) => ({ id: x.id, title: x.title!, type: x.type!, size: x.size }));
    const t1 = renderDagText(m, info, 'demo');
    const t2 = renderDagText(buildDag([...cards].reverse(), config), info, 'demo');
    expect(t1).toBe(t2);
    expect(t1).toContain('Critical path: T1');
    expect(t1).toContain('最大并行度 3');
    expect(renderDagMarkdown(m, info, 'demo')).toContain('| Wave | Card | Type | Title | Critical |');
    expect(renderDagMermaid(m, cards)).toContain('graph LR');
    expect(renderDagDot(m, cards)).toContain('digraph G');
  });
});

describe('dag: conflict & alignment rules', () => {
  it('D002 same-layer write_scope conflicts (literal, glob, glob-glob, wildcard start)', () => {
    const cases: [string, string][] = [
      ['src/features/order-export/**', 'src/features/order-export/exportCsv.ts'],
      ['src/features/**', 'src/features/order-export/**'],
      ['**/*.ts', 'src/a/other.ts'],
    ];
    for (const [a, b] of cases) {
      const m = buildDag([c('T2', [], { writeScope: [a] }), c('T3', [], { writeScope: [b] })], config);
      expect(m.issues.some((i) => i.rule === 'D002'), `${a} vs ${b}`).toBe(true);
      expect(m.conflicts.length).toBeGreaterThan(0);
    }
    const ok = buildDag(
      [c('T2', [], { writeScope: ['src/features/order-export/**'] }), c('T3', [], { writeScope: ['src/pages/order-list/**'] })],
      config,
    );
    expect(ok.issues.some((i) => i.rule === 'D002')).toBe(false);
  });

  it('D003 shared file touched by two cards in same wave', () => {
    const m = buildDag(
      [
        c('T3', [], { writeScope: ['src/server/routes/index.ts'] }),
        c('T6', [], { writeScope: ['src/server/routes/index.ts', 'e2e/**'] }),
      ],
      config,
    );
    expect(m.issues.some((i) => i.rule === 'D003' && i.level === 'error')).toBe(true);
    expect(m.sharedHits.T3).toContain('src/server/routes/index.ts');
    // different waves are fine
    const ok = buildDag(
      [
        c('T3', [], { writeScope: ['src/server/routes/index.ts'] }),
        c('T6', ['T3'], { writeScope: ['src/server/routes/index.ts', 'e2e/**'] }),
      ],
      config,
    );
    expect(ok.issues.some((i) => i.rule === 'D003')).toBe(false);
  });

  it('D004 blocked dependency, D005 WIP parallelism, D006 protected path', () => {
    const d004 = buildDag([c('T1', [], { status: 'blocked' }), c('T2', ['T1'])], config);
    expect(d004.issues.some((i) => i.rule === 'D004')).toBe(true);
    const many = ['A', 'B', 'C', 'D'].map((id) => c(id));
    const d005 = buildDag(many, config);
    expect(d005.issues.some((i) => i.rule === 'D005')).toBe(true);
    const d006 = buildDag([c('T1', [], { writeScope: ['src/legacy/**'] })], config);
    expect(d006.issues.some((i) => i.rule === 'D006')).toBe(true);
  });

  it('D007 same-wave size gap and file ratio', () => {
    const gap = buildDag([c('T2', [], { size: 'L', estimatedFiles: 12 }), c('T3', [], { size: 'S', estimatedFiles: 2 })], config);
    const d007 = gap.issues.filter((i) => i.rule === 'D007');
    expect(d007.length).toBe(2);
    const ok = buildDag([c('T2', [], { size: 'M', estimatedFiles: 4 }), c('T3', [], { size: 'S', estimatedFiles: 2 })], config);
    expect(ok.issues.some((i) => i.rule === 'D007')).toBe(false);
  });

  it('D008 contract registry symbol uniqueness', () => {
    const registry = [
      { kind: 'Route', symbol: 'GET /orders/export', owners: ['T2'] },
      { kind: 'Route', symbol: 'GET /orders/export', owners: ['T3'] },
    ];
    const m = buildDag([c('T2'), c('T3')], config, { contractRegistry: registry });
    const d008 = m.issues.find((i) => i.rule === 'D008');
    expect(d008?.level).toBe('warn');
    expect(d008?.message).toContain('GET /orders/export');
  });

  it('parses contract registry from markdown tables', () => {
    const md = ['## 契约注册表', '', '| 类型 | 符号 | 归属卡 |', '| --- | --- | --- |', '| Route | GET /orders/export | T2 |', '| Export | columns | T1, T6 |', '', '- ErrorCode: EXPORT_FAILED — T1'].join('\n');
    const entries = parseContractRegistry(md, 'order-export');
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({ kind: 'Route', symbol: 'GET /orders/export', owners: ['T2'] });
    expect(entries[1].owners).toEqual(['T1', 'T6']);
    expect(entries[2].symbol).toBe('EXPORT_FAILED');
  });

  it('handles 500 cards within 300ms', () => {
    const cards: DagInputCard[] = [];
    for (let i = 0; i < 500; i++) {
      const id = `T${i}`;
      const deps = i >= 10 ? [`T${i - 10}`, `T${i - 1}`] : i > 0 ? [`T${i - 1}`] : [];
      cards.push(c(id, deps, { estimatedFiles: 2 }));
    }
    const start = performance.now();
    const m = buildDag(cards, config);
    const elapsed = performance.now() - start;
    expect(m.levels.T499).toBeGreaterThan(1);
    expect(elapsed).toBeLessThan(300);
  });
});

describe('dag entity: named DAG persistence helpers', () => {
  const rawCard = (id: string, deps: string[] = []) =>
    ({
      id,
      title: `Card ${id}`,
      type: 'feature',
      status: 'backlog',
      risk: 'low',
      size: 'M',
      dependsOn: deps,
      writeScope: [`src/${id.toLowerCase()}/**`],
    }) as any;

  it('nextDagId finds max numeric suffix and pads to 4 digits', () => {
    expect(nextDagId([])).toBe('dag-0001');
    expect(nextDagId(['dag-0003', 'dag-0012', 'other'])).toBe('dag-0013');
  });

  it('parse/serialize round-trip, prune non-member edges and self loops', () => {
    const dag: DagEntity = {
      version: 1,
      id: 'dag-0007',
      name: '导出主线',
      description: 'desc',
      cards: ['R1', 'R2'],
      deps: { R1: ['R9', 'R1'], R2: ['R1', 'R2', 'R9', 'R1'], R9: ['R1'] },
      createdAt: '2026-01-01T00:00:00+08:00',
      updatedAt: '2026-01-02T00:00:00+08:00',
    };
    const yaml = serializeDagEntity(dag);
    expect(yaml).not.toContain('R9');
    const parsed = parseDagEntity(yaml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.dag).toMatchObject({ id: 'dag-0007', name: '导出主线', description: 'desc', cards: ['R1', 'R2'] });
    expect(parsed.dag.deps).toEqual({ R2: ['R1'] });
    expect(parsed.dag.createdAt).toBe('2026-01-01T00:00:00+08:00');
    expect(parsed.dag.updatedAt).toBe('2026-01-02T00:00:00+08:00');
  });

  it('rejects malformed yaml or illegal ids', () => {
    expect(parseDagEntity('not: [valid').ok).toBe(false);
    expect(parseDagEntity('- just\n- a list').ok).toBe(false);
    expect(parseDagEntity('id: bad-id\nname: x\ncards: []').ok).toBe(false);
    const ok = parseDagEntity('id: dag-0001\ncards: [A, A, " B "]\ndeps:\n  A: [B]\n  B: [A]\n');
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.dag.name).toBe('dag-0001');
      expect(ok.dag.cards).toEqual(['A', 'B']);
      expect(ok.dag.deps).toEqual({ A: ['B'], B: ['A'] });
    }
  });

  it('deriveDagDeps restricts card depends_on to members; buildEntityDagCards overlays DAG edges', () => {
    const derived = deriveDagDeps(['R1', 'R2'], { R1: ['R3'], R2: ['R1', 'R2'], R3: [] });
    expect(derived).toEqual({ R2: ['R1'] });
    expect(pruneDagDeps(['A'], { A: ['A', 'B'], B: ['A'] })).toEqual({});
    const cards = [rawCard('R1', ['X']), rawCard('R2', ['R1', 'R3']), rawCard('R3', [])];
    const members = buildEntityDagCards(cards, { cards: ['R1', 'R2'], deps: { R2: ['R1'] } });
    expect(members.map((x) => x.id)).toEqual(['R1', 'R2']);
    expect(members.find((x) => x.id === 'R1')?.dependsOn).toEqual([]);
    expect(members.find((x) => x.id === 'R2')?.dependsOn).toEqual(['R1']);
  });
});
