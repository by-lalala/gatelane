import fs from 'node:fs/promises';
import path from 'node:path';
import { parseConfigText } from '../../core/config/load';
import { defaultConfig, type Config } from '../../core/config/schema';
import { GatelaneError } from '../../shared/errors';

export interface ProjectPaths {
  root: string;
  gatelane: string;
  config: string;
  specs: string;
  cards: string;
  plans: string;
  evidence: string;
  evidenceDir: (cardId: string) => string;
  runtime: string;
  runtimeAgents: string;
  runtimeFlows: string;
  flows: string;
  prompts: string;
  generated: string;
  dispatchDir: string;
  gateDir: string;
  boardLayout: string;
  metrics: string;
  events: string;
  snapshot: string;
  retro: string;
  archive: string;
  boardLock: string;
  gitignore: string;
  agentsMd: string;
}

export function projectPaths(root: string): ProjectPaths {
  const g = path.join(root, '.gatelane');
  return {
    root,
    gatelane: g,
    config: path.join(g, 'config.yaml'),
    specs: path.join(g, 'specs'),
    cards: path.join(g, 'cards'),
    plans: path.join(g, 'plans'),
    evidence: path.join(g, 'evidence'),
    evidenceDir: (id: string) => path.join(g, 'evidence', id),
    runtime: path.join(g, 'runtime'),
    runtimeAgents: path.join(g, 'runtime', 'agents'),
    runtimeFlows: path.join(g, 'runtime', 'flows'),
    flows: path.join(g, 'flows'),
    prompts: path.join(g, 'prompts'),
    generated: path.join(g, 'generated'),
    dispatchDir: path.join(g, 'generated', 'dispatch'),
    gateDir: path.join(g, 'generated', 'gate'),
    boardLayout: path.join(g, 'generated', 'board', 'layout.yaml'),
    metrics: path.join(g, 'metrics'),
    events: path.join(g, 'metrics', 'events.jsonl'),
    snapshot: path.join(g, 'metrics', 'snapshot.md'),
    retro: path.join(g, 'retro'),
    archive: path.join(g, 'archive'),
    boardLock: path.join(g, 'runtime', 'board.lock'),
    gitignore: path.join(root, '.gitignore'),
    agentsMd: path.join(root, 'AGENTS.md'),
  };
}

export function resolveConfigPath(root: string): string {
  const envPath = process.env.GATELANE_CONFIG;
  if (envPath) return path.isAbsolute(envPath) ? envPath : path.resolve(root, envPath);
  return projectPaths(root).config;
}

export interface LoadedConfig {
  config: Config;
  file: string;
  exists: boolean;
  issues: ReturnType<typeof parseConfigText>['issues'];
}

/** Load config from disk; missing file yields defaults based on the repo directory name. */
export async function loadProjectConfig(root: string): Promise<LoadedConfig> {
  const file = resolveConfigPath(root);
  let raw: string | null = null;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (e: any) {
    if (e?.code !== 'ENOENT') throw e;
  }
  if (raw === null) {
    return { config: defaultConfig({ projectName: path.basename(root) }), file, exists: false, issues: [] };
  }
  const res = parseConfigText(raw);
  if (!res.ok) {
    const msg = res.issues.map((i) => `${i.target ?? ''} ${i.message}`).join('; ');
    throw new GatelaneError('CONFIG', `配置无效（${file}）：${msg}`, '按错误中的字段路径修正 .gatelane/config.yaml');
  }
  return { config: res.config, file, exists: true, issues: [] };
}

export interface RawCardFile {
  fileName: string;
  filePath: string;
  raw: string;
}

export async function loadRawCards(root: string): Promise<RawCardFile[]> {
  const dir = projectPaths(root).cards;
  let names: string[];
  try {
    names = (await fs.readdir(dir)).filter((n) => n.endsWith('.md')).sort();
  } catch (e: any) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
  const out: RawCardFile[] = [];
  for (const n of names) {
    const filePath = path.join(dir, n);
    out.push({ fileName: n, filePath, raw: await fs.readFile(filePath, 'utf8') });
  }
  return out;
}

export async function loadRawSpecs(root: string): Promise<RawCardFile[]> {
  const dir = projectPaths(root).specs;
  let names: string[];
  try {
    names = (await fs.readdir(dir)).filter((n) => n.endsWith('.md')).sort();
  } catch (e: any) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
  const out: RawCardFile[] = [];
  for (const n of names) {
    const filePath = path.join(dir, n);
    out.push({ fileName: n, filePath, raw: await fs.readFile(filePath, 'utf8') });
  }
  return out;
}

export async function loadRawAgents(root: string): Promise<{ fileName: string; filePath: string; raw: string }[]> {
  const dir = projectPaths(root).runtimeAgents;
  let names: string[];
  try {
    names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort();
  } catch (e: any) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
  const out: { fileName: string; filePath: string; raw: string }[] = [];
  for (const n of names) {
    const filePath = path.join(dir, n);
    out.push({ fileName: n, filePath, raw: await fs.readFile(filePath, 'utf8') });
  }
  return out;
}

export async function loadRawFlowRuntimes(root: string): Promise<{ fileName: string; filePath: string; raw: string }[]> {
  const dir = projectPaths(root).runtimeFlows;
  let names: string[];
  try {
    names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort();
  } catch (e: any) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
  const out: { fileName: string; filePath: string; raw: string }[] = [];
  for (const n of names) {
    const filePath = path.join(dir, n);
    out.push({ fileName: n, filePath, raw: await fs.readFile(filePath, 'utf8') });
  }
  return out;
}

export async function loadRawFlowTemplates(root: string): Promise<{ fileName: string; filePath: string; raw: string }[]> {
  const dir = projectPaths(root).flows;
  let names: string[];
  try {
    names = (await fs.readdir(dir)).filter((n) => n.endsWith('.yaml') || n.endsWith('.yml')).sort();
  } catch (e: any) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
  const out: { fileName: string; filePath: string; raw: string }[] = [];
  for (const n of names) {
    const filePath = path.join(dir, n);
    out.push({ fileName: n, filePath, raw: await fs.readFile(filePath, 'utf8') });
  }
  return out;
}
