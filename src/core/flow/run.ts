import type { FlowHistoryEntry, FlowRuntime, FlowStep, FlowTemplate } from '../model/flow';
import { ACTIVE_FLOW_STATUSES } from '../model/flow';
import type { GatelaneEvent } from '../model/event';
import { GatelaneError } from '../../shared/errors';
import { isoNow } from '../../shared/time';
import { flowHash, parseFlowTemplateRaw } from './templates';
import { checkFlowTemplate } from './check';

export interface FlowIO {
  readRuntime(card: string): Promise<FlowRuntime | null>;
  writeRuntime(card: string, runtime: FlowRuntime): Promise<void>;
  readEvents(): Promise<GatelaneEvent[]>;
  appendEvent(evt: GatelaneEvent): Promise<void>;
  loadTemplate(flowId: string): Promise<{ template: FlowTemplate; raw: string } | null>;
  runCommand(cmd: string, cwd: string): Promise<{ exitCode: number; output: string }>;
  workdirFor(card: string): string;
  promptExists?: (relPath: string) => boolean;
  now?: () => Date;
}

function clock(io: FlowIO): Date {
  return io.now ? io.now() : new Date();
}

function stepEvent(card: string, flowId: string, step: string, status: string, attempt: number, by?: string, extra: Record<string, unknown> = {}): GatelaneEvent {
  return {
    ts: isoNow(new Date()),
    event: 'flow_step',
    card,
    data: { flowId, step, status, attempt, ...(by ? { by } : {}), ...extra },
  };
}

function getStep(template: FlowTemplate, stepId: string): FlowStep {
  const s = template.steps.find((x) => x.id === stepId);
  if (!s) throw new GatelaneError('VALIDATION', `flow 模板 ${template.id} 中不存在步骤 ${stepId}`);
  return s;
}

function expectMatches(step: FlowStep, e: GatelaneEvent): boolean {
  if (!step.expect) return true;
  const keys = Object.keys(step.expect).filter((k) => (step.expect as any)[k] !== undefined);
  if (!keys.length) return true;
  if (e.event === 'review_recorded' && step.expect.verdict !== undefined) return e.data?.decision === step.expect.verdict;
  if (e.event === 'card_status' && step.expect.to !== undefined) return e.data?.to === step.expect.to;
  if (e.event === 'ac_confirmed' && step.expect.ac !== undefined) return e.data?.ac === step.expect.ac;
  return true;
}

function findMatchingEvent(step: FlowStep, events: GatelaneEvent[], card: string, sinceIso: string): GatelaneEvent | null {
  const since = Date.parse(sinceIso);
  for (const e of events) {
    if (e.event !== step.event) continue;
    if (e.card !== card) continue;
    const t = Date.parse(e.ts);
    if (!Number.isNaN(since) && !Number.isNaN(t) && t < since) continue;
    if (!expectMatches(step, e)) continue;
    return e;
  }
  return null;
}

function appendFlowStep(io: FlowIO, evt: GatelaneEvent, now: Date): Promise<void> {
  evt.ts = isoNow(now);
  return io.appendEvent(evt);
}

/**
 * Enter a step and run it forward automatically where possible (wait_for reconciliation,
 * run_command execution). Returns updated runtime (mutated in place and persisted).
 */
async function enterStep(
  io: FlowIO,
  card: string,
  template: FlowTemplate,
  runtime: FlowRuntime,
  stepId: string,
  attempt: number,
  now: Date,
  depth = 0,
  cycle = false,
): Promise<FlowRuntime> {
  if (depth > 60) {
    runtime.status = 'escalated';
    runtime.updatedAt = isoNow(now);
    await io.writeRuntime(card, runtime);
    return runtime;
  }
  const step = getStep(template, stepId);
  runtime.step = stepId;
  runtime.attempt = attempt;
  runtime.cycle = cycle;
  runtime.stepStartedAt = isoNow(now);
  runtime.updatedAt = isoNow(now);

  if (step.action === 'run_agent') {
    runtime.status = 'waiting_agent';
    await io.writeRuntime(card, runtime);
    await appendFlowStep(io, stepEvent(card, template.id, step.id, 'started', attempt), now);
    return runtime;
  }

  if (step.action === 'wait_for') {
    runtime.status = 'waiting_human';
    await io.writeRuntime(card, runtime);
    const startedEvt = stepEvent(card, template.id, step.id, 'waiting', attempt);
    startedEvt.ts = isoNow(now);
    // waiting event only on first entry; also check for already-satisfied events
    const events = await io.readEvents();
    const matched = findMatchingEvent(step, events, card, runtime.startedAt);
    if (!matched) {
      await io.appendEvent(stepEvent(card, template.id, step.id, 'started', attempt));
      return runtime;
    }
    return completePassed(io, card, template, runtime, step, attempt, now, undefined, matched, depth + 1);
  }

  // run_command
  runtime.status = 'running';
  runtime.updatedAt = isoNow(now);
  await io.writeRuntime(card, runtime);
  await appendFlowStep(io, stepEvent(card, template.id, step.id, 'started', attempt), now);
  const cmd = (step.command ?? '').replace(/\$\{card\}/g, card);
  const res = await io.runCommand(cmd, io.workdirFor(card));
  const passed = res.exitCode === 0;
  if (passed) {
    return completePassed(io, card, template, runtime, step, attempt, now, undefined, undefined, depth + 1);
  }
  runtime.history.push({ step: step.id, status: 'failed', attempt, endedAt: isoNow(now) });
  await appendFlowStep(io, stepEvent(card, template.id, step.id, 'failed', attempt, undefined, { exit_code: res.exitCode }), now);
  return handleFail(io, card, template, runtime, step, attempt, now, depth + 1);
}

async function completePassed(
  io: FlowIO,
  card: string,
  template: FlowTemplate,
  runtime: FlowRuntime,
  step: FlowStep,
  attempt: number,
  now: Date,
  by?: string,
  matchedEvent?: GatelaneEvent,
  depth = 0,
): Promise<FlowRuntime> {
  const hist: FlowHistoryEntry = { step: step.id, status: 'passed', attempt, endedAt: isoNow(now), ...(by ? { by } : {}) };
  runtime.history.push(hist);
  await appendFlowStep(io, stepEvent(card, template.id, step.id, 'passed', attempt, by, matchedEvent ? { event: matchedEvent.event } : {}), now);
  const nextId = step.action === 'run_command' ? step.on_pass ?? step.next : step.next;
  if (step.terminal || !nextId) {
    runtime.status = 'completed';
    runtime.updatedAt = isoNow(now);
    await io.writeRuntime(card, runtime);
    await appendFlowStep(io, stepEvent(card, template.id, step.id, 'completed', attempt), now);
    return runtime;
  }
  const carry = !!runtime.cycle;
  return enterStep(io, card, template, runtime, nextId, carry ? runtime.attempt : 1, now, depth + 1, carry);
}

async function handleFail(
  io: FlowIO,
  card: string,
  template: FlowTemplate,
  runtime: FlowRuntime,
  step: FlowStep,
  attempt: number,
  now: Date,
  depth = 0,
): Promise<FlowRuntime> {
  if (step.on_fail) {
    const { goto, max_attempts, else: elseAction } = step.on_fail;
    if (attempt < max_attempts && goto) {
      return enterStep(io, card, template, runtime, goto, attempt + 1, now, depth + 1, true);
    }
    if (elseAction === 'abort') {
      runtime.status = 'aborted';
      runtime.updatedAt = isoNow(now);
      await io.writeRuntime(card, runtime);
      await appendFlowStep(io, stepEvent(card, template.id, step.id, 'aborted', attempt), now);
      return runtime;
    }
    runtime.status = 'escalated';
    runtime.updatedAt = isoNow(now);
    await io.writeRuntime(card, runtime);
    await appendFlowStep(io, stepEvent(card, template.id, step.id, 'escalated', attempt), now);
    return runtime;
  }
  // run_agent / wait_for without explicit on_fail: bounded retry on same step then escalate
  const maxAttempts = template.defaults?.max_attempts ?? 2;
  if (step.action === 'run_agent' && attempt < maxAttempts) {
    return enterStep(io, card, template, runtime, step.id, attempt + 1, now, depth + 1, true);
  }
  runtime.status = 'escalated';
  runtime.updatedAt = isoNow(now);
  await io.writeRuntime(card, runtime);
  await appendFlowStep(io, stepEvent(card, template.id, step.id, 'escalated', attempt), now);
  return runtime;
}

export interface StartFlowInput {
  card: string;
  template: FlowTemplate;
  rawTemplate: string;
}

export async function startFlow(io: FlowIO, input: StartFlowInput): Promise<FlowRuntime> {
  const now = clock(io);
  const existing = await io.readRuntime(input.card);
  if (existing && ACTIVE_FLOW_STATUSES.includes(existing.status)) {
    throw new GatelaneError('VALIDATION', `卡片 ${input.card} 已有活跃 flow ${existing.flowId}（状态 ${existing.status}）`, '先完成或 flow abort 后再启动');
  }
  const runtime: FlowRuntime = {
    card: input.card,
    flowId: input.template.id,
    flowHash: flowHash(input.rawTemplate),
    status: 'waiting_agent',
    step: input.template.entry,
    attempt: 1,
    maxAttempts: input.template.defaults?.max_attempts ?? 2,
    startedAt: isoNow(now),
    updatedAt: isoNow(now),
    history: [],
  };
  return enterStep(io, input.card, input.template, runtime, input.template.entry, 1, now);
}

export interface AdvanceFlowInput {
  card: string;
  pass: boolean;
  note?: string;
  by?: string;
}

export async function advanceFlow(io: FlowIO, input: AdvanceFlowInput): Promise<FlowRuntime> {
  const now = clock(io);
  const runtime = await io.readRuntime(input.card);
  if (!runtime) throw new GatelaneError('NOT_FOUND', `卡片 ${input.card} 没有 flow 运行记录`, `先执行 gatelane flow start ${input.card}`);
  if (!['waiting_agent', 'escalated'].includes(runtime.status)) {
    throw new GatelaneError('VALIDATION', `当前 flow 状态为 ${runtime.status}，只有 waiting_agent 或 escalated 可用 flow advance`);
  }
  const loaded = await io.loadTemplate(runtime.flowId);
  if (!loaded) throw new GatelaneError('NOT_FOUND', `找不到 flow 模板 ${runtime.flowId}`);
  const template = loaded.template;
  const step = getStep(template, runtime.step);
  const events = await io.readEvents();

  if (input.pass) {
    if (step.require_approval) {
      const approved = events.some((e) => e.event === 'plan_approved' && e.card === input.card);
      if (!approved) {
        throw new GatelaneError('VALIDATION', `步骤 ${step.id} 需要计划审批（require_approval: true），尚未观察到 plan_approved 事件`, `gatelane plan approve ${input.card} --by <you>`);
      }
    }
    const wasEscalated = runtime.status === 'escalated';
    runtime.history.push({ step: step.id, status: 'passed', attempt: runtime.attempt, endedAt: isoNow(now), ...(input.by ? { by: input.by } : {}), ...(input.note ? { note: input.note } : {}) });
    await appendFlowStep(io, stepEvent(input.card, template.id, step.id, 'passed', runtime.attempt, input.by), now);
    const nextId = step.action === 'run_command' ? step.on_pass ?? step.next : step.next;
    if (step.terminal || !nextId) {
      runtime.status = 'completed';
      runtime.updatedAt = isoNow(now);
      await io.writeRuntime(input.card, runtime);
      await appendFlowStep(io, stepEvent(input.card, template.id, step.id, 'completed', runtime.attempt), now);
      return runtime;
    }
    const carry = !wasEscalated && !!runtime.cycle;
    return enterStep(io, input.card, template, runtime, nextId, carry ? runtime.attempt : 1, now, 0, carry);
  }

  // fail
  runtime.history.push({ step: step.id, status: 'failed', attempt: runtime.attempt, endedAt: isoNow(now), ...(input.by ? { by: input.by } : {}), ...(input.note ? { note: input.note } : {}) });
  await appendFlowStep(io, stepEvent(input.card, template.id, step.id, 'failed', runtime.attempt, input.by), now);
  return handleFail(io, input.card, template, runtime, step, runtime.attempt, now);
}

/** Reconcile a waiting_human step against newly appended events. Returns updated runtime. */
export async function reconcileFlow(io: FlowIO, card: string): Promise<FlowRuntime | null> {
  const now = clock(io);
  const runtime = await io.readRuntime(card);
  if (!runtime || runtime.status !== 'waiting_human') return runtime;
  const loaded = await io.loadTemplate(runtime.flowId);
  if (!loaded) return runtime;
  const template = loaded.template;
  const step = template.steps.find((s) => s.id === runtime.step);
  if (!step || step.action !== 'wait_for') return runtime;
  const events = await io.readEvents();
  const matched = findMatchingEvent(step, events, card, runtime.stepStartedAt ?? runtime.startedAt);
  if (!matched) return runtime;
  return completePassed(io, card, template, runtime, step, runtime.attempt, now, undefined, matched, 0);
}

export async function loadTemplateForCheck(io: FlowIO, flowId: string): Promise<{ template: FlowTemplate; raw: string } | null> {
  const loaded = await io.loadTemplate(flowId);
  if (!loaded) return null;
  const check = checkFlowTemplate(loaded.raw, `${flowId}.yaml`, { promptExists: io.promptExists });
  if (check.some((c) => c.level === 'error')) {
    throw new GatelaneError('VALIDATION', `flow 模板 ${flowId} 校验失败：${check.filter((c) => c.level === 'error').map((c) => `${c.rule} ${c.message}`).join('; ')}`);
  }
  // parse again to get template with defaults typed
  return { template: loaded.template, raw: loaded.raw };
}

export function describeFlow(runtime: FlowRuntime, template?: FlowTemplate | null): string {
  const total = template?.steps.length ?? '?';
  return `flow ${runtime.flowId} · step ${runtime.step} · attempt ${runtime.attempt}/${runtime.maxAttempts} · ${runtime.status}`;
}

export { parseFlowTemplateRaw };
