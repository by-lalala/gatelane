import { describe, it, expect } from 'vitest';
import { buildBoardSnapshot } from '../../../src/core/board/snapshot';
import { diffEdges, validateDagDraft, saveDagEdits, formatEdge, type RawCardEntry } from '../../../src/core/board/dagEdit';
import { parseLayout, serializeLayout, isValidLayoutPayload, emptyLayout } from '../../../src/core/board/layout';
import { defaultConfig } from '../../../src/core/config/schema';
import { parseCard, sha256Hex } from '../../../src/core/card/parse';
import type { Card, CardStatus } from '../../../src/core/model/card';
import type { AgentRuntimeFile } from '../../../src/core/model/agent';

const config = defaultConfig();
const now = new Date('2026-12-20T11:15:00+08:00');

function card(id: string, status: CardStatus, deps: string[] = [], over: Partial<Card> = {}): Card {
  return {
    id,
    title: `Card ${id}`,
    type: 'feature',
    status,
    risk: 'medium',
    size: 'M',
    dependsOn: deps,
    writeScope: [`src/${id.toLowerCase()}/**`],
    readOnly: [],
    contractRefs: [],
    acceptance: [{ id: 'AC1', text: '返回 200', verify: 'manual' }],
    verifyCommands: ['npm test'],
    outOfScope: ['x'],
    plan: { required: false },
    body: '## 目标\n正文\n',
    filePath: `/repo/.gatelane/cards/${id}.md`,
    rawData: {},
    ...over,
  };
}

describe('board: snapshot aggregation', () => {
  it('builds BoardSnapshot with counts, card hash, wave, critical, locked, agents, flow and recent events', () => {
    const cards = [card('T1', 'merged'), card('T2', 'in_progress', ['T1']), card('T3', 'ready', ['T1']), card('T4', 'blocked')];
    const agent: AgentRuntimeFile = {
      card: 'T2',
      agent: 'claude',
      state: 'working',
      step: '实现 AC1',
      branch: 'feat/t2',
      worktree: '../wt-T2',
      started_at: '2026-12-20T11:00:00+08:00',
      heartbeat_at: '2026-12-20T11:14:30+08:00',
    };
    const events = Array.from({ length: 60 }, (_, i) => ({ ts: '2026-12-20T11:00:00+08:00', event: 'agent_activity', card: 'T2', data: { i } }));
    const snap = buildBoardSnapshot({
      project: 'order-service',
      config,
      cards,
      hashByCard: { T2: 'sha256:abc' },
      events,
      agentFiles: [agent],
      flowRuntimes: [
        { card: 'T2', flowId: 'feature-standard', flowHash: 'h', status: 'waiting_agent', step: 'implement', attempt: 1, maxAttempts: 2, startedAt: '', updatedAt: '', history: [] },
        { card: 'T1', flowId: 'feature-standard', flowHash: 'h', status: 'completed', step: 'merge', attempt: 1, maxAttempts: 2, startedAt: '', updatedAt: '', history: [] },
      ],
      now,
      seq: 7,
    });
    expect(snap.seq).toBe(7);
    expect(snap.project).toBe('order-service');
    expect(snap.counts.workingAgents).toBe(1);
    expect(snap.counts.slots).toEqual({ used: 1, total: 3 });
    expect(snap.counts.wip.inProgress).toBe(1);
    expect(snap.counts.blocked).toBe(1);
    expect(snap.counts.byStatus.merged).toBe(1);
    const t2 = snap.cards.find((c) => c.id === 'T2')!;
    expect(t2).toMatchObject({ wave: 2, critical: true, locked: true, cardHash: 'sha256:abc' });
    expect(t2.flow).toEqual({ id: 'feature-standard', step: 'implement', attempt: 1, max: 2, status: 'waiting_agent' });
    expect(snap.cards.find((c) => c.id === 'T3')!.locked).toBe(false);
    expect(snap.cards.find((c) => c.id === 'T1')!.flow).toBeUndefined();
    expect(snap.agents[0]).toMatchObject({ card: 'T2', alive: true, stale: false, category: 'working' });
    expect(snap.events).toHaveLength(50);
    expect(snap.dag.criticalPath[0]).toBe('T1');
  });

  it('generates snapshot for 200 cards + 50 agents within 100ms', () => {
    const cards: Card[] = [];
    for (let i = 0; i < 200; i++) cards.push(card(`T${i}`, i < 10 ? 'in_progress' : i < 80 ? 'merged' : 'ready', i % 7 === 1 ? [`T${i - 1}`] : []));
    const agents: AgentRuntimeFile[] = Array.from({ length: 50 }, (_, i) => ({
      card: `T${i}`,
      agent: 'a',
      state: 'working',
      started_at: '2026-12-20T11:00:00+08:00',
      heartbeat_at: '2026-12-20T11:14:30+08:00',
    }));
    const start = performance.now();
    const snap = buildBoardSnapshot({ project: 'p', config, cards, hashByCard: {}, events: [], agentFiles: agents, now, seq: 1 });
    const elapsed = performance.now() - start;
    expect(snap.cards).toHaveLength(200);
    expect(snap.counts.workingAgents).toBe(50);
    expect(elapsed).toBeLessThan(100);
  });
});

describe('board: dag edit validation & save', () => {
  it('diffEdges computes added and removed edges', () => {
    const cards = [card('T1', 'merged'), card('T2', 'ready', ['T1']), card('T3', 'ready', ['T1']), card('T4', 'ready', ['T2'])];
    const diff = diffEdges(cards, { T4: ['T3'], T3: ['T1', 'T2'] });
    expect(diff.added.map(formatEdge).sort()).toEqual(['T2→T3', 'T3→T4']);
    expect(diff.removed.map(formatEdge).sort()).toEqual(['T2→T4']);
  });

  it('validateDagDraft rejects cycles and same-layer conflicts, accepts legal edges', () => {
    const cards = [card('T1', 'merged'), card('T2', 'ready', ['T1']), card('T3', 'ready', ['T1']), card('T4', 'ready', ['T2'])];
    const cycle = validateDagDraft(cards, { T2: ['T1', 'T4'], T4: ['T2'] }, config);
    expect(cycle.ok).toBe(false);
    expect(cycle.issues.some((i) => i.rule === 'D001' && i.level === 'error')).toBe(true);

    const conflictCards = [card('T1', 'merged'), card('T2', 'ready', ['T1'], { writeScope: ['src/features/a/**'] }), card('T3', 'ready', ['T1'], { writeScope: ['src/features/a/x.ts'] })];
    const conflict = validateDagDraft(conflictCards, { T2: ['T1'], T3: ['T1'] }, config);
    expect(conflict.ok).toBe(false);
    expect(conflict.issues.some((i) => i.rule === 'D002')).toBe(true);

    const legal = validateDagDraft(cards, { T4: ['T3'] }, config);
    expect(legal.ok).toBe(true);
    expect(legal.added).toEqual([['T3', 'T4']]);
    expect(legal.removed).toEqual([['T2', 'T4']]);
    expect(legal.model.levels.T4).toBe(3);

    const self = validateDagDraft(cards, { T2: ['T2'] }, config);
    expect(self.ok).toBe(false);
    expect(self.issues.some((i) => i.rule === 'C006')).toBe(true);
  });

  function rawEntry(raw: string, filePath: string): RawCardEntry {
    const parsed = parseCard(raw, filePath);
    return { card: parsed.card, raw, hash: parsed.hash, };
  }

  const mkRaw = (id: string, status: string, deps: string[], scope = `src/${id.toLowerCase()}/**`) =>
    ['---', `id: ${id}`, `title: Card ${id}`, 'type: feature', `status: ${status}`, 'risk: medium', 'size: M', `depends_on: [${deps.join(', ')}]`, 'write_scope:', `  - ${scope}`, 'acceptance:', '  - id: AC1', '    text: "返回 200"', '    verify: "manual"', 'verify_commands:', '  - npm test', 'out_of_scope:', '  - 不改前端', '---', '', '## 目标与背景', '正文保留  # not a comment in body', ''].join('\n');

  it('saveDagEdits: optimistic lock 409, locked card 403, error DAG 422, bad body 400', () => {
    const e1 = rawEntry(mkRaw('T1', 'merged', []), '/v/.gatelane/cards/T1.md');
    const e2 = rawEntry(mkRaw('T2', 'in_progress', ['T1']), '/v/.gatelane/cards/T2.md');
    const e3 = rawEntry(mkRaw('T3', 'ready', ['T1']), '/v/.gatelane/cards/T3.md');
    const e4 = rawEntry(mkRaw('T4', 'ready', ['T2']), '/v/.gatelane/cards/T4.md');
    const entries = [e1, e2, e3, e4];
    const hashes = Object.fromEntries(entries.map((e) => [e.card.id, e.hash]));

    const conflict = saveDagEdits({ entries, baseHashes: { ...hashes, T4: 'stale' }, deps: { T4: ['T3'] }, config });
    expect(conflict.status).toBe(409);
    expect(conflict.updated).toEqual([]);
    expect(conflict.error).toContain('已被其他操作修改');

    const locked = saveDagEdits({ entries, baseHashes: hashes, deps: { T2: [] }, config });
    expect(locked.status).toBe(403);
    expect(locked.error).toContain('已锁定');

    const cyc = saveDagEdits({ entries, baseHashes: hashes, deps: { T4: ['T2', 'T4'] }, config });
    expect(cyc.status).toBe(422);
    expect(cyc.issues.some((i) => i.rule === 'D001')).toBe(true);

    const unknown = saveDagEdits({ entries, baseHashes: hashes, deps: { T9: ['T1'] }, config });
    expect(unknown.status).toBe(400);
    const bad = saveDagEdits({ entries, baseHashes: hashes, deps: [] as any, config });
    expect(bad.status).toBe(400);
  });

  it('saveDagEdits: valid edge updates only depends_on and preserves body/comments', () => {
    const e1 = rawEntry(mkRaw('T1', 'merged', []), '/v/.gatelane/cards/T1.md');
    const e2 = rawEntry(mkRaw('T2', 'ready', ['T1']), '/v/.gatelane/cards/T2.md');
    const e3 = rawEntry(mkRaw('T3', 'ready', ['T1']), '/v/.gatelane/cards/T3.md');
    const e4 = rawEntry(mkRaw('T4', 'ready', ['T2']), '/v/.gatelane/cards/T4.md');
    const entries = [e1, e2, e3, e4];
    const hashes = Object.fromEntries(entries.map((e) => [e.card.id, e.hash]));
    const res = saveDagEdits({ entries, baseHashes: hashes, deps: { T4: ['T3'] }, config });
    expect(res.status).toBe(200);
    expect(res.added).toEqual([['T3', 'T4']]);
    expect(res.removed).toEqual([['T2', 'T4']]);
    expect(res.updated).toHaveLength(1);
    const updated = res.updated[0];
    expect(updated.id).toBe('T4');
    expect(updated.raw).toContain('depends_on:\n  - T3');
    const reparsed = parseCard(updated.raw, '/v/.gatelane/cards/T4.md');
    expect(reparsed.card.dependsOn).toEqual(['T3']);
    expect(reparsed.card.body).toBe(e4.card.body);
    expect(updated.raw).toContain('正文保留  # not a comment in body');
    expect(res.model?.levels.T4).toBe(3);
  });
});

describe('board: layout', () => {
  it('parses, serializes and validates layout payloads', () => {
    const layout = { version: 1, viewport: { x: 1, y: 2, zoom: 0.9 }, positions: { T1: { x: 80, y: 80 }, T2: { x: 340, y: 80 } } };
    const raw = serializeLayout(layout);
    expect(parseLayout(raw)).toEqual(layout);
    expect(parseLayout(null)).toEqual(emptyLayout());
    expect(parseLayout('bad: [')).toEqual(emptyLayout());
    expect(isValidLayoutPayload({ positions: { T1: { x: 1, y: 2 } } })).toBe(true);
    expect(isValidLayoutPayload({ positions: { T1: { x: 'a', y: 2 } } })).toBe(false);
    expect(isValidLayoutPayload({ positions: [] })).toBe(false);
    expect(isValidLayoutPayload(null)).toBe(false);
    expect(isValidLayoutPayload({ positions: {}, viewport: { x: 0, y: 0, zoom: 1 } })).toBe(true);
  });
});
