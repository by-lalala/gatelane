import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, Background, Controls, MarkerType, applyNodeChanges, type Connection, type Edge, type Node, type NodeChange } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { BoardCard, BoardSnapshot, ValidationResult } from '../api/types';
import { addDependency, autoLayout, buildEdges, changedDeps, diffDraft, formatDiff, positionsWithFallback, removeDependency, type DraftCard } from '../lib/draft';
import type { BoardLayout } from '../api/types';
import { fetchLayout, saveDag, saveLayout, validateDag } from '../api/client';
import { IssueBanner } from '../components/IssueBanner';

interface Props {
  snapshot: BoardSnapshot;
  apiBase?: string;
  refresh: () => Promise<void>;
  setSnapshot?: (s: BoardSnapshot | null) => void;
  onSelectCard: (card: BoardCard) => void;
  /** Optional backend overrides (used by named DAG entities). */
  fetchLayoutFn?: () => Promise<BoardLayout | null>;
  saveLayoutFn?: (positions: Record<string, { x: number; y: number }>) => Promise<void>;
  validateFn?: (deps: Record<string, string[]>) => Promise<ValidationResult>;
  saveFn?: (deps: Record<string, string[]>) => Promise<{ status: number; body: any }>;
  savedNote?: string;
  legendText?: string;
}

export function DagEditor({ snapshot, apiBase = '', refresh, setSnapshot, onSelectCard, fetchLayoutFn, saveLayoutFn, validateFn, saveFn, savedNote, legendText }: Props) {
  const opsRef = useRef({ fetchLayoutFn, saveLayoutFn, validateFn, saveFn, savedNote });
  opsRef.current = { fetchLayoutFn, saveLayoutFn, validateFn, saveFn, savedNote };
  const [draftDeps, setDraftDeps] = useState<Record<string, string[]>>({});
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [nodes, setNodes] = useState<Node[]>([]);
  const layoutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const positionsRef = useRef(positions);
  positionsRef.current = positions;

  const cards: DraftCard[] = useMemo(
    () => snapshot.cards.map((c) => ({ id: c.id, dependsOn: c.dependsOn, locked: c.locked })),
    [snapshot.cards],
  );
  const changed = useMemo(() => changedDeps(cards, draftDeps), [cards, draftDeps]);
  const dirty = Object.keys(changed).length > 0;
  const diff = useMemo(() => diffDraft(cards, draftDeps), [cards, draftDeps]);

  // Load saved layout once per mount
  useEffect(() => {
    let alive = true;
    const loader = opsRef.current.fetchLayoutFn ?? (() => fetchLayout(apiBase));
    loader().then((l) => {
      if (alive && l) setPositions((prev) => ({ ...l.positions, ...prev }));
    });
    return () => {
      alive = false;
    };
  }, [apiBase]);

  // Debounced validation (120ms)
  useEffect(() => {
    if (!dirty) {
      setValidation(null);
      return;
    }
    const t = setTimeout(() => {
      const validator = opsRef.current.validateFn ?? ((d: Record<string, string[]>) => validateDag(apiBase, d));
      validator(changed)
        .then((v) => {
          setValidation(v);
          setMessage(null);
        })
        .catch(() => {
          setValidation(null);
          setMessage('校验不可用，暂不能保存（检查 board 服务是否在运行）');
        });
    }, 120);
    return () => clearTimeout(t);
  }, [apiBase, changed, dirty]);

  const wavePositions = useMemo(() => positionsWithFallback(snapshot.dag.waves, positions), [snapshot.dag.waves, positions]);
  const errors = useMemo(() => (validation?.issues ?? []).filter((i) => i.level === 'error'), [validation]);
  const warnings = useMemo(() => (validation?.issues ?? []).filter((i) => i.level !== 'error' && (validation?.issues ?? []).includes(i)), [validation]);
  const errorTargets = useMemo(() => new Set(errors.map((e) => e.target).filter(Boolean) as string[]), [errors]);

  // Rebuild React Flow nodes whenever data/styles change
  useEffect(() => {
    const nextNodes: Node[] = snapshot.cards.map((c) => {
      const agent = snapshot.agents.find((a) => a.card === c.id);
      const pos = wavePositions[c.id] ?? { x: 0, y: 0 };
      const classes = ['gl-node'];
      if (c.locked) classes.push('gl-node-locked');
      if (c.critical) classes.push('gl-node-critical');
      if (c.risk === 'high') classes.push('gl-node-high');
      if (agent?.stale) classes.push('gl-node-stale');
      if (agent?.alive) classes.push('gl-node-working');
      if (errorTargets.has(c.id)) classes.push('gl-node-error');
      const badges = [
        c.locked ? '🔒' : '',
        c.critical ? '★' : '',
        c.risk === 'high' ? '高' : '',
        agent?.stale ? '失联' : agent?.alive ? agent.state : '',
        c.flow ? `${c.flow.step}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      return {
        id: c.id,
        position: pos,
        className: classes.join(' '),
        data: {
          label: (
            <div className="gl-node-inner" title={`${c.id} ${c.title}`}>
              <div className="gl-node-id">
                {c.id} <span className={`gl-node-type t-${c.type}`}>{c.type}</span>
              </div>
              <div className="gl-node-title">{c.title}</div>
              <div className="gl-node-meta">
                {c.wave !== null ? `L${c.wave}` : 'L—'} · {c.size}
                {badges ? ` · ${badges}` : ''}
              </div>
            </div>
          ),
        },
      };
    });
    setNodes(nextNodes);
  }, [snapshot.cards, snapshot.agents, wavePositions, errorTargets]);

  const edges: Edge[] = useMemo(() => {
    const list = buildEdges(cards, draftDeps);
    return list.map((e) => {
      const isDraft = e.kind === 'draft';
      const conflict = errors.some(
        (i) => i.rule === 'D001' || i.rule === 'D002' || i.rule === 'D003' || i.rule === 'C006',
      );
      const cls = isDraft ? (conflict && validation && !validation.ok ? 'edge-draft edge-error' : 'edge-draft') : conflict && validation && !validation.ok ? 'edge-saved edge-error' : 'edge-saved';
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        className: cls,
        animated: isDraft,
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
      } as Edge;
    });
  }, [cards, draftDeps, errors, validation]);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setNodes((nds) => applyNodeChanges(changes, nds));
    for (const ch of changes) {
      if (ch.type === 'position' && ch.position && ch.dragging === false) {
        const pos = { x: ch.position.x, y: ch.position.y };
        setPositions((prev) => ({ ...prev, [ch.id]: pos }));
        if (layoutTimer.current) clearTimeout(layoutTimer.current);
        layoutTimer.current = setTimeout(() => {
          const saver2 = opsRef.current.saveLayoutFn ?? ((p: Record<string, { x: number; y: number }>) => saveLayout(apiBase, p));
          saver2(positionsRef.current).catch(() => {});
        }, 500);
      }
    }
  }, [apiBase]);

  const onConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target) return;
      const target = snapshot.cards.find((c) => c.id === conn.target);
      if (target?.locked) {
        setMessage(`卡片 ${conn.target} 已锁定（状态 ${target.status}），其依赖不可编辑`);
        return;
      }
      setMessage(null);
      const next = addDependency(draftDeps, cards, conn.target, conn.source);
      if (next) setDraftDeps(next);
    },
    [snapshot.cards, draftDeps, cards],
  );

  const onEdgesDelete = useCallback(
    (deleted: Edge[]) => {
      let next = draftDeps;
      let any = false;
      for (const e of deleted) {
        const target = snapshot.cards.find((c) => c.id === e.target);
        if (target?.locked) {
          setMessage(`卡片 ${e.target} 已锁定（状态 ${target.status}），依赖不可删除`);
          continue;
        }
        const r = removeDependency(next, cards, e.target, e.source);
        if (r) {
          next = r;
          any = true;
        }
      }
      if (any) setDraftDeps(next);
    },
    [draftDeps, snapshot.cards, cards],
  );

  const discard = useCallback(() => {
    setDraftDeps({});
    setValidation(null);
    setMessage(null);
  }, []);

  const doAutoLayout = useCallback(() => {
    const waves = validation?.waves ?? snapshot.dag.waves;
    const auto = autoLayout(waves);
    setPositions((prev) => ({ ...prev, ...auto }));
    const saver = opsRef.current.saveLayoutFn ?? ((p: Record<string, { x: number; y: number }>) => saveLayout(apiBase, p));
    saver(auto).catch(() => {});
  }, [apiBase, validation, snapshot.dag.waves]);

  const doSave = useCallback(async () => {
    if (!validation?.ok || !dirty || saving) return;
    const deps = changedDeps(cards, draftDeps);
    const baseHashes: Record<string, string> = {};
    for (const id of Object.keys(deps)) {
      const c = snapshot.cards.find((x) => x.id === id);
      if (c) baseHashes[id] = c.cardHash;
    }
    setSaving(true);
    setMessage(null);
    const res = opsRef.current.saveFn ? await opsRef.current.saveFn(deps) : await saveDag(apiBase, baseHashes, deps);
    setSaving(false);
    if (res.status === 200) {
      setDraftDeps({});
      setValidation(null);
      if (res.body?.snapshot && setSnapshot) setSnapshot(res.body.snapshot as BoardSnapshot);
      await refresh();
      setMessage(
        opsRef.current.savedNote
          ? `${opsRef.current.savedNote}（+${res.body?.added?.length ?? 0}/-${res.body?.removed?.length ?? 0}）`
          : `已保存：依赖已回写，波次与关键路径已刷新（+${res.body?.added?.length ?? 0}/-${res.body?.removed?.length ?? 0}）`,
      );
    } else if (res.status === 409) {
      setMessage(`卡片已被其他操作修改（409）：${res.body?.error ?? ''}；已刷新快照并清空草稿`);
      setDraftDeps({});
      setValidation(null);
      await refresh();
    } else if (res.status === 422) {
      setValidation((v) => ({
        ok: false,
        waves: v?.waves ?? [],
        criticalPath: v?.criticalPath ?? [],
        conflicts: res.body?.conflicts ?? v?.conflicts ?? [],
        issues: res.body?.issues ?? [],
        added: res.body?.added ?? [],
        removed: res.body?.removed ?? [],
      }));
      setMessage(`保存被拒绝（422）：${res.body?.error ?? '候选 DAG 存在 error'}`);
    } else if (res.status === 403) {
      setMessage(`拒绝（403）：${res.body?.error ?? ''}`);
    } else {
      setMessage(`保存失败（${res.status}）：${res.body?.error ?? ''}`);
    }
  }, [apiBase, validation, dirty, saving, cards, draftDeps, snapshot.cards, setSnapshot, refresh]);

  // Warn before leaving with unsaved draft
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const canSave = dirty && !!validation?.ok && !saving;

  return (
    <div className="dag-view">
      <div className="dag-toolbar">
        <span className={`draft-pill ${dirty ? 'draft-dirty' : ''}`}>{dirty ? `草稿 ${formatDiff(diff)}` : '无未保存改动'}</span>
        <span className={`valid-pill ${!dirty ? '' : validation ? (validation.ok ? 'valid-ok' : 'valid-bad') : 'valid-wait'}`}>
          {!dirty ? '—' : validation ? (validation.ok ? '✓ 校验通过' : `✗ ${errors.length} 个阻断`) : '校验中…'}
        </span>
        <button className="btn" onClick={doAutoLayout}>
          自动布局
        </button>
        <button className="btn btn-primary" onClick={doSave} disabled={!canSave}>
          {saving ? '保存中…' : '保存'}
        </button>
        <button className="btn" onClick={discard} disabled={!dirty}>
          放弃
        </button>
        {Object.keys(draftDeps).length === 0 && dirty ? <span className="dag-note">（草稿与快照一致）</span> : null}
      </div>
      {message ? <div className="dag-message">{message}</div> : null}
      {dirty && (errors.length > 0 || warnings.length > 0) ? <IssueBanner issues={[...errors, ...warnings]} /> : null}
      {dirty && validation ? (
        <div className="dag-preview">
          预览波次：{validation.waves.map((w) => `L${w.level}[${w.cards.join(' ')}]`).join(' → ')}
          {validation.criticalPath.length ? ` · 关键路径 ${validation.criticalPath.join(' → ')}` : ''}
        </div>
      ) : null}
      <div className="dag-canvas">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onConnect={onConnect}
          onEdgesDelete={onEdgesDelete}
          onNodeClick={(_e, n) => {
            const c = snapshot.cards.find((x) => x.id === n.id);
            if (c) onSelectCard(c);
          }}
          deleteKeyCode={['Backspace', 'Delete']}
          fitView
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={20} />
          <Controls />
        </ReactFlow>
      </div>
      <div className="dag-legend">
        {legendText ?? '实线 = 已保存依赖 · 虚线 = 草稿新增 · 红色 = 冲突/成环 · 🔒 = 依赖已锁定（in_progress 及之后的状态不可改 depends_on）· 拖动节点只改布局'}
      </div>
    </div>
  );
}
