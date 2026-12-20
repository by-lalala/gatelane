import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { READ_ONLY_TOOLS, callTool, createGatelaneTraeServer, type TraeToolIO, type GateReportSummary } from '../../../packages/trae-mcp/src/index';
import { repoRoot } from '../../helpers/repo';

function makeIO(over: Partial<TraeToolIO> = {}): TraeToolIO {
  return {
    exec: async (args) => {
      if (args[0] === 'status') return { exitCode: 0, stdout: JSON.stringify({ ok: true, command: 'status', data: { counts: { ready: 1 } }, issues: [] }), stderr: '' };
      if (args[0] === 'next') return { exitCode: 0, stdout: JSON.stringify({ ok: true, command: 'next', data: { candidates: [{ id: 'T4', wave: 3 }] }, issues: [] }), stderr: '' };
      return { exitCode: 2, stdout: '', stderr: 'unknown' };
    },
    readLatestGateReport: () => null,
    readBoardLock: () => null,
    isPidAlive: () => true,
    configPort: 4173,
    ...over,
  };
}

describe('trae-mcp: read-only tools', () => {
  it('exposes exactly the four read-only tools', () => {
    expect([...READ_ONLY_TOOLS].sort()).toEqual(['gatelane_board_url', 'gatelane_gate_report', 'gatelane_next', 'gatelane_status']);
    const srv = createGatelaneTraeServer(makeIO());
    expect(srv.name).toBe('gatelane');
    expect(srv.tools.map((t) => t.name).sort()).toEqual([...READ_ONLY_TOOLS].sort());
    expect(srv.tools.every((t) => t.description.includes('只读') || t.description.includes('查看') || t.description.includes('返回') || t.description.includes('读取'))).toBe(true);
  });

  it('gatelane_status / gatelane_next pass --json and parse the envelope', async () => {
    const calls: string[][] = [];
    const io = makeIO({
      exec: async (args) => {
        calls.push(args);
        return args[0] === 'status'
          ? { exitCode: 0, stdout: JSON.stringify({ ok: true, command: 'status', data: { project: 'order-service' }, issues: [] }), stderr: '' }
          : { exitCode: 0, stdout: JSON.stringify({ ok: true, command: 'next', data: { candidates: [{ id: 'T4' }] }, issues: [] }), stderr: '' };
      },
    });
    const s = await callTool('gatelane_status', {}, io);
    expect(s).toMatchObject({ ok: true, tool: 'gatelane_status', data: { project: 'order-service' } });
    const n = await callTool('gatelane_next', { n: 2 }, io);
    expect(calls).toEqual([['status', '--json'], ['next', '--json', '--n', '2']]);
    expect(n.data).toEqual({ candidates: [{ id: 'T4' }] });
  });

  it('handles non-zero exit, non-JSON output and missing gatelane gracefully', async () => {
    const nonJson = await callTool('gatelane_status', {}, makeIO({ exec: async () => ({ exitCode: 1, stdout: '✗ not found', stderr: '' }) }));
    expect(nonJson.ok).toBe(false);
    expect(nonJson.error).toContain('不是合法 JSON');
    const failedEnvelope = await callTool('gatelane_next', {}, makeIO({ exec: async () => ({ exitCode: 1, stdout: JSON.stringify({ ok: false, command: 'next', data: null, issues: [{ rule: 'X', message: 'bad' }] }), stderr: '' }) }));
    expect(failedEnvelope.ok).toBe(false);
    expect(failedEnvelope.issues).toHaveLength(1);
    const missing = await callTool('gatelane_status', {}, makeIO({ exec: async () => { throw new Error('spawn ENOENT'); } }));
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain('无法执行 gatelane');
  });

  it('gatelane_gate_report reads latest report, requires card, reports absence', async () => {
    const report: GateReportSummary = { card: 'T2', passed: true, head: 'abc1234', generatedAt: '2026-12-20T11:35:00+08:00', violations: [] };
    const io = makeIO({ readLatestGateReport: (card) => (card === 'T2' ? report : null) });
    const ok = await callTool('gatelane_gate_report', { card: 'T2' }, io);
    expect(ok).toMatchObject({ ok: true, tool: 'gatelane_gate_report', data: report });
    const none = await callTool('gatelane_gate_report', { card: 'T9' }, io);
    expect(none.ok).toBe(false);
    expect(none.error).toContain('暂无 gate 报告');
    const noCard = await callTool('gatelane_gate_report', {}, io);
    expect(noCard.ok).toBe(false);
    expect(noCard.error).toContain('缺少参数 card');
  });

  it('gatelane_board_url prefers board.lock, falls back to config port, flags dead pid', async () => {
    const withLock = await callTool('gatelane_board_url', {}, makeIO({ readBoardLock: () => ({ pid: 99, port: 4567 }), isPidAlive: () => true }));
    expect(withLock.data).toMatchObject({ url: 'http://127.0.0.1:4567', port: 4567, running: true, source: 'lock' });
    const dead = await callTool('gatelane_board_url', {}, makeIO({ readBoardLock: () => ({ pid: 99, port: 4567 }), isPidAlive: () => false }));
    expect(dead.data).toMatchObject({ url: 'http://127.0.0.1:4567', running: false, source: 'lock' });
    expect((dead.data as any).hint).toContain('gatelane board');
    const fallback = await callTool('gatelane_board_url', {}, makeIO());
    expect(fallback.data).toMatchObject({ url: 'http://127.0.0.1:4173', port: 4173, running: false, source: 'config' });
  });

  it('rejects unknown or write-like tool names', async () => {
    const r = await callTool('gatelane_card_move', {}, makeIO());
    expect(r.ok).toBe(false);
    expect(r.error).toContain('不是只读工具');
  });

  it('package source contains no write operations and SKILL.md has the four steps + forbidden list', () => {
    const srcDir = path.join(repoRoot, 'packages', 'trae-mcp', 'src');
    for (const f of fs.readdirSync(srcDir)) {
      const text = fs.readFileSync(path.join(srcDir, f), 'utf8');
      expect(text, f).not.toMatch(/writeFile|appendFile|rmSync|unlink|mkdir/);
      expect(text, f).not.toMatch(/['"](dispatch|verify|card['"],\s*['"]move|gate['"],\s*['"]pr)['"]/);
    }
    const skill = fs.readFileSync(path.join(repoRoot, 'examples', 'skills', 'gatelane', 'SKILL.md'), 'utf8');
    for (const kw of ['spec-clarify.md', 'split-cards.md', 'card import', '--dry-run', 'dispatch', 'agent report', 'verify', 'gate pr', '禁止事项', '不要绕过人工确认', '门禁未通过不得声称完成']) {
      expect(skill).toContain(kw);
    }
  });
});
