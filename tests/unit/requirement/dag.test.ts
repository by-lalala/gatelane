import { describe, expect, it } from 'vitest';
import {
  REQ_DAG_END,
  REQ_DAG_START,
  defaultRequirementDag,
  normalizeRequirementDagDraft,
  orderRequirementCards,
  parseRequirementDag,
  reqEdgeId,
  serializeRequirementDag,
  taskDepsFromEdges,
  type RequirementDag,
} from '../../../src/core/requirement/dag';

describe('requirement DAG core: default chain, ordering, persistence', () => {
  const now = '2026-12-20T10:00:00+08:00';

  it('default DAG is a chain start → cards → end with stop policy', () => {
    const dag = defaultRequirementDag({ requirementId: 'req-0001', project: 'alpha', cardIds: ['R1', 'R2', 'R3'], now });
    expect(dag.cards).toEqual(['R1', 'R2', 'R3']);
    expect(dag.edges).toEqual([
      { from: REQ_DAG_START, to: 'R1', onFailure: 'stop' },
      { from: 'R1', to: 'R2', onFailure: 'stop' },
      { from: 'R2', to: 'R3', onFailure: 'stop' },
      { from: 'R3', to: REQ_DAG_END, onFailure: 'stop' },
    ]);
    expect(dag.requirement).toBe('req-0001');
    expect(dag.project).toBe('alpha');
    expect(dag.startMode).toBe('manual');
    expect(dag.schedule).toBe('');
    expect(dag.tokenQuota).toBe(0);
    const empty = defaultRequirementDag({ requirementId: 'req-0002', project: 'alpha', cardIds: [], now });
    expect(empty.edges).toEqual([{ from: REQ_DAG_START, to: REQ_DAG_END, onFailure: 'stop' }]);
  });

  it('orderRequirementCards respects depends_on topologically and falls back to id order on cycles', () => {
    expect(
      orderRequirementCards([
        { id: 'C', dependsOn: ['B'] },
        { id: 'A', dependsOn: [] },
        { id: 'B', dependsOn: ['A', 'ZZ'] },
      ]),
    ).toEqual(['A', 'B', 'C']);
    expect(
      orderRequirementCards([
        { id: 'B', dependsOn: ['A'] },
        { id: 'A', dependsOn: [] },
      ]),
    ).toEqual(['A', 'B']);
    expect(
      orderRequirementCards([
        { id: 'Y', dependsOn: ['Z'] },
        { id: 'Z', dependsOn: ['Y'] },
        { id: 'X', dependsOn: [] },
      ]),
    ).toEqual(['X', 'Y', 'Z']);
  });

  it('parse/serialize round-trip keeps edges, failure policies and timestamps', () => {
    const dag: RequirementDag = {
      version: 1,
      requirement: 'req-0009',
      project: 'beta',
      cards: ['A', 'B', 'C'],
      edges: [
        { from: REQ_DAG_START, to: 'A', onFailure: 'stop' },
        { from: 'A', to: 'B', onFailure: 'retry' },
        { from: 'A', to: 'C', onFailure: 'continue' },
        { from: 'B', to: REQ_DAG_END, onFailure: 'stop' },
      ],
      startMode: 'scheduled',
      schedule: 'every 30m',
      tokenQuota: 500000,
      createdAt: now,
      updatedAt: now,
    };
    const yaml = serializeRequirementDag(dag);
    expect(yaml).toContain('on_failure: retry');
    expect(yaml).toContain('on_failure: continue');
    expect(yaml).toContain('start_mode: scheduled');
    expect(yaml).toContain('schedule: every 30m');
    expect(yaml).toContain('token_quota: 500000');
    const parsed = parseRequirementDag(yaml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.dag).toEqual(dag);
    expect(parseRequirementDag('not: [valid').ok).toBe(false);
    expect(parseRequirementDag('- just a list').ok).toBe(false);
  });

  it('parseRequirementDag tolerates legacy files without start_mode / schedule / token_quota', () => {
    const legacy = `version: 1
requirement: req-0003
project: beta
cards:
  - A
edges:
  - from: __start__
    to: A
    on_failure: stop
  - from: A
    to: __end__
    on_failure: stop
created_at: ${now}
updated_at: ${now}
`;
    const parsed = parseRequirementDag(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.dag.startMode).toBe('manual');
    expect(parsed.dag.schedule).toBe('');
    expect(parsed.dag.tokenQuota).toBe(0);
    expect(parsed.dag.cards).toEqual(['A']);
  });

  it('normalizeRequirementDagDraft validates membership, endpoints, policies and duplicates', () => {
    const allowed = ['A', 'B'];
    const ok = normalizeRequirementDagDraft(
      {
        cards: ['A', 'B'],
        edges: [
          { from: REQ_DAG_START, to: 'A' },
          { from: 'A', to: 'B', onFailure: 'retry' },
          { from: 'B', to: REQ_DAG_END },
        ],
      },
      allowed,
    );
    expect(ok.ok).toBe(true);
    expect(ok.cards).toEqual(['A', 'B']);
    expect(ok.edges.map((e) => e.onFailure)).toEqual(['stop', 'retry', 'stop']);

    const badCard = normalizeRequirementDagDraft({ cards: ['A', 'X'], edges: [] }, allowed);
    expect(badCard.ok).toBe(false);
    expect(badCard.cards).toEqual(['A']);
    expect(badCard.issues.some((i) => i.message.includes('不属于当前需求'))).toBe(true);

    const intoStart = normalizeRequirementDagDraft({ cards: ['A'], edges: [{ from: 'A', to: REQ_DAG_START }] }, allowed);
    expect(intoStart.ok).toBe(false);
    expect(intoStart.issues.some((i) => i.message.includes('不能连线到「开始」'))).toBe(true);

    const fromEnd = normalizeRequirementDagDraft({ cards: ['A'], edges: [{ from: REQ_DAG_END, to: 'A' }] }, allowed);
    expect(fromEnd.ok).toBe(false);
    expect(fromEnd.issues.some((i) => i.message.includes('不能从「结束」'))).toBe(true);

    const self = normalizeRequirementDagDraft({ cards: ['A'], edges: [{ from: 'A', to: 'A' }] }, allowed);
    expect(self.ok).toBe(false);

    const badPolicy = normalizeRequirementDagDraft({ cards: ['A', 'B'], edges: [{ from: 'A', to: 'B', onFailure: 'explode' }] }, allowed);
    expect(badPolicy.ok).toBe(false);
    expect(badPolicy.issues.some((i) => i.message.includes('失败策略非法'))).toBe(true);

    const dup = normalizeRequirementDagDraft(
      {
        cards: ['A', 'B'],
        edges: [
          { from: 'A', to: 'B' },
          { from: 'A', to: 'B', onFailure: 'retry' },
        ],
      },
      allowed,
    );
    expect(dup.ok).toBe(false);
    expect(dup.edges).toHaveLength(1);

    const unknownNode = normalizeRequirementDagDraft({ cards: ['A'], edges: [{ from: 'A', to: 'NOPE' }] }, allowed);
    expect(unknownNode.ok).toBe(false);
  });

  it('taskDepsFromEdges maps edges to depends_on among cards only, ignoring start/end', () => {
    expect(
      taskDepsFromEdges(['A', 'B', 'C'], [
        { from: REQ_DAG_START, to: 'A', onFailure: 'stop' },
        { from: 'A', to: 'B', onFailure: 'retry' },
        { from: 'A', to: 'C', onFailure: 'continue' },
        { from: 'C', to: REQ_DAG_END, onFailure: 'stop' },
      ]),
    ).toEqual({ A: [], B: ['A'], C: ['A'] });
    expect(reqEdgeId('A', 'B')).toBe('A->B');
  });
});
