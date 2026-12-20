import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import { checkFlowTemplate } from '../../../src/core/flow/check';
import { parseFlowTemplateRaw, matchTemplates, flowHash } from '../../../src/core/flow/templates';
import { startFlow, advanceFlow, reconcileFlow, type FlowIO } from '../../../src/core/flow/run';
import type { GatelaneEvent } from '../../../src/core/model/event';
import type { FlowRuntime, FlowTemplate } from '../../../src/core/model/flow';
import { repoRoot } from '../../helpers/repo';

const featureRaw = fs.readFileSync(path.join(repoRoot, 'templates', 'flows', 'feature-standard.yaml'), 'utf8');
const bugfixRaw = fs.readFileSync(path.join(repoRoot, 'templates', 'flows', 'bugfix-standard.yaml'), 'utf8');
const featureTpl = parseFlowTemplateRaw(featureRaw, 'feature-standard.yaml').template as FlowTemplate;

function baseTemplate(): FlowTemplate {
  return {
    version: 1,
    id: 'demo',
    name: 'Demo',
    description: 'demo flow',
    when: { cardType: ['feature'], risk: ['low'] },
    trigger: 'manual',
    entry: 'a',
    defaults: { max_attempts: 2, timeout_minutes: 10 },
    steps: [
      { id: 'a', actor: 'worker', action: 'run_agent', prompt: '.gatelane/prompts/plan.md', outputs: ['plan'], next: 'b', timeout_minutes: 5 },
      { id: 'b', actor: 'ci', action: 'run_command', command: 'gatelane verify ${card}', outputs: ['evidence'], on_pass: 'c', on_fail: { goto: 'a', max_attempts: 2, else: 'abort' } },
      { id: 'c', actor: 'tool', action: 'run_command', command: 'gatelane gate pr --card ${card}', outputs: ['gate_report'], on_pass: 'd', on_fail: { goto: 'a', max_attempts: 2, else: 'escalate_human' } },
      { id: 'd', actor: 'human', action: 'wait_for', event: 'review_recorded', expect: { verdict: 'approve' }, next: 'e' },
      { id: 'e', actor: 'human', action: 'wait_for', event: 'card_status', expect: { to: 'merged' }, terminal: true },
    ],
  };
}

function check(tpl: any, fileName = 'demo.yaml', opts: any = {}) {
  return checkFlowTemplate(typeof tpl === 'string' ? tpl : stringifyYaml(tpl), fileName, { promptExists: () => true, ...opts });
}

describe('flow: F001–F012 static validation', () => {
  it('built-in feature-standard and bugfix-standard pass', () => {
    expect(checkFlowTemplate(featureRaw, 'feature-standard.yaml', { promptExists: () => true }).filter((f) => f.level === 'error')).toEqual([]);
    expect(checkFlowTemplate(bugfixRaw, 'bugfix-standard.yaml', { promptExists: () => true }).filter((f) => f.level === 'error')).toEqual([]);
    expect(check(baseTemplate())).toEqual([]);
  });

  it('F001 schema: version, unknown fields, steps bounds', () => {
    expect(check({ ...baseTemplate(), version: 2 }).some((f) => f.rule === 'F001')).toBe(true);
    expect(check({ ...baseTemplate(), unknown_field: 1 }).some((f) => f.rule === 'F001')).toBe(true);
    expect(check({ ...baseTemplate(), steps: [] }).some((f) => f.rule === 'F001')).toBe(true);
    const badStep = baseTemplate();
    (badStep.steps[0] as any).extra = true;
    expect(check(badStep).some((f) => f.rule === 'F001')).toBe(true);
  });

  it('F002 id matches file name, id format and uniqueness', () => {
    expect(check({ ...baseTemplate(), id: 'other' }).some((f) => f.rule === 'F002')).toBe(true);
    expect(check({ ...baseTemplate(), id: 'Bad_ID' }, 'Bad_ID.yaml').some((f) => f.rule === 'F002')).toBe(true);
    expect(check(baseTemplate(), 'demo.yaml', { otherIds: ['demo'] }).some((f) => f.rule === 'F002')).toBe(true);
  });

  it('F003 entry exists, step ids valid and unique', () => {
    expect(check({ ...baseTemplate(), entry: 'zzz' }).some((f) => f.rule === 'F003')).toBe(true);
    const dup = baseTemplate();
    dup.steps[1].id = 'a';
    expect(check(dup).some((f) => f.rule === 'F003')).toBe(true);
  });

  it('F004 references, unreachable, dead end and terminal', () => {
    const brokenRef = baseTemplate();
    brokenRef.steps[1].on_pass = 'nope';
    expect(check(brokenRef).some((f) => f.rule === 'F004')).toBe(true);
    const dead = baseTemplate();
    dead.steps.push({ id: 'orphan', actor: 'worker', action: 'run_agent', prompt: '.gatelane/prompts/plan.md', outputs: ['plan'] });
    expect(check(dead).filter((f) => f.rule === 'F004').length).toBeGreaterThanOrEqual(2);
    const noTerminal = baseTemplate();
    noTerminal.steps[4] = { ...noTerminal.steps[4], terminal: false, next: 'd' };
    expect(check(noTerminal).some((f) => f.rule === 'F004')).toBe(true);
  });

  it('F005 next/on_pass cycle is rejected while on_fail back edges are allowed', () => {
    const cyc = baseTemplate();
    cyc.steps[0].next = 'c';
    cyc.steps[2].on_pass = 'a';
    expect(check(cyc).some((f) => f.rule === 'F005')).toBe(true);
    expect(check(baseTemplate()).some((f) => f.rule === 'F005')).toBe(false);
  });

  it('F006 on_fail requires goto + bounded max_attempts + else; abort only for manual', () => {
    const noMax = baseTemplate();
    (noMax.steps[1].on_fail as any) = { goto: 'a', else: 'escalate_human' };
    expect(check(noMax).some((f) => f.rule === 'F006')).toBe(true);
    const toHigh = baseTemplate();
    (toHigh.steps[1].on_fail as any).max_attempts = 5;
    expect(check(toHigh).some((f) => f.rule === 'F006')).toBe(true);
    const noElse = baseTemplate();
    (noElse.steps[1].on_fail as any) = { goto: 'a', max_attempts: 2 };
    expect(check(noElse).some((f) => f.rule === 'F006')).toBe(true);
    const autoAbort = baseTemplate();
    autoAbort.trigger = 'on_dispatch';
    expect(check(autoAbort).some((f) => f.rule === 'F006' && f.message.includes('abort'))).toBe(true);
  });

  it('F007 actor×action matrix, require_approval scope, outputs enum, expect keys', () => {
    const wrongActor = baseTemplate();
    wrongActor.steps[1].actor = 'worker';
    expect(check(wrongActor).some((f) => f.rule === 'F007')).toBe(true);
    const noPrompt = baseTemplate();
    delete noPrompt.steps[0].prompt;
    expect(check(noPrompt).some((f) => f.rule === 'F007')).toBe(true);
    const badApproval = baseTemplate();
    badApproval.steps[0].actor = 'reviewer';
    badApproval.steps[0].require_approval = true;
    expect(check(badApproval).some((f) => f.rule === 'F007')).toBe(true);
    const badOutput = baseTemplate();
    badOutput.steps[0].outputs = ['code', 'coffee'];
    expect(check(badOutput).some((f) => f.rule === 'F007')).toBe(true);
    const badExpect = baseTemplate();
    badExpect.steps[3].expect = { to: 'merged' };
    expect(check(badExpect).some((f) => f.rule === 'F007')).toBe(true);
  });

  it('F008 prompt path must stay under .gatelane/prompts and exist', () => {
    const outside = baseTemplate();
    outside.steps[0].prompt = '.gatelane/../../secrets.md';
    expect(check(outside).some((f) => f.rule === 'F008')).toBe(true);
    const missing = baseTemplate();
    missing.steps[0].prompt = '.gatelane/prompts/missing.md';
    expect(check(missing, 'demo.yaml', { promptExists: () => false }).some((f) => f.rule === 'F008')).toBe(true);
  });

  it('F009 command whitelist, shell metachars, undeclared vars and event whitelist', () => {
    const rm = baseTemplate();
    rm.steps[1].command = 'rm -rf /';
    expect(check(rm).some((f) => f.rule === 'F009')).toBe(true);
    const meta = baseTemplate();
    meta.steps[1].command = 'gatelane verify ${card} && echo hi';
    expect(check(meta).some((f) => f.rule === 'F009')).toBe(true);
    const variable = baseTemplate();
    variable.steps[1].command = 'gatelane verify ${other}';
    expect(check(variable).some((f) => f.rule === 'F009')).toBe(true);
    const badEvent = baseTemplate();
    badEvent.steps[3].event = 'deploy_done';
    expect(check(badEvent).some((f) => f.rule === 'F009')).toBe(true);
  });

  it('F010 mandatory verify / gate / human nodes', () => {
    const noGate = baseTemplate();
    noGate.steps[2] = { id: 'c', actor: 'human', action: 'wait_for', event: 'review_recorded', expect: { verdict: 'approve' }, next: 'd' };
    noGate.steps[1].on_pass = 'c';
    noGate.steps[3] = { id: 'd', actor: 'human', action: 'wait_for', event: 'card_status', expect: { to: 'merged' }, terminal: true };
    noGate.steps.pop();
    noGate.steps[3].next = undefined as any;
    const findings = check(noGate);
    expect(findings.some((f) => f.rule === 'F010')).toBe(true);
  });

  it('F011 high-risk templates need plan approval and review wait', () => {
    const t = baseTemplate();
    t.when = { cardType: ['feature'], risk: ['low', 'medium', 'high'] };
    expect(check(t).some((f) => f.rule === 'F011')).toBe(true); // no review_recorded approve wait? d has it, but no require_approval
    const ok = baseTemplate();
    ok.when = { cardType: ['feature'], risk: ['low', 'medium', 'high'] };
    ok.steps[0].require_approval = true;
    expect(check(ok).some((f) => f.rule === 'F011')).toBe(false);
  });

  it('F012 suggestions are warn-level only', () => {
    const t = baseTemplate();
    t.description = '';
    delete t.steps[0].outputs;
    delete t.defaults!.timeout_minutes;
    delete t.steps[0].timeout_minutes;
    const findings = check(t);
    const f012 = findings.filter((f) => f.rule === 'F012');
    expect(f012.length).toBeGreaterThanOrEqual(3);
    expect(f012.every((f) => f.level === 'warn')).toBe(true);
    expect(findings.some((f) => f.level === 'error')).toBe(false);
  });
});

describe('flow: templates matching', () => {
  it('matches by when; templates without when are manual only', () => {
    const loaded = [
      { template: featureTpl, raw: featureRaw, fileName: 'feature-standard.yaml', hash: flowHash(featureRaw) },
      { template: { ...baseTemplate(), id: 'manual-only', when: undefined }, raw: '', fileName: 'manual-only.yaml', hash: 'h' },
    ];
    expect(matchTemplates({ type: 'feature', risk: 'high' }, loaded).map((t) => t.template.id)).toEqual(['feature-standard']);
    expect(matchTemplates({ type: 'bugfix', risk: 'low' }, loaded)).toEqual([]);
    expect(matchTemplates({ type: 'feature', risk: 'low' }, loaded)).toHaveLength(1);
  });
});

function makeIO(template: FlowTemplate, raw: string, opts: { commandResults?: number[]; nowIso?: string } = {}) {
  let runtime: FlowRuntime | null = null;
  const events: GatelaneEvent[] = [];
  const flowStepEvents: any[] = [];
  const queue = [...(opts.commandResults ?? [])];
  const commands: string[] = [];
  const nowIso = opts.nowIso ?? '2026-12-20T12:00:00+08:00';
  const io: FlowIO = {
    async readRuntime() {
      return runtime ? JSON.parse(JSON.stringify(runtime)) : null;
    },
    async writeRuntime(_card, rt) {
      runtime = JSON.parse(JSON.stringify(rt));
    },
    async readEvents() {
      return [...events];
    },
    async appendEvent(evt) {
      events.push(JSON.parse(JSON.stringify(evt)));
      if (evt.event === 'flow_step') flowStepEvents.push(evt.data);
    },
    async loadTemplate() {
      return { template, raw };
    },
    async runCommand(cmd) {
      commands.push(cmd);
      const exitCode = queue.length ? queue.shift()! : 0;
      return { exitCode, output: '' };
    },
    workdirFor() {
      return '/repo';
    },
    promptExists: () => true,
    now: () => new Date(nowIso),
  };
  return { io, events, flowStepEvents, commands, getRuntime: () => runtime };
}

describe('flow: runtime start / advance / reconcile', () => {
  it('start enters plan (waiting_agent); --pass requires plan_approved; then advances to implement', async () => {
    const m = makeIO(featureTpl, featureRaw);
    const rt0 = await startFlow(m.io, { card: 'T2', template: featureTpl, rawTemplate: featureRaw });
    expect(rt0.status).toBe('waiting_agent');
    expect(rt0.step).toBe('plan');
    expect(rt0.attempt).toBe(1);
    expect(rt0.flowHash).toBe(flowHash(featureRaw));
    expect(m.flowStepEvents[0]).toMatchObject({ flowId: 'feature-standard', step: 'plan', status: 'started', attempt: 1 });

    await expect(advanceFlow(m.io, { card: 'T2', pass: true, by: 'claude' })).rejects.toThrow(/plan_approved/);

    m.events.push({ ts: '2026-12-20T12:00:01+08:00', event: 'plan_approved', card: 'T2', data: { by: 'stuart', file: 'plans/T2.md' } });
    const rt1 = await advanceFlow(m.io, { card: 'T2', pass: true, by: 'claude' });
    expect(rt1.step).toBe('implement');
    expect(rt1.status).toBe('waiting_agent');
    expect(rt1.history[0]).toMatchObject({ step: 'plan', status: 'passed', attempt: 1, by: 'claude' });
  });

  it('duplicate start is rejected while a flow is active', async () => {
    const m = makeIO(featureTpl, featureRaw);
    await startFlow(m.io, { card: 'T2', template: featureTpl, rawTemplate: featureRaw });
    await expect(startFlow(m.io, { card: 'T2', template: featureTpl, rawTemplate: featureRaw })).rejects.toThrow(/已有活跃 flow/);
  });

  it('--fail retries implement then escalates at max_attempts; escalated --pass continues', async () => {
    const m = makeIO(featureTpl, featureRaw, { commandResults: [0, 1] });
    await startFlow(m.io, { card: 'T2', template: featureTpl, rawTemplate: featureRaw });
    m.events.push({ ts: '2026-12-20T12:00:01+08:00', event: 'plan_approved', card: 'T2', data: {} });
    await advanceFlow(m.io, { card: 'T2', pass: true });
    const f1 = await advanceFlow(m.io, { card: 'T2', pass: false });
    expect(f1.step).toBe('implement');
    expect(f1.attempt).toBe(2);
    expect(f1.status).toBe('waiting_agent');
    const f2 = await advanceFlow(m.io, { card: 'T2', pass: false });
    expect(f2.status).toBe('escalated');
    expect(f2.step).toBe('implement');
    expect(m.flowStepEvents.some((e) => e.step === 'implement' && e.status === 'escalated')).toBe(true);

    const resumed = await advanceFlow(m.io, { card: 'T2', pass: true, by: 'stuart' });
    // self_check (ci verify -> exit 0) auto-advances to ai_review
    expect(resumed.step).toBe('ai_review');
    expect(resumed.status).toBe('waiting_agent');
    expect(m.commands).toContain('gatelane verify T2');
  });

  it('on_fail goto loops through a bounded retry cycle then escalates', async () => {
    const tpl: FlowTemplate = {
      version: 1,
      id: 'demo',
      description: 'd',
      trigger: 'manual',
      entry: 'a',
      defaults: { max_attempts: 2 },
      steps: [
        { id: 'a', actor: 'worker', action: 'run_agent', prompt: '.gatelane/prompts/plan.md', outputs: ['plan'], next: 'b', timeout_minutes: 5 },
        { id: 'b', actor: 'tool', action: 'run_command', command: 'gatelane gate pr --card ${card}', outputs: ['gate_report'], on_pass: 'c', on_fail: { goto: 'a', max_attempts: 2, else: 'escalate_human' } },
        { id: 'c', actor: 'human', action: 'wait_for', event: 'card_status', expect: { to: 'merged' }, terminal: true },
      ],
    };
    const m = makeIO(tpl, stringifyYaml(tpl), { commandResults: [1, 1] });
    await startFlow(m.io, { card: 'T2', template: tpl, rawTemplate: stringifyYaml(tpl) });
    const r1 = await advanceFlow(m.io, { card: 'T2', pass: true });
    expect(r1.step).toBe('a');
    expect(r1.attempt).toBe(2);
    expect(r1.status).toBe('waiting_agent');
    const r2 = await advanceFlow(m.io, { card: 'T2', pass: true });
    expect(r2.step).toBe('b');
    expect(r2.attempt).toBe(2);
    expect(r2.status).toBe('escalated');
    // human resolves -> continue to wait_for human step
    const r3 = await advanceFlow(m.io, { card: 'T2', pass: true });
    expect(r3.step).toBe('c');
    expect(r3.status).toBe('waiting_human');
  });

  it('wait_for steps pass automatically on matching events with expect; merge completes the flow', async () => {
    const m = makeIO(featureTpl, featureRaw, { commandResults: [0, 0] });
    await startFlow(m.io, { card: 'T2', template: featureTpl, rawTemplate: featureRaw });
    m.events.push({ ts: '2026-12-20T12:00:01+08:00', event: 'plan_approved', card: 'T2', data: {} });
    await advanceFlow(m.io, { card: 'T2', pass: true });
    await advanceFlow(m.io, { card: 'T2', pass: false }); // attempt 2
    await advanceFlow(m.io, { card: 'T2', pass: false }); // escalated
    let rt = await advanceFlow(m.io, { card: 'T2', pass: true }); // self_check pass -> ai_review
    rt = await advanceFlow(m.io, { card: 'T2', pass: true }); // ai_review pass -> gate pass -> human_review
    expect(rt.step).toBe('human_review');
    expect(rt.status).toBe('waiting_human');

    // non-matching event is ignored
    m.events.push({ ts: '2026-12-20T12:00:05+08:00', event: 'review_recorded', card: 'T2', data: { decision: 'changes_requested' } });
    expect((await reconcileFlow(m.io, 'T2'))?.step).toBe('human_review');
    // matching approve event
    m.events.push({ ts: '2026-12-20T12:00:10+08:00', event: 'review_recorded', card: 'T2', data: { decision: 'approve' } });
    rt = (await reconcileFlow(m.io, 'T2'))!;
    expect(rt.step).toBe('merge');
    expect(rt.status).toBe('waiting_human');

    m.events.push({ ts: '2026-12-20T12:00:20+08:00', event: 'card_status', card: 'T2', data: { to: 'merged' } });
    rt = (await reconcileFlow(m.io, 'T2'))!;
    expect(rt.status).toBe('completed');
    expect(rt.history.map((h) => h.status)).toContain('passed');
    expect(m.flowStepEvents.some((e) => e.status === 'completed')).toBe(true);
  });

  it('advance rejects when no flow exists or state is not advancable', async () => {
    const m = makeIO(featureTpl, featureRaw);
    await expect(advanceFlow(m.io, { card: 'T9', pass: true })).rejects.toThrow(/没有 flow 运行记录/);
    await startFlow(m.io, { card: 'T2', template: featureTpl, rawTemplate: featureRaw });
    const m2 = makeIO(featureTpl, featureRaw);
    await startFlow(m2.io, { card: 'T2', template: featureTpl, rawTemplate: featureRaw });
    await m2.io.writeRuntime('T2', { ...(await m2.io.readRuntime('T2'))!, status: 'completed' });
    await expect(advanceFlow(m2.io, { card: 'T2', pass: true })).rejects.toThrow(/只有 waiting_agent 或 escalated/);
  });
});
