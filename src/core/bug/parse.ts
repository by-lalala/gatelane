import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { splitFrontmatter } from '../../adapters/fs/frontmatter';
import { GatelaneError } from '../../shared/errors';
import type {
  Bug,
  BugFixMode,
  BugMeta,
  BugRootCauseCategory,
  BugSeverity,
  BugStatus,
} from './model';
import { BUG_ID_RE, BUG_STATUSES } from './model';

export function nextBugId(existingIds: string[]): string {
  let max = 0;
  for (const id of existingIds) {
    const m = /^bug-(\d+)$/.exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `bug-${String(max + 1).padStart(4, '0')}`;
}

export function isValidBugId(id: string): boolean {
  return BUG_ID_RE.test(id);
}

function asNullableString(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s : null;
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => String(x)).filter((x) => x.trim().length > 0);
}

export function metaFromFrontmatter(data: Record<string, any>, fallbackId: string): BugMeta {
  const rawStatus = String(data.status ?? 'new');
  const status: BugStatus = (BUG_STATUSES as string[]).includes(rawStatus) ? (rawStatus as BugStatus) : 'new';
  const severity = String(data.severity ?? 'S3') as BugSeverity;
  const fixMode = String(data.fix_mode ?? 'standard') as BugFixMode;
  const rootCauseCategory = asNullableString(data.root_cause_category) as BugRootCauseCategory | null;
  return {
    id: String(data.id ?? fallbackId),
    title: String(data.title ?? '未命名缺陷'),
    project: String(data.project ?? ''),
    status,
    severity,
    fixMode,
    owner: String(data.owner ?? ''),
    reporter: String(data.reporter ?? ''),
    environment: String(data.environment ?? ''),
    affectedVersion: String(data.affected_version ?? ''),
    fixedVersion: asNullableString(data.fixed_version),
    rootCauseCategory,
    rootCause: String(data.root_cause ?? ''),
    reproVerified: data.repro_verified === true || data.repro_verified === 'true',
    reproCommand: String(data.repro_command ?? ''),
    requirement: asNullableString(data.requirement),
    branch: asNullableString(data.branch),
    branchMergedAt: asNullableString(data.branch_merged_at),
    mergeCommit: asNullableString(data.merge_commit),
    acceptedBy: asNullableString(data.accepted_by),
    acceptedAt: asNullableString(data.accepted_at),
    duplicateOf: asNullableString(data.duplicate_of),
    closeReason: String(data.close_reason ?? ''),
    linkedCards: asStringArray(data.linked_cards),
    reopenedCount: Number.isFinite(Number(data.reopened_count)) ? Number(data.reopened_count) : 0,
    ddl: asNullableString(data.ddl),
    createdAt: String(data.created_at ?? ''),
    updatedAt: String(data.updated_at ?? data.created_at ?? ''),
    closedAt: asNullableString(data.closed_at),
    confirmedAt: asNullableString(data.confirmed_at),
  };
}

export function parseBug(raw: string, filePath: string): Bug {
  const sp = splitFrontmatter(raw);
  const folder = filePath.replace(/\\/g, '/').split('/').slice(-2)[0] ?? 'bug-0000';
  let data: Record<string, any> = {};
  let content = raw;
  if (sp) {
    try {
      data = (parseYaml(sp.fm) ?? {}) as Record<string, any>;
    } catch (e: any) {
      throw new GatelaneError('VALIDATION', `bug.md frontmatter 解析失败：${e?.message ?? String(e)}`, '检查 YAML 语法');
    }
    content = sp.body.replace(/^\r?\n/, '');
  }
  const meta = metaFromFrontmatter(data, folder);
  return { ...meta, content, raw, filePath, data };
}

/** Snake-case frontmatter fields derived from BugMeta (used for creation and Document-API patches). */
export function bugFrontmatterData(meta: BugMeta): Record<string, unknown> {
  return {
    id: meta.id,
    title: meta.title,
    project: meta.project,
    status: meta.status,
    severity: meta.severity,
    fix_mode: meta.fixMode,
    owner: meta.owner,
    reporter: meta.reporter,
    environment: meta.environment,
    affected_version: meta.affectedVersion,
    fixed_version: meta.fixedVersion ?? null,
    root_cause_category: meta.rootCauseCategory ?? null,
    root_cause: meta.rootCause,
    repro_verified: !!meta.reproVerified,
    repro_command: meta.reproCommand,
    requirement: meta.requirement ?? null,
    branch: meta.branch ?? null,
    branch_merged_at: meta.branchMergedAt ?? null,
    merge_commit: meta.mergeCommit ?? null,
    accepted_by: meta.acceptedBy ?? null,
    accepted_at: meta.acceptedAt ?? null,
    duplicate_of: meta.duplicateOf ?? null,
    close_reason: meta.closeReason,
    linked_cards: [...(meta.linkedCards ?? [])],
    reopened_count: Number(meta.reopenedCount ?? 0),
    ddl: meta.ddl ?? null,
    created_at: meta.createdAt,
    updated_at: meta.updatedAt,
    confirmed_at: meta.confirmedAt ?? null,
    closed_at: meta.closedAt ?? null,
  };
}

export function serializeBug(meta: BugMeta, content: string): string {
  const yaml = stringifyYaml(bugFrontmatterData(meta)).trimEnd();
  const body = content.replace(/\r\n/g, '\n').replace(/^\n+/, '').trimEnd();
  return `---\n${yaml}\n---\n\n${body}\n`;
}
