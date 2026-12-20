import { z } from 'zod';
import { CARD_STATUSES } from '../model/card';
import { FLOW_OUTPUT_VALUES, WAIT_FOR_EVENTS } from '../model/flow';
import { FLOW_ID_RE, FLOW_STEP_ID_RE } from '../../shared/ids';
import { finding, registry, type RuleFinding, type Rule } from '../rules/registry';
import { parseFlowTemplateRaw, templateFileNameId } from './templates';

const expectSchema = z
  .object({
    verdict: z.string().optional(),
    to: z.string().optional(),
    ac: z.string().optional(),
  })
  .strict();

const onFailSchema = z
  .object({
    goto: z.string().optional(),
    max_attempts: z.number().optional(),
    else: z.string().optional(),
  })
  .strict();

const stepSchema = z
  .object({
    id: z.string(),
    title: z.string().optional(),
    actor: z.string(),
    action: z.string(),
    prompt: z.string().optional(),
    command: z.string().optional(),
    event: z.string().optional(),
    expect: expectSchema.optional(),
    require_approval: z.boolean().optional(),
    outputs: z.array(z.string()).optional(),
    next: z.string().optional(),
    on_pass: z.string().optional(),
    on_fail: onFailSchema.optional(),
    terminal: z.boolean().optional(),
    timeout_minutes: z.number().optional(),
  })
  .strict();

const templateSchema = z
  .object({
    version: z.number(),
    id: z.string(),
    name: z.string().optional(),
    description: z.string().optional(),
    when: z
      .object({
        cardType: z.array(z.string()).optional(),
        risk: z.array(z.string()).optional(),
      })
      .strict()
      .optional(),
    trigger: z.string(),
    entry: z.string(),
    defaults: z
      .object({
        max_attempts: z.number().optional(),
        timeout_minutes: z.number().optional(),
      })
      .strict()
      .optional(),
    steps: z.array(stepSchema),
  })
  .strict();

type RawStep = z.infer<typeof stepSchema>;
type RawTemplate = z.infer<typeof templateSchema>;

export interface FlowCheckOptions {
  /** Check that a prompt path exists (relative to repo root). */
  promptExists?: (relPath: string) => boolean;
  /** Template ids defined by other files (for F002 uniqueness). */
  otherIds?: string[];
  requirePromptFile?: boolean;
}

const ACTORS = ['worker', 'reviewer', 'tester', 'ci', 'tool', 'human'];
const ACTIONS = ['run_agent', 'run_command', 'wait_for'];
const META_CHARS = /[;|&><()`\n\r]/;
const VERIFY_CMD = 'gatelane verify ${card}';
const GATE_CMD = 'gatelane gate pr --card ${card}';

function f(id: string, level: 'error' | 'warn', message: string, hint?: string): RuleFinding {
  return finding(id, level, message, hint ? { hint } : {});
}

export function checkFlowTemplate(raw: string, fileName: string, opts: FlowCheckOptions = {}): RuleFinding[] {
  const findings: RuleFinding[] = [];
  const parsed = parseFlowTemplateRaw(raw, fileName);
  if (parsed.yamlError) return [f('F001', 'error', parsed.yamlError, '按 15.9.2 修正 YAML')];
  const res = templateSchema.safeParse(parsed.data);
  if (!res.success) {
    for (const issue of res.error.issues) {
      const path = issue.path.join('.') || '(root)';
      findings.push(f('F001', 'error', `${path}: ${issue.message}`, '按 15.9.2 修正字段'));
    }
    return findings;
  }
  const t: RawTemplate = res.data;
  if (t.version !== 1) findings.push(f('F001', 'error', `version 必须为 1（当前 ${t.version}）`));
  if (t.steps.length < 1 || t.steps.length > 20) findings.push(f('F001', 'error', `steps 长度必须在 1–20（当前 ${t.steps.length}）`));

  // F002 id & file name
  const fileId = templateFileNameId(fileName);
  if (!FLOW_ID_RE.test(t.id)) findings.push(f('F002', 'error', `id 不合法：${t.id}`, '使用 ^[a-z][a-z0-9-]{1,39}$'));
  if (fileId !== t.id) findings.push(f('F002', 'error', `id（${t.id}）必须等于文件名 ${fileId}.yaml`, '改 id 或重命名文件'));
  if (opts.otherIds?.includes(t.id)) findings.push(f('F002', 'error', `模板 id 重复：${t.id}`, '全部模板中 id 必须唯一'));

  if (!['on_dispatch', 'manual'].includes(t.trigger)) {
    findings.push(f('F001', 'error', `trigger 必须是 on_dispatch 或 manual（当前 ${t.trigger}）`));
  }

  const steps = t.steps;
  const stepById = new Map<string, RawStep>();
  const dupIds = new Set<string>();
  for (const s of steps) {
    if (!FLOW_STEP_ID_RE.test(s.id)) findings.push(f('F003', 'error', `步骤 id 不合法：${s.id}`, '使用 ^[a-z][a-z0-9_]{0,31}$'));
    if (stepById.has(s.id)) dupIds.add(s.id);
    stepById.set(s.id, s);
  }
  for (const d of dupIds) findings.push(f('F003', 'error', `步骤 id 重复：${d}`));
  if (!stepById.has(t.entry)) findings.push(f('F003', 'error', `entry ${t.entry} 不存在于 steps`, '修正 entry 引用'));

  // F004 references, reachability, dead ends, terminal step
  const refsOf = (s: RawStep): string[] => [s.next, s.on_pass, s.on_fail?.goto].filter((x): x is string => !!x);
  for (const s of steps) {
    for (const ref of refsOf(s)) {
      if (!stepById.has(ref)) findings.push(f('F004', 'error', `步骤 ${s.id} 引用不存在的步骤 ${ref}`, '修正 next / on_pass / on_fail.goto'));
    }
  }
  const reachable = new Set<string>();
  if (stepById.has(t.entry)) {
    const queue = [t.entry];
    while (queue.length) {
      const id = queue.shift()!;
      if (reachable.has(id)) continue;
      reachable.add(id);
      const s = stepById.get(id);
      if (!s) continue;
      for (const ref of refsOf(s)) if (stepById.has(ref)) queue.push(ref);
    }
  }
  for (const s of steps) {
    if (s.id !== t.entry && !reachable.has(s.id)) findings.push(f('F004', 'error', `步骤 ${s.id} 从 entry 不可达`, '补边或删除孤立步骤'));
    if (!s.terminal && refsOf(s).length === 0) findings.push(f('F004', 'error', `步骤 ${s.id} 是非 terminal 死路（没有出边）`, '补 next / on_pass / on_fail，或标记 terminal: true'));
  }
  const terminals = steps.filter((s) => s.terminal);
  if (!terminals.length) findings.push(f('F004', 'error', '缺少 terminal 步骤', '至少一个 terminal: true 且从 entry 可达的步骤'));
  else if (!terminals.some((s) => reachable.has(s.id))) findings.push(f('F004', 'error', 'terminal 步骤从 entry 不可达'));

  // F005 forward graph (next/on_pass only) must be acyclic
  {
    const color = new Map<string, number>();
    const cyclePath: string[] = [];
    const dfs = (id: string, stack: string[]): boolean => {
      color.set(id, 1);
      const s = stepById.get(id);
      const outs = [s?.next, s?.on_pass].filter((x): x is string => !!x && stepById.has(x));
      for (const v of outs) {
        const c = color.get(v) ?? 0;
        if (c === 1) {
          const idx = stack.indexOf(v);
          cyclePath.push(...stack.slice(idx), v);
          return true;
        }
        if (c === 0 && dfs(v, [...stack, v])) return true;
      }
      color.set(id, 2);
      return false;
    };
    for (const s of steps) {
      if ((color.get(s.id) ?? 0) === 0 && dfs(s.id, [s.id])) break;
    }
    if (cyclePath.length) findings.push(f('F005', 'error', `next/on_pass 构成环：${cyclePath.join(' → ')}`, '调整顺序或改成 on_fail 回退'));
  }

  // F006 on_fail bounded
  for (const s of steps) {
    const of = s.on_fail;
    if (!of) continue;
    if (!of.goto) findings.push(f('F006', 'error', `步骤 ${s.id} 的 on_fail 缺少 goto`, '补 goto 目标步骤'));
    else if (!stepById.has(of.goto)) findings.push(f('F006', 'error', `步骤 ${s.id} 的 on_fail.goto 指向不存在的步骤 ${of.goto}`));
    if (of.max_attempts === undefined || !Number.isInteger(of.max_attempts) || of.max_attempts < 1 || of.max_attempts > 3) {
      findings.push(f('F006', 'error', `步骤 ${s.id} 的 on_fail 缺少合法 max_attempts（1–3）`, '补重试上界，例如 max_attempts: 2'));
    }
    if (!of.else) findings.push(f('F006', 'error', `步骤 ${s.id} 的 on_fail 缺少 else`, '补 else: escalate_human 或 abort'));
    else if (!['escalate_human', 'abort'].includes(of.else)) findings.push(f('F006', 'error', `步骤 ${s.id} 的 on_fail.else 非法：${of.else}`));
    else if (of.else === 'abort' && t.trigger !== 'manual') findings.push(f('F006', 'error', `步骤 ${s.id} 的 else: abort 仅 trigger: manual 允许`, '改为 escalate_human 或把 trigger 改为 manual'));
  }
  if (t.defaults?.max_attempts !== undefined) {
    const m = t.defaults.max_attempts;
    if (!Number.isInteger(m) || m < 1 || m > 3) findings.push(f('F001', 'error', `defaults.max_attempts 必须为 1–3 的整数（当前 ${m}）`));
  }

  // F007 actor×action matrix
  for (const s of steps) {
    if (!ACTORS.includes(s.actor)) findings.push(f('F007', 'error', `步骤 ${s.id} 的 actor 非法：${s.actor}`, `可选：${ACTORS.join(' / ')}`));
    if (!ACTIONS.includes(s.action)) findings.push(f('F007', 'error', `步骤 ${s.id} 的 action 非法：${s.action}`, `可选：${ACTIONS.join(' / ')}`));
    if (s.action === 'run_agent') {
      if (!['worker', 'reviewer', 'tester'].includes(s.actor)) findings.push(f('F007', 'error', `步骤 ${s.id}：run_agent 的 actor 必须是 worker/reviewer/tester（当前 ${s.actor}）`));
      if (!s.prompt || !s.prompt.trim()) findings.push(f('F007', 'error', `步骤 ${s.id}：run_agent 必须提供 prompt`));
      if (s.require_approval === true && s.actor !== 'worker') findings.push(f('F007', 'error', `步骤 ${s.id}：require_approval 仅限 worker 的 run_agent`));
      if (s.command) findings.push(f('F007', 'error', `步骤 ${s.id}：run_agent 不应提供 command`));
    } else if (s.action === 'run_command') {
      if (!['ci', 'tool'].includes(s.actor)) findings.push(f('F007', 'error', `步骤 ${s.id}：run_command 的 actor 必须是 ci/tool（当前 ${s.actor}）`));
      if (!s.command || !s.command.trim()) findings.push(f('F007', 'error', `步骤 ${s.id}：run_command 必须提供 command`));
      if (s.prompt) findings.push(f('F007', 'error', `步骤 ${s.id}：run_command 不应提供 prompt`));
    } else if (s.action === 'wait_for') {
      if (s.actor !== 'human') findings.push(f('F007', 'error', `步骤 ${s.id}：wait_for 的 actor 必须是 human（当前 ${s.actor}）`));
      if (!s.event || !s.event.trim()) findings.push(f('F007', 'error', `步骤 ${s.id}：wait_for 必须提供 event`));
      if (s.require_approval) findings.push(f('F007', 'error', `步骤 ${s.id}：require_approval 仅限 worker 的 run_agent`));
    }
    if (s.outputs) {
      for (const o of s.outputs) {
        if (!FLOW_OUTPUT_VALUES.includes(o)) findings.push(f('F007', 'error', `步骤 ${s.id} 的 outputs 含非法值 ${o}`, `允许值：${FLOW_OUTPUT_VALUES.join(', ')}`));
      }
    }
    if (s.expect) {
      const keys = Object.keys(s.expect).filter((k) => (s.expect as any)[k] !== undefined);
      const allowed: Record<string, string[]> = { review_recorded: ['verdict'], card_status: ['to'], ac_confirmed: ['ac'], plan_approved: [] };
      const allow = allowed[s.event ?? ''] ?? [];
      for (const k of keys) {
        if (!allow.includes(k)) findings.push(f('F007', 'error', `步骤 ${s.id}：expect.${k} 不适用于事件 ${s.event ?? '(空)'}`, `允许的 expect 键：${allow.join(', ') || '无'}`));
      }
      if (s.expect.verdict !== undefined && !['approve', 'changes_requested'].includes(s.expect.verdict)) {
        findings.push(f('F007', 'error', `步骤 ${s.id}：expect.verdict 非法：${s.expect.verdict}`));
      }
      if (s.expect.to !== undefined && !(CARD_STATUSES as string[]).includes(s.expect.to)) {
        findings.push(f('F007', 'error', `步骤 ${s.id}：expect.to 不是合法状态：${s.expect.to}`));
      }
    }
  }

  // F008 prompt paths
  for (const s of steps) {
    if (s.action !== 'run_agent' || !s.prompt) continue;
    const p = s.prompt.trim();
    if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split(/[\\/]/).includes('..') || !p.startsWith('.gatelane/prompts/')) {
      findings.push(f('F008', 'error', `步骤 ${s.id} 的 prompt 必须是 .gatelane/prompts/ 下的相对路径：${p}`, '改为 .gatelane/prompts/<name>.md'));
      continue;
    }
    if (opts.requirePromptFile !== false && opts.promptExists && !opts.promptExists(p)) {
      findings.push(f('F008', 'error', `步骤 ${s.id} 的 prompt 文件不存在：${p}`, '指向已存在的模板文件'));
    }
  }

  // F009 command whitelist & metacharacters
  for (const s of steps) {
    if (s.action === 'run_command') {
      const cmd = (s.command ?? '').trim();
      if (s.actor === 'ci' && cmd !== VERIFY_CMD) {
        findings.push(f('F009', 'error', `步骤 ${s.id}：ci 仅允许命令 ${VERIFY_CMD}（当前 ${cmd}）`, '改用白名单命令'));
      }
      if (s.actor === 'tool' && cmd !== GATE_CMD) {
        findings.push(f('F009', 'error', `步骤 ${s.id}：tool 仅允许命令 ${GATE_CMD}（当前 ${cmd}）`, '改用白名单命令'));
      }
      if (META_CHARS.test(cmd.replace(/\$\{card\}/g, ''))) findings.push(f('F009', 'error', `步骤 ${s.id}：command 含 shell 元字符或禁用字符`, '只写白名单命令，不拼接 shell'));
      const stripped = cmd.replace(/\$\{card\}/g, '');
      if (/\$\{[^}]*\}|\$[A-Za-z_(]/.test(stripped)) findings.push(f('F009', 'error', `步骤 ${s.id}：command 含未声明变量`, '仅允许 ${card}'));
    }
    if (s.action === 'wait_for' && s.event !== undefined && !WAIT_FOR_EVENTS.includes(s.event)) {
      findings.push(f('F009', 'error', `步骤 ${s.id}：wait_for.event 不在白名单：${s.event}`, `允许：${WAIT_FOR_EVENTS.join(' / ')}`));
    }
    if (s.expect) {
      for (const [k, v] of Object.entries(s.expect)) {
        if (typeof v === 'string' && META_CHARS.test(v)) findings.push(f('F009', 'error', `步骤 ${s.id}：expect.${k} 含 shell 元字符`));
      }
    }
  }

  // F010 mandatory gate nodes
  {
    const missing: string[] = [];
    const hasVerify = steps.some((s) => s.actor === 'ci' && s.action === 'run_command' && (s.command ?? '').trim() === VERIFY_CMD);
    const hasGate = steps.some((s) => s.actor === 'tool' && s.action === 'run_command' && (s.command ?? '').trim() === GATE_CMD);
    const hasHuman = steps.some((s) => s.actor === 'human' && s.action === 'wait_for' && ['review_recorded', 'card_status'].includes(s.event ?? ''));
    if (!hasVerify) missing.push('ci 的 gatelane verify ${card} 步骤');
    if (!hasGate) missing.push('tool 的 gatelane gate pr --card ${card} 步骤');
    if (!hasHuman) missing.push('human 的 wait_for（review_recorded 或 card_status）步骤');
    if (missing.length) findings.push(f('F010', 'error', `强制门禁节点缺失：${missing.join('、')}`, '补齐 verify、gate 与 human 三类节点'));
  }

  // F011 high-risk coverage
  {
    const excludedHigh = t.when?.risk !== undefined && !t.when.risk.includes('high');
    if (!excludedHigh) {
      const hasReviewWait = steps.some(
        (s) => s.action === 'wait_for' && s.event === 'review_recorded' && s.expect?.verdict === 'approve',
      );
      const hasApproval =
        steps.some((s) => s.action === 'run_agent' && s.actor === 'worker' && s.require_approval === true) ||
        steps.some((s) => s.action === 'wait_for' && s.event === 'plan_approved');
      if (!hasReviewWait) findings.push(f('F011', 'error', '未排除 high 风险的模板必须包含 wait_for(review_recorded, expect.verdict=approve) 步骤', '补人工评审节点，或用 when.risk 排除 high'));
      if (!hasApproval) findings.push(f('F011', 'error', '未排除 high 风险的模板必须包含人工计划审批（require_approval: true 或 wait_for(plan_approved)）', '补审批节点，或用 when.risk 排除 high'));
    }
  }

  // F012 suggestions (warn)
  for (const s of steps) {
    if (s.action === 'run_agent' && (!s.outputs || !s.outputs.length)) findings.push(f('F012', 'warn', `步骤 ${s.id} 的 run_agent 未声明 outputs`));
    if ((s.action === 'run_agent' || s.action === 'run_command') && s.timeout_minutes === undefined && t.defaults?.timeout_minutes === undefined) {
      findings.push(f('F012', 'warn', `步骤 ${s.id} 未声明 timeout_minutes`));
    }
  }
  if (steps.length > 12) findings.push(f('F012', 'warn', `steps 数量 ${steps.length} 超过 12`));
  if (!t.description || !t.description.trim()) findings.push(f('F012', 'warn', 'description 为空'));

  return findings;
}

// Register flow rules descriptors for scope inspection
registry.registerAll(
  ['F001', 'F002', 'F003', 'F004', 'F005', 'F006', 'F007', 'F008', 'F009', 'F010', 'F011', 'F012'].map(
    (id): Rule => ({ id, scope: 'flow', level: id === 'F012' ? 'warn' : 'error', title: id, check: () => null }),
  ),
);
