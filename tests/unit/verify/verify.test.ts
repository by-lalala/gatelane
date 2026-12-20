import { describe, it, expect } from 'vitest';
import { runVerify, tailOutput } from '../../../src/core/verify/run';
import { reconcileAc, allAcPassed } from '../../../src/core/verify/ac';
import { parseManualYaml, serializeManual, upsertManualConfirmation, parseVerifyJson } from '../../../src/core/verify/evidence';
import type { Card } from '../../../src/core/model/card';
import type { VerifyEvidence } from '../../../src/core/model/evidence';

const card: Card = {
  id: 'T2',
  title: 'demo',
  type: 'feature',
  status: 'in_progress',
  risk: 'medium',
  size: 'M',
  dependsOn: [],
  writeScope: ['src/a.ts'],
  readOnly: [],
  contractRefs: [],
  acceptance: [
    { id: 'AC1', text: '返回 200', verify: 'cmd:0' },
    { id: 'AC2', text: '写入日志', verify: 'cmd:1' },
    { id: 'AC3', text: '人工确认 403', verify: 'manual' },
  ],
  verifyCommands: ['npm test', 'npm run lint'],
  outOfScope: ['x'],
  plan: { required: false },
  body: '',
  filePath: 'T2.md',
  rawData: {},
};

describe('verify: run & evidence', () => {
  it('collects exit codes, durations, tail output and marks passed', async () => {
    const runner = async (cmd: string) => ({ exitCode: cmd === 'npm test' ? 0 : 0, output: 'line1\nline2\nTests 5 passed (5)', durationMs: 12, timedOut: false });
    const started = new Date('2026-12-20T11:20:00+08:00');
    const finished = new Date('2026-12-20T11:21:05+08:00');
    let calls = 0;
    const ev = await runVerify({
      card,
      cwd: '/repo',
      timeoutSeconds: 60,
      tailLines: 2,
      headSha: 'abc123',
      branch: 'feat/t2',
      now: () => (calls++ === 0 ? started : finished),
      runner,
    });
    expect(ev.passed).toBe(true);
    expect(ev.head_sha).toBe('abc123');
    expect(ev.branch).toBe('feat/t2');
    expect(ev.commands).toHaveLength(2);
    expect(ev.commands[0]).toMatchObject({ index: 0, cmd: 'npm test', exit_code: 0, duration_ms: 12 });
    expect(ev.commands[0].output_tail).toBe('line2\nTests 5 passed (5)');
    expect(ev.started_at).toContain('2026-12-20T11:20:00');
    expect(JSON.parse(JSON.stringify(ev))).toEqual(ev);
  });

  it('fails when any command exits non-zero', async () => {
    const runner = async (cmd: string) => ({ exitCode: cmd === 'npm run lint' ? 2 : 0, output: 'err', durationMs: 5, timedOut: false });
    const ev = await runVerify({ card, cwd: '/repo', timeoutSeconds: 60, tailLines: 5, headSha: 'abc', branch: 'b', runner });
    expect(ev.passed).toBe(false);
    expect(ev.commands[1].exit_code).toBe(2);
  });

  it('records timeout as failure with timed_out flag', async () => {
    const runner = async () => ({ exitCode: 0, output: 'hung', durationMs: 60000, timedOut: true });
    const ev = await runVerify({ card, cwd: '/repo', timeoutSeconds: 1, tailLines: 5, headSha: 'abc', branch: 'b', runner });
    expect(ev.passed).toBe(false);
    expect(ev.commands[0].exit_code).toBe(124);
    expect(ev.commands[0].timed_out).toBe(true);
    expect(ev.commands[0].output_tail).toContain('命令超时');
  });

  it('tailOutput keeps last N lines without trailing newline', () => {
    expect(tailOutput('a\nb\nc\n', 2)).toBe('b\nc');
  });
});

describe('verify: AC reconciliation & manual evidence', () => {
  const evidence: VerifyEvidence = {
    card: 'T2',
    head_sha: 'abc',
    branch: 'b',
    started_at: '',
    finished_at: '',
    passed: true,
    commands: [
      { index: 0, cmd: 'npm test', exit_code: 0, duration_ms: 1, output_tail: '' },
      { index: 1, cmd: 'npm run lint', exit_code: 0, duration_ms: 1, output_tail: '' },
    ],
  };

  it('reports PASS, PENDING and MISSING states', () => {
    const recs = reconcileAc(card, evidence, null);
    expect(recs.map((r) => r.status)).toEqual(['PASS', 'PASS', 'PENDING']);
    expect(recs[2].detail).toContain('gatelane ac confirm T2 AC3');
    expect(allAcPassed(recs)).toBe(false);
    const missing = reconcileAc(card, null, null);
    expect(missing[0].status).toBe('MISSING');
    const failed = reconcileAc(card, { ...evidence, passed: false }, null);
    expect(failed[0].status).toBe('FAIL');
    const badIdx = reconcileAc({ ...card, acceptance: [{ id: 'AC1', text: 'x', verify: 'cmd:7' }] }, evidence, null);
    expect(badIdx[0].status).toBe('FAIL');
    expect(parseVerifyJson('not json')).toBeNull();
    expect(parseVerifyJson(JSON.stringify(evidence))?.passed).toBe(true);
  });

  it('upserts manual confirmations without duplicates and round-trips yaml', () => {
    let manual = upsertManualConfirmation(null, 'T2', 'AC3', 'stuart', '403 实测', new Date('2026-12-20T11:30:00+08:00'));
    expect(manual.confirmations).toHaveLength(1);
    manual = upsertManualConfirmation(manual, 'T2', 'AC3', 'stuart', '重新确认', new Date('2026-12-20T11:35:00+08:00'));
    expect(manual.confirmations).toHaveLength(1);
    expect(manual.confirmations[0].note).toBe('重新确认');
    const yamlText = serializeManual(manual);
    const parsed = parseManualYaml(yamlText, 'T2');
    expect(parsed?.confirmations[0]).toMatchObject({ ac: 'AC3', confirmed_by: 'stuart', note: '重新确认' });
    const recs = reconcileAc(card, evidence, parsed);
    expect(allAcPassed(recs)).toBe(true);
  });
});
