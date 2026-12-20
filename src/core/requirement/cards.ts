import type { Card } from '../model/card';
import type { Config } from '../config/schema';
import type { RuleFinding } from '../rules/registry';
import { finding } from '../rules/registry';
import { splitCardBlocks } from '../card/import';
import { parseCard, cardFileName } from '../card/parse';
import { checkCard } from '../card/check';
import { updateFrontmatterFields } from '../../adapters/fs/frontmatter';

/** Extract raw card markdown blocks from a multi-card split result. */
export function extractCardBlocks(raw: string): string[] {
  if (!raw || !raw.trim()) return [];
  const blocks = splitCardBlocks(raw).map((b) => b.block.replace(/\r\n/g, '\n').trimEnd() + '\n');
  if (blocks.length) return blocks;
  if (/^\s*---/.test(raw) && /^\s*id\s*:/m.test(raw)) {
    return [raw.replace(/\r\n/g, '\n').trimEnd() + '\n'];
  }
  return [];
}

export interface PreparedRequirementCard {
  card: Card;
  /** Full markdown to write (frontmatter includes requirement: <reqId>). */
  raw: string;
  fileName: string;
  /** True when a card with the same id already exists in the project and belongs to this requirement. */
  isUpdate: boolean;
  existingFilePath?: string;
  ok: boolean;
  issues: RuleFinding[];
}

export interface PrepareRequirementCardsInput {
  raw: string;
  requirementId: string;
  projectCards: Card[];
  config: Config;
  specs: Record<string, { status: string; version: number }>;
  planText?: (cardId: string) => string | null;
  bugIds?: string[];
}

export interface PrepareRequirementCardsResult {
  cards: PreparedRequirementCard[];
  errors: number;
  issues: RuleFinding[];
}

/**
 * Pure validation/planning for importing a multi-card markdown produced by the split step.
 * Attaches `requirement: <reqId>` to each card, rejects id collisions with cards from other
 * requirements, and runs the shared DoR rules (C001–C014) against the project context.
 */
export function prepareRequirementCards(input: PrepareRequirementCardsInput): PrepareRequirementCardsResult {
  const blocks = extractCardBlocks(input.raw);
  if (!blocks.length) {
    const issue = finding('IMPORT', 'error', '没有可解析的卡片块（需要以 --- frontmatter 开头且包含 id 的卡片）', {
      hint: '按拆卡指令包输出的多卡 Markdown 格式提交拆卡结果',
    });
    return { cards: [], errors: 1, issues: [issue] };
  }

  const existingById = new Map(input.projectCards.map((c) => [c.id, c]));
  const prepared: PreparedRequirementCard[] = [];

  // First pass: parse ids so cross-card dependencies can be validated together.
  const drafts: { raw: string; id: string; issues: RuleFinding[] }[] = [];
  for (const block of blocks) {
    let parsed = parseCard(block, 'cards/unknown.md');
    let rawOut = block.replace(/\r\n/g, '\n');
    const declaredReq = parsed.card.rawData?.requirement;
    const issues: RuleFinding[] = [...parsed.parseIssues];
    if (declaredReq !== undefined && declaredReq !== null && String(declaredReq).trim() !== '' && String(declaredReq) !== input.requirementId) {
      issues.push(
        finding('IMPORT', 'error', `卡片 ${parsed.card.id} 的 requirement 字段为 ${String(declaredReq)}，与当前需求 ${input.requirementId} 不一致`, {
          target: parsed.card.id,
          hint: '移除或改为当前需求 ID 后重新提交',
        }),
      );
    }
    if (String(declaredReq ?? '') !== input.requirementId) {
      try {
        rawOut = updateFrontmatterFields(rawOut, { requirement: input.requirementId });
        parsed = parseCard(rawOut, 'cards/unknown.md');
      } catch (e: any) {
        issues.push(finding('IMPORT', 'error', `无法写入 requirement 字段：${e?.message ?? String(e)}`, { target: parsed.card.id }));
      }
    }
    drafts.push({ raw: rawOut, id: parsed.card.id, issues });
  }
  const countById = new Map<string, number>();
  for (const d of drafts) countById.set(d.id, (countById.get(d.id) ?? 0) + 1);
  const incomingIds = drafts.map((d) => d.id);
  const allIds = [...new Set([...input.projectCards.map((c) => c.id), ...incomingIds])];

  for (const d of drafts) {
    const existing = existingById.get(d.id);
    const issues = [...d.issues];
    let isUpdate = false;
    let existingFilePath: string | undefined;
    if ((countById.get(d.id) ?? 0) > 1) {
      issues.push(
        finding('IMPORT', 'error', `卡片 ID ${d.id} 在本次拆卡结果中重复（出现 ${countById.get(d.id)} 次）`, {
          target: d.id,
          hint: '为每张卡使用唯一 ID 后重新提交或取消勾选重复项',
        }),
      );
    }
    if (existing) {
      existingFilePath = existing.filePath;
      if (String(existing.requirement ?? '') === input.requirementId) {
        isUpdate = true;
      } else {
        issues.push(
          finding('IMPORT', 'error', `卡片 ID ${d.id} 已被项目中的其他任务占用（requirement=${existing.requirement ?? '无'}）`, {
            target: d.id,
            hint: '换一个卡片 ID，或先把已有卡移出项目',
          }),
        );
      }
    }
    const fileName = existingFilePath
      ? existingFilePath.replace(/\\/g, '/').split('/').pop()!
      : cardFileName({ id: d.id, title: parseCard(d.raw, 'x.md').card.title });
    const parsed = parseCard(d.raw, `cards/${fileName}`);
    const res = checkCard(
      parsed.card,
      {
        config: input.config,
        allCardIds: allIds,
        specs: input.specs,
        planText: input.planText,
        ...(input.bugIds ? { bugIds: input.bugIds } : {}),
      },
      [...parsed.parseIssues, ...issues],
    );
    const finalIssues = dedupeFindings(res.issues);
    prepared.push({
      card: parsed.card,
      raw: d.raw,
      fileName,
      isUpdate,
      ...(existingFilePath ? { existingFilePath } : {}),
      ok: !finalIssues.some((i) => i.level === 'error'),
      issues: finalIssues,
    });
  }
  const issues = prepared.flatMap((p) => p.issues);
  const errors = prepared.filter((p) => !p.ok).length || issues.filter((i) => i.level === 'error').length;
  return { cards: prepared, errors, issues };
}

function dedupeFindings(list: RuleFinding[]): RuleFinding[] {
  const seen = new Set<string>();
  const out: RuleFinding[] = [];
  for (const f of list) {
    const k = `${f.rule}|${f.level}|${f.message}|${f.target ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(f);
  }
  return out;
}

export interface SplitResultCandidate {
  index: number;
  id: string;
  title: string;
  type: string;
  risk: string;
  size: string;
  dependsOn: string[];
  acceptanceCount: number;
  writeScope: string[];
  requirement: string | null;
  /** Raw markdown block from split-result.md (for preview / candidate editing). */
  markdown: string;
  ok: boolean;
  isUpdate: boolean;
  issues: RuleFinding[];
}

export interface SplitResultPreview {
  candidates: SplitResultCandidate[];
  issues: RuleFinding[];
  errors: number;
  okCount: number;
}

/** Non-mutating preview of a split result: parsed candidates with validation issues for selection UI. */
export function previewSplitResult(input: PrepareRequirementCardsInput): SplitResultPreview {
  const blocks = extractCardBlocks(input.raw);
  if (!blocks.length) {
    return {
      candidates: [],
      issues: [
        finding('IMPORT', 'error', '拆卡结果中没有可解析的卡片块（需要以 --- frontmatter 开头且包含 id 的卡片）', {
          hint: '让 Agent 按拆卡指令包输出多卡 Markdown 后重新提交',
        }),
      ],
      errors: 1,
      okCount: 0,
    };
  }
  const prepared = prepareRequirementCards(input);
  const candidates: SplitResultCandidate[] = prepared.cards.map((p, i) => ({
    index: i,
    id: p.card.id,
    title: p.card.title,
    type: p.card.type,
    risk: p.card.risk,
    size: p.card.size,
    dependsOn: [...p.card.dependsOn],
    acceptanceCount: p.card.acceptance.length,
    writeScope: [...p.card.writeScope],
    requirement: p.card.requirement ?? null,
    markdown: blocks[i] ?? p.raw,
    ok: p.ok,
    isUpdate: p.isUpdate,
    issues: p.issues,
  }));
  return {
    candidates,
    issues: prepared.issues,
    errors: candidates.filter((c) => !c.ok).length,
    okCount: candidates.filter((c) => c.ok).length,
  };
}
