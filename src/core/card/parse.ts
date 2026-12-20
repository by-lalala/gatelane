import crypto from 'node:crypto';
import { parseFrontmatter } from '../../adapters/fs/frontmatter';
import type { Acceptance, Card, CardPlanState, CardStatus, CardType, ContractRef, RiskLevel, SizeLevel } from '../model/card';
import { finding, type RuleFinding } from '../rules/registry';

export function sha256Hex(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

export function cardFileName(card: Pick<Card, 'id' | 'title'>): string {
  const slug = (card.title || 'card')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '') || 'card';
  return `${card.id}-${slug}.md`;
}

function toStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => String(x));
}

function toAcceptance(v: unknown): Acceptance[] {
  if (!Array.isArray(v)) return [];
  return v.map((a: any, i) => ({
    id: String(a?.id ?? `AC${i + 1}`),
    text: String(a?.text ?? ''),
    verify: String(a?.verify ?? ''),
  }));
}

function toContractRefs(v: unknown): ContractRef[] {
  if (!Array.isArray(v)) return [];
  return v.map((r: any) => ({ spec: String(r?.spec ?? ''), version: Number(r?.version ?? NaN) }));
}

export interface ParseCardResult {
  card: Card;
  raw: string;
  hash: string;
  parseIssues: RuleFinding[];
}

export function parseCard(raw: string, filePath: string): ParseCardResult {
  const fileName = filePath.replace(/\\/g, '/').split('/').pop() ?? filePath;
  const fileIdGuess = fileName.replace(/\.md$/, '').split('-')[0];
  let data: Record<string, any> = {};
  let body = '';
  const parseIssues: RuleFinding[] = [];
  try {
    const fm = parseFrontmatter(raw);
    data = fm.data;
    body = fm.body;
    if (!fm.hasFrontmatter) {
      parseIssues.push(finding('C001', 'error', '缺少 YAML frontmatter', { target: fileName, hint: '卡片文件必须以 --- 包裹的 frontmatter 开头' }));
    }
  } catch (e: any) {
    parseIssues.push(finding('C001', 'error', `frontmatter 解析失败：${e?.message ?? String(e)}`, { target: fileName, hint: '检查 YAML 语法' }));
  }

  const planRaw = (data.plan ?? {}) as Record<string, any>;
  const plan: CardPlanState = {
    required: Boolean(planRaw.required ?? false),
    approvedBy: planRaw.approved_by ?? null,
    approvedAt: planRaw.approved_at ?? null,
  };

  const card: Card = {
    id: String(data.id ?? fileIdGuess ?? ''),
    title: String(data.title ?? ''),
    type: String(data.type ?? 'feature') as CardType,
    status: String(data.status ?? 'backlog') as CardStatus,
    risk: String(data.risk ?? 'low') as RiskLevel,
    size: String(data.size ?? 'M') as SizeLevel,
    dependsOn: toStringArray(data.depends_on),
    writeScope: toStringArray(data.write_scope),
    readOnly: toStringArray(data.read_only),
    contractRefs: toContractRefs(data.contract_refs),
    acceptance: toAcceptance(data.acceptance),
    verifyCommands: toStringArray(data.verify_commands),
    outOfScope: toStringArray(data.out_of_scope),
    estimatedFiles: data.estimated_files === undefined || data.estimated_files === null ? undefined : Number(data.estimated_files),
    reviewer: data.reviewer ?? null,
    requirement: data.requirement === undefined || data.requirement === null ? null : String(data.requirement),
    bug: data.bug === undefined || data.bug === null || String(data.bug).trim() === '' ? null : String(data.bug).trim(),
    agentRole:
      data.agent_role === undefined || data.agent_role === null || String(data.agent_role).trim() === '' ? null : String(data.agent_role).trim(),
    plan,
    body,
    filePath,
    rawData: data,
  };

  return { card, raw, hash: sha256Hex(raw), parseIssues };
}
