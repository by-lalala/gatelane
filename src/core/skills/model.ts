import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { finding, type RuleFinding } from '../rules/registry';

/** Skill id rule: lowercase letter start, lowercase letters / digits / hyphens, max 48 chars. */
export const SKILL_ID_RE = /^[a-z][a-z0-9-]{0,47}$/;

export type SkillOrigin = 'manual' | 'ai' | 'distilled';

export const SKILL_ORIGIN_LABELS: Record<SkillOrigin, string> = {
  manual: '手动创建',
  ai: 'AI 生成',
  distilled: '需求/任务卡蒸馏',
};

export interface Skill {
  id: string;
  name: string;
  description: string;
  tags: string[];
  /** Creation origin (manual edit keeps the original origin). */
  source: SkillOrigin;
  /** Requirement / task-card ids used as distillation sources. */
  sources: string[];
  createdAt: string;
  updatedAt: string;
  body: string;
}

export interface SkillSummary {
  id: string;
  name: string;
  description: string;
  tags: string[];
  source: SkillOrigin;
  sources: string[];
  createdAt: string;
  updatedAt: string;
  preview: string;
  bodyLength: number;
}

export interface SkillDraftInput {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  tags?: unknown;
  body?: unknown;
}

export interface SkillDraftNormalized {
  id: string;
  name: string;
  description: string;
  tags: string[];
  body: string;
}

export interface SkillDraftValidation {
  ok: boolean;
  issues: RuleFinding[];
  normalized: SkillDraftNormalized;
}

export type SkillParseResult =
  | { ok: true; skill: Skill }
  | { ok: false; error: string };

/** Derive a skill id slug from a display name (falls back to "skill" for non-ASCII names). */
export function slugifySkillId(input: unknown): string {
  const s = String(input ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || 'skill';
}

export function normalizeSkillTags(raw: unknown): string[] {
  const arr = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,，]/) : [];
  const out: string[] = [];
  for (const x of arr) {
    const t = String(x ?? '').trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 16);
}

export function normalizeSkillSources(raw: unknown): string[] {
  const arr = Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  for (const x of arr) {
    const t = String(x ?? '').trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 64);
}

export function normalizeSkillBody(raw: unknown): string {
  const t = String(raw ?? '').replace(/\r\n/g, '\n').replace(/^\n+/, '').trimEnd();
  return t ? t + '\n' : '';
}

export function defaultSkillBody(name: string, description?: string): string {
  return [
    `# ${name.trim() || '未命名 Skill'}`,
    '',
    description?.trim() ? `> ${description.trim()}` : '> 一句话说明这个 Skill 解决什么问题、什么时候使用。',
    '',
    '## 何时使用',
    '- ',
    '',
    '## 输入',
    '- ',
    '',
    '## 步骤',
    '1. ',
    '',
    '## 检查清单',
    '- [ ] ',
    '',
    '## 注意事项',
    '- ',
    '',
  ].join('\n');
}

export function skillPreview(body: string): string {
  return String(body ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[>*`_\-|#[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

export function toSkillSummary(skill: Skill): SkillSummary {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    tags: [...skill.tags],
    source: skill.source,
    sources: [...skill.sources],
    createdAt: skill.createdAt,
    updatedAt: skill.updatedAt,
    preview: skillPreview(skill.body),
    bodyLength: skill.body.length,
  };
}

/** Parse a SKILL.md file (YAML frontmatter + markdown body). */
export function parseSkillMarkdown(raw: string, opts: { fallbackId?: string } = {}): SkillParseResult {
  const text = String(raw ?? '').replace(/\r\n/g, '\n');
  let data: any = {};
  let body = text;
  const m = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (m) {
    try {
      data = parseYaml(m[1] ?? '') ?? {};
    } catch (e: any) {
      return { ok: false, error: `frontmatter YAML 解析失败：${e?.message ?? String(e)}` };
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, error: 'frontmatter 必须是 YAML 对象' };
    }
    body = text.slice(m[0].length);
  } else if (text.startsWith('---')) {
    return { ok: false, error: 'frontmatter 缺少结束标记 ---' };
  }
  const id = String(data.id ?? opts.fallbackId ?? '').trim();
  if (!id) return { ok: false, error: '缺少 skill id' };
  if (!SKILL_ID_RE.test(id)) return { ok: false, error: `skill id 非法：${id}（需小写字母开头，仅含小写字母、数字与 -，最长 48 字符）` };
  const name = String(data.name ?? id).trim() || id;
  const description = String(data.description ?? '').trim();
  const tags = normalizeSkillTags(data.tags);
  const rawSource = String(data.source ?? 'manual').trim();
  const source: SkillOrigin = rawSource === 'ai' || rawSource === 'distilled' ? rawSource : 'manual';
  const sources = normalizeSkillSources(data.sources);
  const createdAt = String(data.created_at ?? data.createdAt ?? '').trim();
  const updatedAt = String(data.updated_at ?? data.updatedAt ?? createdAt).trim();
  return {
    ok: true,
    skill: {
      id,
      name,
      description,
      tags,
      source,
      sources,
      createdAt,
      updatedAt,
      body: normalizeSkillBody(body),
    },
  };
}

export function serializeSkillMarkdown(skill: Skill): string {
  const fm = stringifyYaml(
    {
      id: skill.id,
      name: skill.name,
      description: skill.description,
      tags: skill.tags,
      source: skill.source,
      sources: skill.sources,
      created_at: skill.createdAt,
      updated_at: skill.updatedAt,
    },
    { lineWidth: 0 },
  );
  const body = normalizeSkillBody(skill.body);
  return `---\n${fm}---\n\n${body}`;
}

/** Validate/normalize user-provided skill fields (pure). */
export function validateSkillDraft(input: SkillDraftInput, opts: { fallbackId?: string } = {}): SkillDraftValidation {
  const issues: RuleFinding[] = [];
  const name = String(input.name ?? '').trim();
  if (!name) {
    issues.push(finding('SKILL', 'error', 'Skill 名称不能为空', { target: 'name', hint: '填写便于识别的名称，如「订单导出自测流程」' }));
  } else if (name.length > 80) {
    issues.push(finding('SKILL', 'error', `Skill 名称过长（${name.length} > 80 字符）`, { target: 'name', hint: '缩短到 80 字符以内' }));
  }
  const idRaw = String(input.id ?? '').trim() || String(opts.fallbackId ?? '').trim() || slugifySkillId(name);
  if (!SKILL_ID_RE.test(idRaw)) {
    issues.push(
      finding('SKILL', 'error', `Skill ID 非法：${idRaw || '(空)'}（需小写字母开头，仅含小写字母、数字与 -，最长 48 字符）`, {
        target: 'id',
        hint: '例如 order-export-flow',
      }),
    );
  }
  const description = String(input.description ?? '').trim();
  const tags = normalizeSkillTags(input.tags);
  const body = normalizeSkillBody(input.body);
  if (!body.trim()) {
    issues.push(finding('SKILL', 'error', 'Skill 正文不能为空', { target: 'body', hint: '填写使用步骤、检查清单等，或让 AI 补充优化' }));
  }
  return {
    ok: !issues.some((i) => i.level === 'error'),
    issues,
    normalized: { id: idRaw, name, description, tags, body },
  };
}
