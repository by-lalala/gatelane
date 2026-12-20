import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { splitFrontmatter } from '../../adapters/fs/frontmatter';
import { GatelaneError } from '../../shared/errors';
import type { Requirement, RequirementAiState, RequirementMeta, RequirementStatus } from './model';
import { REQUIREMENT_ID_RE, REQUIREMENT_STATUSES } from './model';

export function nextRequirementId(existingIds: string[]): string {
  let max = 0;
  for (const id of existingIds) {
    const m = /^req-(\d+)$/.exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `req-${String(max + 1).padStart(4, '0')}`;
}

export function isValidRequirementId(id: string): boolean {
  return REQUIREMENT_ID_RE.test(id);
}

export function metaFromFrontmatter(data: Record<string, any>, fallbackId: string): RequirementMeta {
  const rawStatus = String(data.status ?? 'draft');
  const status: RequirementStatus = (REQUIREMENT_STATUSES as string[]).includes(rawStatus)
    ? (rawStatus as RequirementStatus)
    : 'draft';
  const rawAi = String(data.ai_state ?? 'none');
  const aiState: RequirementAiState = ['none', 'running', 'done', 'failed'].includes(rawAi)
    ? (rawAi as RequirementAiState)
    : 'none';
  return {
    id: String(data.id ?? fallbackId),
    title: String(data.title ?? '未命名需求'),
    project: String(data.project ?? ''),
    status,
    owner: String(data.owner ?? ''),
    sourceName: data.source_name ?? null,
    branch: typeof data.branch === 'string' && data.branch.trim() ? data.branch.trim() : null,
    ddl: typeof data.ddl === 'string' && data.ddl.trim() ? data.ddl.trim() : null,
    createdAt: String(data.created_at ?? ''),
    updatedAt: String(data.updated_at ?? data.created_at ?? ''),
    aiState,
    aiOptimizer: data.ai_optimizer ?? null,
    aiOptimizedAt: data.ai_optimized_at ?? null,
    aiError: data.ai_error ?? null,
    confirmedAt: data.confirmed_at ?? null,
    splitAt: data.split_at ?? null,
    startedAt: data.started_at ?? null,
    completedAt: data.completed_at ?? null,
  };
}

export function parseRequirement(raw: string, filePath: string): Requirement {
  const sp = splitFrontmatter(raw);
  const fileBase = filePath.replace(/\\/g, '/').split('/').slice(-2)[0] ?? 'req-0000';
  let data: Record<string, any> = {};
  let content = raw;
  if (sp) {
    try {
      data = (parseYaml(sp.fm) ?? {}) as Record<string, any>;
    } catch (e: any) {
      throw new GatelaneError('VALIDATION', `requirement.md frontmatter 解析失败：${e?.message ?? String(e)}`, '检查 YAML 语法');
    }
    content = sp.body.replace(/^\r?\n/, '');
  }
  const meta = metaFromFrontmatter(data, fileBase);
  return { ...meta, content, raw, filePath, data };
}

function metaToFrontmatter(meta: RequirementMeta): Record<string, unknown> {
  return {
    id: meta.id,
    title: meta.title,
    project: meta.project,
    status: meta.status,
    owner: meta.owner,
    source_name: meta.sourceName ?? null,
    ...(meta.branch ? { branch: meta.branch } : {}),
    ...(meta.ddl ? { ddl: meta.ddl } : {}),
    created_at: meta.createdAt,
    updated_at: meta.updatedAt,
    ai_state: meta.aiState,
    ai_optimizer: meta.aiOptimizer ?? null,
    ai_optimized_at: meta.aiOptimizedAt ?? null,
    ai_error: meta.aiError ?? null,
    confirmed_at: meta.confirmedAt ?? null,
    split_at: meta.splitAt ?? null,
    started_at: meta.startedAt ?? null,
    completed_at: meta.completedAt ?? null,
  };
}

export function serializeRequirement(meta: RequirementMeta, content: string): string {
  const yaml = stringifyYaml(metaToFrontmatter(meta)).trimEnd();
  const body = content.replace(/\r\n/g, '\n').replace(/^\n+/, '').trimEnd();
  return `---\n${yaml}\n---\n\n${body}\n`;
}
