import { describe, it, expect } from 'vitest';
import { evaluateAgent } from '../../../src/core/agents/heartbeat';
import { upsertAgentRuntime, parseAgentRuntime, isValidAgentState } from '../../../src/core/agents/runtime';
import { summarizeAgents, occupiedSlots } from '../../../src/core/agents/status';
import { defaultConfig } from '../../../src/core/config/schema';
import type { AgentRuntimeFile } from '../../../src/core/model/agent';

const config = defaultConfig();
config.board.heartbeat_ttl_seconds = 120;
const now = new Date('2026-12-20T11:15:00+08:00');

function rt(over: Partial<AgentRuntimeFile> = {}): AgentRuntimeFile {
  return {
    card: 'T2',
    agent: 'claude',
    state: 'working',
    step: '实现 AC1',
    started_at: '2026-12-20T11:02:11+08:00',
    heartbeat_at: '2026-12-20T11:14:30+08:00',
    ...over,
  };
}

describe('agents: heartbeat evaluation', () => {
  it('working when active and heartbeat within TTL (boundary inclusive)', () => {
    const ev = evaluateAgent(rt(), now, 120);
    expect(ev.alive).toBe(true);
    expect(ev.stale).toBe(false);
    expect(ev.occupied).toBe(true);
    expect(ev.category).toBe('working');
    const edge = evaluateAgent(rt({ heartbeat_at: '2026-12-20T11:13:00+08:00' }), now, 120);
    expect(edge.alive).toBe(true);
  });

  it('stale after TTL and does not occupy a slot', () => {
    const ev = evaluateAgent(rt({ heartbeat_at: '2026-12-20T11:10:00+08:00' }), now, 120);
    expect(ev.alive).toBe(false);
    expect(ev.stale).toBe(true);
    expect(ev.occupied).toBe(false);
    expect(ev.category).toBe('stale');
  });

  it('waiting_approval and blocked occupy slots but do not count as working', () => {
    const waiting = evaluateAgent(rt({ state: 'waiting_approval' }), now, 120);
    expect(waiting.alive).toBe(false);
    expect(waiting.occupied).toBe(true);
    expect(waiting.category).toBe('waiting_approval');
    const blocked = evaluateAgent(rt({ state: 'blocked' }), now, 120);
    expect(blocked.occupied).toBe(true);
    expect(blocked.category).toBe('blocked');
    expect(blocked.alive).toBe(false);
  });

  it('exited never occupies a slot', () => {
    const ev = evaluateAgent(rt({ state: 'exited', exit_code: 3 }), now, 120);
    expect(ev.occupied).toBe(false);
    expect(ev.category).toBe('exited');
    expect(ev.alive).toBe(false);
  });
});

describe('agents: runtime & summary', () => {
  it('upsert preserves started_at, detects state change and first report', () => {
    const first = upsertAgentRuntime({ card: 'T2', agent: 'claude', state: 'claimed', now });
    expect(first.firstReport).toBe(true);
    expect(first.stateChanged).toBe(true);
    const tick = upsertAgentRuntime({ existing: { ...first.file, heartbeat_at: '2026-12-20T11:14:00+08:00' }, card: 'T2', agent: 'claude', state: 'claimed', now });
    expect(tick.stateChanged).toBe(false);
    expect(tick.file.started_at).toBe(first.file.started_at);
    const moved = upsertAgentRuntime({ existing: first.file, card: 'T2', agent: 'claude', state: 'working', step: '写测试', now });
    expect(moved.stateChanged).toBe(true);
    expect(moved.file.step).toBe('写测试');
    expect(moved.file.started_at).toBe(first.file.started_at);
  });

  it('parseAgentRuntime rejects invalid JSON; isValidAgentState validates enum', () => {
    expect(parseAgentRuntime('not json')).toBeNull();
    expect(parseAgentRuntime('{"foo":1}')).toBeNull();
    expect(parseAgentRuntime(JSON.stringify(rt()))?.card).toBe('T2');
    expect(isValidAgentState('working')).toBe(true);
    expect(isValidAgentState('dancing')).toBe(false);
  });

  it('summarizes slots and warns on duplicate card runtime files', () => {
    const files = [
      rt({ card: 'T2', state: 'working' }),
      rt({ card: 'T3', state: 'testing', agent: 'codex' }),
      rt({ card: 'T4', state: 'blocked' }),
      rt({ card: 'T5', state: 'working', heartbeat_at: '2026-12-20T10:00:00+08:00' }),
      rt({ card: 'T6', state: 'exited' }),
      rt({ card: 'T2', state: 'working', agent: 'claude-2', heartbeat_at: '2026-12-20T11:14:59+08:00' }),
    ];
    const s = summarizeAgents(files, config, now);
    expect(s.slots.working).toBe(2);
    expect(s.slots.used).toBe(3); // T2, T3, T4(blocked); T5 stale and T6 exited do not occupy
    expect(s.slots.total).toBe(3);
    expect(s.slots.stale).toBe(1);
    expect(s.slots.blocked).toBe(1);
    expect(s.slots.exited).toBe(1);
    expect(s.warnings.length).toBe(1);
    expect(s.agents.find((a) => a.card === 'T2')?.agent).toBe('claude-2');
    expect(occupiedSlots(files.map((f) => (f.card === 'T2' ? { ...f, heartbeat_at: '2026-12-20T11:14:59+08:00' } : f)), config, now)).toBeGreaterThanOrEqual(3);
  });
});
