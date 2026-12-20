import path from 'node:path';
import fs from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { loadProjectConfig, projectPaths, loadRawCards, loadRawSpecs, loadRawAgents, type ProjectPaths } from '../adapters/fs/project';
import { readTextFile, readJsonFile } from '../adapters/fs/atomic';
import { readEvents, appendEvent, makeEvent } from '../adapters/fs/events';
import { parseCard } from '../core/card/parse';
import { parseSpec } from '../core/spec/parse';
import type { Card } from '../core/model/card';
import type { Spec } from '../core/model/spec';
import type { Config } from '../core/config/schema';
import type { RuleFinding } from '../core/rules/registry';
import type { ManualEvidence, VerifyEvidence } from '../core/model/evidence';
import { parseVerifyJson, parseManualYaml } from '../core/verify/evidence';
import type { GatelaneEvent } from '../core/model/event';
import type { AgentRuntimeFile } from '../core/model/agent';
import { parseAgentRuntime } from '../core/agents/runtime';
import { parseContractRegistry, type ContractRegistryEntry } from '../core/rules/dag/registry';
import { parsePlan } from '../core/plan';
import type { PlanDoc } from '../core/model/plan';
import { GatelaneError } from '../shared/errors';
import { isoNow } from '../shared/time';
import { paint } from '../shared/logger';
import { parseFlowTemplateRaw, type LoadedTemplate } from '../core/flow/templates';
import type { FlowTemplate } from '../core/model/flow';

export interface CardEntry {
  card: Card;
  raw: string;
  hash: string;
  filePath: string;
  parseIssues: RuleFinding[];
}

export interface LoadedProject {
  root: string;
  paths: ProjectPaths;
  config: Config;
}

export async function loadProject(root = process.cwd()): Promise<LoadedProject> {
  const { config } = await loadProjectConfig(root);
  return { root, paths: projectPaths(root), config };
}

export async function loadCardEntries(root: string): Promise<CardEntry[]> {
  const raws = await loadRawCards(root);
  return raws.map((r) => {
    const p = parseCard(r.raw, r.filePath);
    return { card: p.card, raw: r.raw, hash: p.hash, filePath: r.filePath, parseIssues: p.parseIssues };
  });
}

export function findCardEntry(entries: CardEntry[], id: string): CardEntry | undefined {
  return (
    entries.find((e) => e.card.id === id) ??
    entries.find((e) => e.card.id.toLowerCase() === id.toLowerCase())
  );
}

export function requireCardEntry(entries: CardEntry[], id: string): CardEntry {
  const e = findCardEntry(entries, id);
  if (!e) throw new GatelaneError('NOT_FOUND', `未找到卡片：${id}`, '运行 gatelane card list 查看可用卡');
  return e;
}

export function listCardIds(entries: CardEntry[]): string[] {
  return entries.map((e) => e.card.id);
}

export async function loadSpecsWithMap(root: string): Promise<{ specs: Spec[]; map: Record<string, { status: string; version: number }> }> {
  const raws = await loadRawSpecs(root);
  const specs: Spec[] = [];
  const map: Record<string, { status: string; version: number }> = {};
  for (const r of raws) {
    try {
      const spec = parseSpec(r.raw, r.filePath);
      if (!spec.id) continue;
      specs.push(spec);
      map[spec.id] = { status: spec.status, version: spec.version };
    } catch {
      // skip broken specs
    }
  }
  return { specs, map };
}

export async function readSpecRaw(root: string, id: string): Promise<{ raw: string; filePath: string }> {
  const filePath = path.join(projectPaths(root).specs, `${id}.md`);
  const raw = await readTextFile(filePath);
  if (raw === null) throw new GatelaneError('NOT_FOUND', `规格不存在：${id}`, `先执行 gatelane spec new ${id} --title "..."`);
  return { raw, filePath };
}

export interface PlanInfo {
  exists: boolean;
  raw: string | null;
  approved: boolean;
  plan: PlanDoc | null;
  filePath: string;
}

export async function loadPlan(root: string, cardId: string): Promise<PlanInfo> {
  const filePath = path.join(projectPaths(root).plans, `${cardId}.md`);
  const raw = await readTextFile(filePath);
  if (raw === null) return { exists: false, raw: null, approved: false, plan: null, filePath };
  let plan: PlanDoc | null = null;
  try {
    plan = parsePlan(raw, filePath);
  } catch {
    plan = null;
  }
  const approved = !!plan && plan.status === 'approved' && !!String(plan.approvedBy ?? '').trim();
  return { exists: true, raw, approved, plan, filePath };
}

export async function loadEventsFor(root: string): Promise<GatelaneEvent[]> {
  return readEvents(projectPaths(root).events);
}

export async function appendProjectEvent(
  root: string,
  event: string,
  data: Record<string, unknown>,
  card?: string | null,
  now: Date = new Date(),
): Promise<void> {
  await appendEvent(projectPaths(root).events, makeEvent(event, data, card ?? null, now));
}

export async function readCardEvidence(root: string, cardId: string): Promise<{ verify: VerifyEvidence | null; manual: ManualEvidence | null }> {
  const dir = projectPaths(root).evidenceDir(cardId);
  const verifyRaw = await readTextFile(path.join(dir, 'verify.json'));
  const manualRaw = await readTextFile(path.join(dir, 'manual.yaml'));
  return { verify: parseVerifyJson(verifyRaw), manual: parseManualYaml(manualRaw, cardId) };
}

export async function loadRegistryEntries(root: string): Promise<ContractRegistryEntry[]> {
  const { specs } = await loadSpecsWithMap(root);
  const out: ContractRegistryEntry[] = [];
  for (const s of specs) out.push(...parseContractRegistry(s.body, s.id));
  return out;
}

export async function loadAgentFiles(root: string): Promise<AgentRuntimeFile[]> {
  const out: AgentRuntimeFile[] = [];
  for (const r of await loadRawAgents(root)) {
    const parsed = parseAgentRuntime(r.raw);
    if (parsed) out.push(parsed);
  }
  return out;
}

export interface ParsedTemplateFile extends LoadedTemplate {
  valid: boolean;
  checkRaw: string;
}

export async function loadFlowTemplates(root: string, paths = projectPaths(root)): Promise<LoadedTemplate[]> {
  const dir = paths.flows;
  let names: string[] = [];
  try {
    names = (await fs.readdir(dir)).filter((n) => n.endsWith('.yaml') || n.endsWith('.yml')).sort();
  } catch (e: any) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
  const out: LoadedTemplate[] = [];
  for (const n of names) {
    const filePath = path.join(dir, n);
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = parseFlowTemplateRaw(raw, n);
    if (parsed.template) {
      out.push({ template: parsed.template as FlowTemplate, raw, fileName: n, filePath, hash: '' });
    }
  }
  return out;
}

/** Resolve card id from a branch name using the configured branch pattern. */
export function cardIdFromBranch(branch: string, pattern: string, knownIds: string[]): string | null {
  const escaped = pattern
    .split(/(\{id\}|\{slug\})/)
    .map((part) => {
      if (part === '{id}') return '([A-Za-z][A-Za-z0-9_-]*?)';
      if (part === '{slug}') return '([A-Za-z0-9_-]+)';
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  let re: RegExp;
  try {
    re = new RegExp(`^${escaped}$`, 'i');
  } catch {
    return null;
  }
  const m = re.exec(branch.trim());
  if (!m) return null;
  const captured = m[1];
  if (!captured) return null;
  const exact = knownIds.find((id) => id === captured);
  if (exact) return exact;
  const ci = knownIds.find((id) => id.toLowerCase() === captured.toLowerCase());
  return ci ?? captured;
}

/** Does a passing gate report exist for (card, head)? Checks generated/gate files and gate_run events. */
export async function hasGatePassAtHead(root: string, events: GatelaneEvent[], cardId: string, headSha: string): Promise<boolean> {
  const gateDir = projectPaths(root).gateDir;
  try {
    const names = (await fs.readdir(gateDir)).filter((n) => n.startsWith(`${cardId}-`) && n.endsWith('.json')).sort();
    for (const n of names) {
      const obj = await readJsonFile<any>(path.join(gateDir, n));
      if (obj && obj.passed === true && obj.head === headSha) return true;
    }
  } catch {
    // no gate dir
  }
  return events.some(
    (e) => e.event === 'gate_run' && e.card === cardId && e.data?.passed === true && e.data?.head_sha === headSha,
  );
}

export function formatIssuesText(issues: RuleFinding[]): string {
  if (!issues.length) return '无问题';
  const lines: string[] = [];
  for (const i of issues) {
    const isErr = i.level === 'error';
    const tag = isErr ? paint.red('error') : i.level === 'warn' ? paint.yellow('warn') : paint.dim(String(i.level));
    lines.push(`  ${tag} [${i.rule}] ${i.message}${i.target ? paint.dim(` (${i.target})`) : ''}`);
    if (i.hint) lines.push(`        ${paint.dim('修复: ' + i.hint)}`);
  }
  return lines.join('\n');
}

export function nowIsoString(now = new Date()): string {
  return isoNow(now);
}

export function parseYamlSafe(raw: string): unknown {
  return parseYaml(raw);
}
