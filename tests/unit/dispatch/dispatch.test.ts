import { describe, it, expect } from 'vitest';
import { checkDispatch, nextCandidates } from '../../../src/core/dispatch/ready';
import { renderDispatchPacket } from '../../../src/core/dispatch/packet';
import { defaultConfig } from '../../../src/core/config/schema';
import type { Card, CardStatus } from '../../../src/core/model/card';
import type { Spec } from '../../../src/core/model/spec';
import type { AgentRuntimeFile } from '../../../src/core/model/agent';

function card(id: string, over: Partial<Card> = {}): Card {
  return {
    id,
    title: `Card ${id}`,
    type: 'feature',
    status: 'ready',
    risk: 'medium',
    size: 'M',
    dependsOn: [],
    writeScope: [`src/${id.toLowerCase()}/**`],
    readOnly: [],
    contractRefs: [],
    acceptance: [{ id: 'AC1', text: '返回 200', verify: 'manual' }],
    verifyCommands: ['npm test'],
    outOfScope: ['x'],
    plan: { required: false },
    body: '',
    filePath: '',
    rawData: {},
    ...over,
  };
}

const config = defaultConfig();
const now = new Date('2026-12-20T11:15:00+08:00');
const freshAgent: AgentRuntimeFile = {
  card: 'T9',
  agent: 'claude',
  state: 'working',
  started_at: '2026-12-20T11:00:00+08:00',
  heartbeat_at: '2026-12-20T11:14:30+08:00',
};

function baseInput(over: any = {}) {
  return {
    card: card('T2'),
    cards: [card('T2')],
    config,
    now,
    agents: [] as AgentRuntimeFile[],
    cardCheckErrorCount: 0,
    specs: {} as Record<string, { status: string; version: number }>,
    planExists: false,
    planApproved: false,
    ...over,
  };
}

describe('dispatch: readiness checks', () => {
  it('passes for a ready card with no blockers', () => {
    const r = checkDispatch(baseInput());
    expect(r.ok).toBe(true);
    expect(r.blockers).toEqual([]);
  });

  it('blocks non-forceable problems: card check errors, deps, status, plan gate, contract drift', () => {
    expect(checkDispatch(baseInput({ cardCheckErrorCount: 2 })).blockers[0]).toMatchObject({ forceable: false });
    const deps = checkDispatch(
      baseInput({
        card: card('T2', { dependsOn: ['T1'] }),
        cards: [card('T2', { dependsOn: ['T1'] }), card('T1', { status: 'ready' })],
      }),
    );
    expect(deps.ok).toBe(false);
    expect(deps.blockers.some((b) => b.message.includes('依赖未完成') && !b.forceable)).toBe(true);
    expect(checkDispatch(baseInput({ card: card('T2', { status: 'backlog' }) })).blockers.some((b) => b.message.includes('ready/planned'))).toBe(true);
    const plan = checkDispatch(baseInput({ card: card('T2', { plan: { required: true } }), planExists: true, planApproved: false }));
    expect(plan.blockers.some((b) => b.message.includes('plan approve') && !b.forceable)).toBe(true);
    const drift = checkDispatch(baseInput({ card: card('T2', { contractRefs: [{ spec: 'order-export', version: 1 }] }), specs: { 'order-export': { status: 'frozen', version: 2 } } }));
    expect(drift.blockers.some((b) => b.message.includes('不一致') && !b.forceable)).toBe(true);
  });

  it('marks WIP, slot and same-wave conflict as forceable blockers', () => {
    const wipCfg = { ...config, wip: { in_progress: 1, in_review: 3 } };
    const wip = checkDispatch(baseInput({ config: wipCfg, cards: [card('T2'), card('T0', { status: 'in_progress' })] }));
    expect(wip.blockers.some((b) => b.message.includes('WIP 已满') && b.forceable)).toBe(true);

    const slotCfg = { ...config, agents: { ...config.agents, max_total: 1 } };
    const slot = checkDispatch(baseInput({ config: slotCfg, agents: [freshAgent] }));
    expect(slot.blockers.some((b) => b.message.includes('槽位已满') && b.forceable)).toBe(true);
    // stale agent frees the slot
    const stale = checkDispatch(baseInput({ config: slotCfg, agents: [{ ...freshAgent, heartbeat_at: '2026-12-20T10:00:00+08:00' }] }));
    expect(stale.ok).toBe(true);

    const conflict = checkDispatch(baseInput({ cards: [card('T2'), card('T3', { writeScope: ['src/t2/**'] })] }));
    expect(conflict.blockers.some((b) => b.message.includes('写入范围冲突') && b.forceable)).toBe(true);
  });
});

describe('dispatch: next candidates', () => {
  it('sorts by wave → critical → id and filters unfinished deps & conflicts', () => {
    const cards = [
      card('T1', { status: 'merged' }),
      card('T2', { dependsOn: ['T1'], writeScope: ['src/a/**'] }),
      card('T3', { dependsOn: ['T1'], writeScope: ['src/a/**'] }), // conflicts with T2
      card('T4', { status: 'ready' }), // wave 1
      card('T5', { dependsOn: ['T6'] }), // dep not done
      card('T6', { status: 'planned' }),
    ];
    const res = nextCandidates(cards, config);
    expect(res.wipFull).toBe(false);
    const ids = res.candidates.map((c) => c.card.id);
    expect(ids).toContain('T4');
    expect(ids).toContain('T2');
    expect(ids).not.toContain('T5');
    expect(ids.indexOf('T4')).toBeLessThan(ids.indexOf('T2'));
    // T2/T3 conflict: only the first (critical) is kept
    expect(ids.filter((x) => x === 'T2' || x === 'T3').length).toBe(1);
    expect(res.candidates.find((c) => c.card.id === 'T2')?.critical).toBe(true);
  });

  it('returns wipFull when in-progress cards hit the WIP limit', () => {
    const cfg = { ...config, wip: { in_progress: 1, in_review: 3 } };
    const res = nextCandidates([card('T1', { status: 'in_progress' }), card('T2')], cfg);
    expect(res.wipFull).toBe(true);
    expect(res.candidates).toEqual([]);
  });
});

describe('dispatch: packet rendering', () => {
  it('contains the eight sections, scope ownership, workflow steps, breaker and context index', () => {
    const spec: Spec = {
      id: 'order-export',
      title: '订单导出',
      version: 1,
      status: 'frozen',
      body: '## 4. 接口与数据契约\nGET /orders/export 返回 CSV\n\n## 5. 边界与错误处理\n空结果仅表头\n',
      sections: [
        { number: 4, title: '接口与数据契约', content: 'GET /orders/export 返回 CSV\n' },
        { number: 5, title: '边界与错误处理', content: '空结果仅表头\n' },
      ],
      filePath: '.gatelane/specs/order-export.md',
      raw: '',
      data: {},
    };
    const c = card('T2', {
      title: 'Backend CSV export core',
      dependsOn: ['T1'],
      contractRefs: [{ spec: 'order-export', version: 1 }],
      writeScope: ['src/features/order-export/exportCsv.ts'],
      readOnly: ['src/features/order-export/columns.ts'],
      acceptance: [
        { id: 'AC1', text: '返回 200', verify: 'cmd:0' },
        { id: 'AC2', text: '人工确认 403', verify: 'manual' },
      ],
      plan: { required: true },
    });
    const md = renderDispatchPacket({
      card: c,
      rawCard: '---\nid: T2\n---\n## 目标与背景\n正文',
      specs: [spec],
      config,
      branch: 'feat/t2-backend-csv-export-core',
      worktree: '../order-service-wt-T2',
      now: new Date('2026-12-20T11:00:00+08:00'),
    });
    for (const h of ['## 1. 任务卡', '## 2. 冻结契约（禁止修改）', '## 3. 文件所有权', '## 4. 验证与验收', '## 5. 工作流程（必须按顺序）', '## 6. 熔断（触发任一立即停止并汇报）', '## 7. 交付物', '## 8. 上下文索引']) {
      expect(md).toContain(h);
    }
    expect(md).toContain('order-export @ v1');
    expect(md).toContain('GET /orders/export 返回 CSV');
    expect(md).toContain('src/features/order-export/exportCsv.ts');
    expect(md).toContain('gatelane ac confirm T2 AC2 --by <you>');
    expect(md).toContain('feat/t2-backend-csv-export-core');
    expect(md).toContain('plan.required=true');
    expect(md).toContain('gatelane gate pr --card T2');
  });
});
