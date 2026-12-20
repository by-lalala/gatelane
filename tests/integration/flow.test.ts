import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeTempDir, cleanupDir, runCli, runCliJson, initGitRepo, writeFiles, distCli, git } from '../helpers/repo';

const CARD_T2 = [
  '---',
  'id: T2',
  'title: Flow demo feature',
  'type: feature',
  'status: planned',
  'risk: low',
  'size: S',
  'depends_on: []',
  'write_scope:',
  '  - src/**',
  'read_only: []',
  'contract_refs: []',
  'acceptance:',
  '  - id: AC1',
  '    text: "返回 0"',
  '    verify: "cmd:0"',
  'verify_commands:',
  '  - node -v',
  'estimated_files: 1',
  'out_of_scope:',
  '  - 不改前端',
  'reviewer: null',
  'plan:',
  '  required: false',
  '  approved_by: null',
  '  approved_at: null',
  '---',
  '',
  '## 目标与背景',
  'flow demo',
  '',
].join('\n');

const PLAN = ['---', 'id: T2', 'card: T2', 'status: draft', 'approved_by: null', 'approved_at: null', '---', '', '## 实施计划', '1. 修改文件：src/demo.mjs', '2. 先写失败测试', '3. 实现', '4. 验证命令：node -v', '', '## 风险与应对', '- 无', ''].join('\n');

describe('integration: flow commands (built-in feature-standard)', () => {
  it('check / start / advance / fail→escalate / self_check / gate / wait_for reconcile / abort', async () => {
    const dir = await makeTempDir('gl-i-flow-');
    try {
      writeFiles(dir, {
        'README.md': '# demo\n',
        '.gitignore': 'node_modules/\n',
        '.gatelane/cards/T2-feature-demo.md': CARD_T2,
      });
      initGitRepo(dir);
      expect(runCli(dir, ['init']).status).toBe(0);
      // re-commit after init so flows/prompts are in HEAD for the gate diff and prompt checks
      git(dir, 'add', '-A');
      git(dir, 'commit', '-m', 'chore: init gatelane');

      const list = runCliJson(dir, ['flow', 'list']);
      expect(list.res.status).toBe(0);
      expect(list.json.data.flows.map((f: any) => f.id).sort()).toEqual(['bugfix-standard', 'feature-standard']);

      const check = runCliJson(dir, ['flow', 'check']);
      expect(check.res.status).toBe(0);
      expect(check.json.ok).toBe(true);

      // broken template missing gate/human → F010 error, exit 1
      fs.writeFileSync(
        path.join(dir, '.gatelane', 'flows', 'bad.yaml'),
        ['version: 1', 'id: bad', 'trigger: manual', 'entry: a', 'steps:', '  - id: a', '    actor: worker', '    action: run_agent', '    prompt: .gatelane/prompts/plan.md', '    terminal: true', ''].join('\n'),
        'utf8',
      );
      const bad = runCliJson(dir, ['flow', 'check', 'bad']);
      expect(bad.res.status).toBe(1);
      expect(bad.json.issues.some((i: any) => i.rule === 'F010')).toBe(true);
      fs.rmSync(path.join(dir, '.gatelane', 'flows', 'bad.yaml'));

      // start auto-matches feature-standard
      const start = runCliJson(dir, ['flow', 'start', 'T2']);
      expect(start.res.status).toBe(0);
      expect(start.json.data.runtime).toMatchObject({ flowId: 'feature-standard', step: 'plan', status: 'waiting_agent', attempt: 1 });

      // duplicate start rejected while active
      const dup = runCliJson(dir, ['flow', 'start', 'T2']);
      expect(dup.res.status).toBe(1);

      // plan requires approval before --pass
      const noApproval = runCliJson(dir, ['flow', 'advance', 'T2', '--pass']);
      expect(noApproval.res.status).toBe(1);
      expect(noApproval.json.issues[0].message).toContain('plan_approved');

      fs.writeFileSync(path.join(dir, '.gatelane', 'plans', 'T2.md'), PLAN, 'utf8');
      expect(runCli(dir, ['plan', 'approve', 'T2', '--by', 'tester']).status).toBe(0);
      const passed = runCliJson(dir, ['flow', 'advance', 'T2', '--pass', '--by', 'tester']);
      expect(passed.res.status).toBe(0);
      expect(passed.json.data.runtime).toMatchObject({ step: 'implement', status: 'waiting_agent', attempt: 1 });

      // fail twice → escalated at max_attempts 2
      const f1 = runCliJson(dir, ['flow', 'advance', 'T2', '--fail', '--note', '测试仍失败']);
      expect(f1.json.data.runtime).toMatchObject({ step: 'implement', attempt: 2, status: 'waiting_agent' });
      const f2 = runCliJson(dir, ['flow', 'advance', 'T2', '--fail']);
      expect(f2.json.data.runtime).toMatchObject({ step: 'implement', status: 'escalated' });
      const status = runCliJson(dir, ['flow', 'status', 'T2']);
      expect(status.json.data.runtime.status).toBe('escalated');

      // human resolves → pass continues into self_check (gatelane verify via GATELANE_BIN) → ai_review
      const env = { GATELANE_BIN: distCli };
      const resumed = runCliJson(dir, ['flow', 'advance', 'T2', '--pass', '--by', 'tester'], env);
      expect(resumed.res.status).toBe(0);
      expect(resumed.json.data.runtime).toMatchObject({ step: 'ai_review', status: 'waiting_agent' });
      expect(fs.existsSync(path.join(dir, '.gatelane', 'evidence', 'T2', 'verify.json'))).toBe(true);

      // ai_review pass → gate (tool run_command) passes → human_review wait_for
      const afterGate = runCliJson(dir, ['flow', 'advance', 'T2', '--pass', '--by', 'tester'], env);
      expect(afterGate.res.status).toBe(0);
      expect(afterGate.json.data.runtime).toMatchObject({ step: 'human_review', status: 'waiting_human' });
      expect(fs.readdirSync(path.join(dir, '.gatelane', 'generated', 'gate')).some((n) => n.startsWith('T2-'))).toBe(true);

      // review record approve → flow status reconciles wait_for → merge step
      expect(runCli(dir, ['review', 'record', 'T2', '--by', 'tester', '--approve']).status).toBe(0);
      const reconciled = runCliJson(dir, ['flow', 'status', 'T2']);
      expect(reconciled.json.data.runtime).toMatchObject({ step: 'merge', status: 'waiting_human' });
      expect(reconciled.json.data.runtime.history.some((h: any) => h.step === 'human_review' && h.status === 'passed')).toBe(true);

      // abort leaves card status untouched
      const abort = runCliJson(dir, ['flow', 'abort', 'T2', '--reason', '手工收尾']);
      expect(abort.res.status).toBe(0);
      expect(abort.json.data.runtime.status).toBe('aborted');
      expect(fs.readFileSync(path.join(dir, '.gatelane', 'cards', 'T2-feature-demo.md'), 'utf8')).toContain('status: planned');

      const flowEvents = fs
        .readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l))
        .filter((e) => e.event === 'flow_step' && e.card === 'T2');
      const statuses = new Set(flowEvents.map((e) => e.data.status));
      expect(statuses.has('started')).toBe(true);
      expect(statuses.has('passed')).toBe(true);
      expect(statuses.has('failed')).toBe(true);
      expect(statuses.has('escalated')).toBe(true);
      expect(statuses.has('aborted')).toBe(true);

      // after abort, start again works
      const restart = runCliJson(dir, ['flow', 'start', 'T2', '--flow', 'feature-standard']);
      expect(restart.res.status).toBe(0);
      expect(restart.json.data.runtime.step).toBe('plan');
    } finally {
      cleanupDir(dir);
    }
  });

  it('flow start rejects unknown --flow and card in wrong status', async () => {
    const dir = await makeTempDir('gl-i-flow2-');
    try {
      writeFiles(dir, { 'README.md': '# demo\n', '.gatelane/cards/T2-feature-demo.md': CARD_T2 });
      initGitRepo(dir);
      runCli(dir, ['init']);
      const unknown = runCliJson(dir, ['flow', 'start', 'T2', '--flow', 'nope']);
      expect(unknown.res.status).toBe(1);
      expect(fs.readFileSync(path.join(dir, '.gatelane', 'cards', 'T2-feature-demo.md'), 'utf8')).toBe(CARD_T2);
      fs.writeFileSync(path.join(dir, '.gatelane', 'cards', 'T2-feature-demo.md'), CARD_T2.replace('status: planned', 'status: backlog'), 'utf8');
      const wrongStatus = runCliJson(dir, ['flow', 'start', 'T2']);
      expect(wrongStatus.res.status).toBe(1);
      expect(wrongStatus.json.data.status).toBe('backlog');
    } finally {
      cleanupDir(dir);
    }
  });
});
