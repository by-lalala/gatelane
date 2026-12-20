import matter from 'gray-matter';
import { parseDocument } from 'yaml';
import { GatelaneError } from '../../shared/errors';

export interface SplitFrontmatter {
  fm: string;
  body: string;
  /** Everything from the opening --- up to and including the closing --- line. */
  headRaw: string;
}

export function splitFrontmatter(raw: string): SplitFrontmatter | null {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n?---[ \t]*\r?\n?/);
  if (!m) return null;
  return { fm: m[1], body: raw.slice(m[0].length), headRaw: m[0] };
}

export interface ParsedFrontmatter {
  data: Record<string, any>;
  body: string;
  hasFrontmatter: boolean;
}

export function parseFrontmatter(raw: string): ParsedFrontmatter {
  const sp = splitFrontmatter(raw);
  if (!sp) return { data: {}, body: raw, hasFrontmatter: false };
  try {
    const parsed = matter(`---\n${sp.fm}\n---\n`);
    return { data: (parsed.data ?? {}) as Record<string, any>, body: sp.body, hasFrontmatter: true };
  } catch (e: any) {
    throw new GatelaneError('VALIDATION', `frontmatter YAML 解析失败: ${e?.message ?? String(e)}`, '检查 frontmatter 缩进与冒号后的空格');
  }
}

/**
 * Update frontmatter fields using the yaml Document API, keeping comments, key order
 * and the body byte-for-byte identical. Supports dotted paths like "plan.required".
 */
export function updateFrontmatterFields(raw: string, updates: Record<string, unknown>): string {
  const sp = splitFrontmatter(raw);
  if (!sp) throw new GatelaneError('VALIDATION', '缺少 frontmatter，无法写入字段');
  const doc = parseDocument(sp.fm);
  for (const [key, value] of Object.entries(updates)) {
    const parts = key.split('.');
    if (parts.length === 1) {
      if (value === undefined) doc.delete(key);
      else doc.set(key, value);
    } else if (value === undefined) {
      doc.deleteIn(parts);
    } else {
      doc.setIn(parts, value);
    }
  }
  let fmOut = doc.toString({ lineWidth: 0 });
  if (!fmOut.endsWith('\n')) fmOut += '\n';
  return `---\n${fmOut}---\n${sp.body}`;
}
