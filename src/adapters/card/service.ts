import path from 'node:path';
import fsSync from 'node:fs';
import { readTextFile, writeFileAtomic, readJsonFile } from '../fs/atomic';
import { updateFrontmatterFields } from '../fs/frontmatter';
import { loadProjectConfig, projectPaths, loadRawCards, loadRawSpecs } from '../fs/project';
import { readEvents, appendEvent, makeEvent } from '../fs/events';
import { headSha } from '../git/git';
import { parseCard } from '../../core/card/parse';
import { parseSpec } from '../../core/spec/parse';
import { parsePlan } from '../../core/plan';
import { checkCard } from '../../core/card/check';
import {
  CARD_STATUSES,
  CARD_STATUS_LABELS,
  nextCardStatuses,
  type Card,
  type CardStatus,
} from '../../core/model/card';
import { validateTransition, transitionEventData } from '../../core/card/state';
import { wipCounts } from '../../core/dispatch/ready';
import { hasApprovedReview } from '../../core/review';
import {
  parseVerifyJson,
  parseManualYaml,
  upsertHumanVerification,
  serializeManual,
  hasHumanVerification,
} from '../../core/verify/evidence';
import type { ManualEvidence, VerifyEvidence, HumanVerification } from '../../core/model/evidence';
import type { Config } from '../../core/config/schema';
import type { RuleFinding } from '../../core/rules/registry';
import type { GatelaneEvent } from '../../core/model/event';
import { defaultConfig } from '../../core/config/schema';
import { GatelaneError } from '../../shared/errors';

export interface CardEntry {
  card: Card;
  raw: string;
  hash: string;
  filePath: string;
  parseIssues: RuleFinding[];
}

async function loadCardEntries(projectDir: string): Promise<CardEntry[]> {
  const raws = await loadRawCards(projectDir);
  return raws.map((r) => {
    const p = parseCard(r.raw, r.filePath);
    return { card: p.card, raw: r.raw, hash: p.hash, filePath: r.filePath, parseIssues: p.parseIssues };
  });
}

function findEntry(entries: CardEntry[], id: string): CardEntry | undefined {
  return entries.find((e) => e.card.id === id) ?? entries.find((e) => e.card.id.toLowerCase() === id.toLowerCase());
}

function makePlanTextLoader(projectDir: string): (cardId: string) => string | null {
  const cache = new Map<string, string | null>();
  const plansDir = projectPaths(projectDir).plans;
  return (cardId: string) => {
    if (cache.has(cardId)) return cache.get(cardId) ?? null;
    const p = path.join(plansDir, `${cardId}.md`);
    const text = fsSync.existsSync(p) ? fsSync.readFileSync(p, 'utf8') : null;
    cache.set(cardId, text);
    return text;
  };
}

async function readEvidence(projectDir: string, cardId: string): Promise<{ verify: VerifyEvidence | null; manual: ManualEvidence | null }> {
  const dir = projectPaths(projectDir).evidenceDir(cardId);
  const verifyRaw = await readTextFile(path.join(dir, 'verify.json'));
  const manualRaw = await readTextFile(path.join(dir, 'manual.yaml'));
  return { verify: parseVerifyJson(verifyRaw), manual: parseManualYaml(manualRaw, cardId) };
}

async function gatePassedAtHead(projectDir: string, events: GatelaneEvent[], cardId: string, head: string): Promise<boolean> {
  if (!head) return false;
  const gateDir = projectPaths(projectDir).gateDir;
  try {
    const names = (await fsSync.promises.readdir(gateDir)).filter((n) => n.startsWith(`${cardId}-`) && n.endsWith('.json')).sort();
    for (const n of names) {
      const obj = await readJsonFile<any>(path.join(gateDir, n));
      if (obj && obj.passed === true && obj.head === head) return true;
    }
  } catch {
    // no gate dir
  }
  return events.some((e) => e.event === 'gate_run' && e.card === cardId && e.data?.passed === true && e.data?.head_sha === head);
}

interface TransitionState {
  config: Config;
  entries: CardEntry[];
  entry: CardEntry;
  card: Card;
  checkErrors: number;
  planExists: boolean;
  planApproved: boolean;
  evidence: { verify: VerifyEvidence | null; manual: ManualEvidence | null };
  events: GatelaneEvent[];
  head: string;
  cardsById: Record<string, Card>;
  wip: { inProgress: number; inReview: number };
}

async function buildTransitionState(projectDir: string, cardId: string): Promise<TransitionState> {
  const config = (await loadProjectConfig(projectDir).catch(() => ({ config: defaultConfig({ projectName: path.basename(projectDir) }) }))).config;
  const entries = await loadCardEntries(projectDir);
  const entry = findEntry(entries, cardId);
  if (!entry) throw new GatelaneError('NOT_FOUND', `未找到卡片：${cardId}`, '运行 gatelane card list 查看可用卡');
  const card = entry.card;
  // specs map for checkCard
  const specMap: Record<string, { status: string; version: number }> = {};
  try {
    for (const r of await loadRawSpecs(projectDir)) {
      try {
        const spec = parseSpec(r.raw, r.filePath);
        if (spec.id) specMap[spec.id] = { status: spec.status, version: spec.version };
      } catch {
        // skip broken specs
      }
    }
  } catch {
    // no specs
  }
  const checkRes = checkCard(
    card,
    { config, allCardIds: entries.map((e) => e.card.id), specs: specMap, planText: makePlanTextLoader(projectDir) },
    entry.parseIssues,
  );
  const checkErrors = checkRes.issues.filter((i) => i.level === 'error').length;
  // plan state
  const planFile = path.join(projectPaths(projectDir).plans, `${card.id}.md`);
  const planRaw = await readTextFile(planFile);
  let planApproved = false;
  if (planRaw) {
    try {
      const plan = parsePlan(planRaw, planFile);
      planApproved = !!plan && plan.status === 'approved' && !!String(plan.approvedBy ?? '').trim();
    } catch {
      planApproved = false;
    }
  }
  const evidence = await readEvidence(projectDir, card.id);
  const events = await readEvents(projectPaths(projectDir).events).catch(() => []);
  let head = '';
  try {
    head = await headSha(projectDir);
  } catch {
    head = '';
  }
  const cardsById: Record<string, Card> = {};
  for (const e of entries) cardsById[e.card.id] = e.card;
  return {
    config,
    entries,
    entry,
    card,
    checkErrors,
    planExists: planRaw !== null,
    planApproved,
    evidence,
    events,
    head,
    cardsById,
    wip: wipCounts(entries.map((e) => e.card)),
  };
}

export interface CardTransitionOption {
  target: CardStatus;
  label: string;
  allowed: boolean;
  missing: string[];
}

export interface CardTransitionsView {
  current: CardStatus;
  currentLabel: string;
  humanVerified: boolean;
  humanVerification: HumanVerification | null;
  options: CardTransitionOption[];
}

/** Evaluate next-step availability (same state machine as `card move`) for UI display. */
export async function svcGetCardTransitions(projectDir: string, cardId: string): Promise<CardTransitionsView> {
  const st = await buildTransitionState(projectDir, cardId);
  const humanVerified = hasHumanVerification(st.evidence.manual);
  const reviewApproved = hasApprovedReview(st.events, st.card.id);
  const gateOk = await gatePassedAtHead(projectDir, st.events, st.card.id, st.head);
  const options: CardTransitionOption[] = [];
  for (const target of nextCardStatuses(st.card.status)) {
    const tr = validateTransition({
      card: st.card,
      target,
      // operator name is supplied by the caller at execution time; preview treats merged's --by as satisfied
      by: target === 'merged' ? '（操作人）' : undefined,
      config: st.config,
      cardsById: st.cardsById,
      cardCheckErrors: st.checkErrors,
      planExists: st.planExists,
      planApproved: st.planApproved,
      verifyEvidence: st.evidence.verify,
      manual: st.evidence.manual,
      headSha: st.head,
      reviewApproved,
      gatePassedAtHead: gateOk,
      inProgressCount: st.wip.inProgress,
      inReviewCount: st.wip.inReview,
    });
    options.push({ target, label: CARD_STATUS_LABELS[target] ?? target, allowed: tr.ok, missing: tr.missing });
  }
  return {
    current: st.card.status,
    currentLabel: CARD_STATUS_LABELS[st.card.status] ?? st.card.status,
    humanVerified,
    humanVerification: st.evidence.manual?.verification ?? null,
    options,
  };
}

export interface MoveCardInput {
  target: string;
  by?: string;
  reason?: string;
  force?: boolean;
}

export interface MoveCardResult {
  ok: boolean;
  from?: CardStatus;
  to?: CardStatus;
  missing?: string[];
  data?: Record<string, unknown>;
}

/** Shared card status transition used by CLI `card move` and board API. */
export async function svcMoveCard(projectDir: string, cardId: string, input: MoveCardInput, now: Date = new Date()): Promise<MoveCardResult> {
  if (!(CARD_STATUSES as string[]).includes(input.target)) {
    throw new GatelaneError('USAGE', `未知状态：${input.target}`, `可选：${CARD_STATUSES.join(' / ')}`);
  }
  const target = input.target as CardStatus;
  const st = await buildTransitionState(projectDir, cardId);
  const tr = validateTransition({
    card: st.card,
    target,
    reason: input.reason,
    by: input.by,
    config: st.config,
    cardsById: st.cardsById,
    cardCheckErrors: st.checkErrors,
    planExists: st.planExists,
    planApproved: st.planApproved,
    verifyEvidence: st.evidence.verify,
    manual: st.evidence.manual,
    headSha: st.head,
    reviewApproved: hasApprovedReview(st.events, st.card.id),
    gatePassedAtHead: await gatePassedAtHead(projectDir, st.events, st.card.id, st.head),
    inProgressCount: st.wip.inProgress,
    inReviewCount: st.wip.inReview,
  });
  if (!tr.ok) return { ok: false, missing: tr.missing };
  const updatedRaw = updateFrontmatterFields(st.entry.raw, { status: target });
  await writeFileAtomic(st.entry.filePath, updatedRaw);
  const data = transitionEventData(st.card.status, target, { by: input.by, reason: input.reason, force: !!input.force });
  await appendEvent(projectPaths(projectDir).events, makeEvent('card_status', data, st.card.id, now));
  return { ok: true, from: st.card.status, to: target, data };
}

export interface HumanVerifyInput {
  by?: string;
  note?: string;
}

export interface HumanVerifyResult {
  cardId: string;
  verification: HumanVerification | null;
  file: string;
}

const HUMAN_VERIFY_ALLOWED_STATUSES: CardStatus[] = ['verified', 'reviewed', 'merged', 'done'];

/** Record card-level human verification (required before a card can be moved to done / 验收完毕). */
export async function svcHumanVerifyCard(projectDir: string, cardId: string, input: HumanVerifyInput, now: Date = new Date()): Promise<HumanVerifyResult> {
  const by = String(input.by ?? '').trim();
  if (!by) throw new GatelaneError('VALIDATION', '人工验证必须填写验证人（by）', '由实际验收人署名');
  const entries = await loadCardEntries(projectDir);
  const entry = findEntry(entries, cardId);
  if (!entry) throw new GatelaneError('NOT_FOUND', `未找到卡片：${cardId}`);
  const card = entry.card;
  if (!HUMAN_VERIFY_ALLOWED_STATUSES.includes(card.status)) {
    throw new GatelaneError(
      'VALIDATION',
      `卡片 ${card.id} 当前状态为 ${card.status}（${CARD_STATUS_LABELS[card.status] ?? card.status}），需先完成自检（流转到 verified）后才能人工验证`,
      '先运行 verify 并把卡片流转到 verified，再由验收人确认',
    );
  }
  const evidence = await readEvidence(projectDir, card.id);
  const note = input.note ? String(input.note).trim() : undefined;
  const updated = upsertHumanVerification(evidence.manual, card.id, by, note || undefined, now);
  const evidenceDir = projectPaths(projectDir).evidenceDir(card.id);
  const file = path.join(evidenceDir, 'manual.yaml');
  await writeFileAtomic(file, serializeManual(updated));
  await appendEvent(
    projectPaths(projectDir).events,
    makeEvent('card_human_verified', { by, ...(note ? { note } : {}) }, card.id, now),
  );
  return {
    cardId: card.id,
    verification: updated.verification ?? null,
    file: path.relative(projectDir, file).replace(/\\/g, '/'),
  };
}
