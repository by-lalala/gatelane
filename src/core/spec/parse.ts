import { parseFrontmatter } from '../../adapters/fs/frontmatter';
import type { Spec, SpecSection, SpecStatus } from '../model/spec';

export function parseSections(body: string): SpecSection[] {
  const lines = body.split(/\r?\n/);
  const sections: SpecSection[] = [];
  let cur: SpecSection | null = null;
  for (const line of lines) {
    const m = line.match(/^##\s+(?:(\d+)[.、]\s*)?(.+?)\s*$/);
    if (m) {
      if (cur) sections.push(cur);
      cur = { number: m[1] ? Number(m[1]) : null, title: m[2].trim(), content: '' };
    } else if (cur) {
      cur.content += line + '\n';
    }
  }
  if (cur) sections.push(cur);
  return sections;
}

export function parseSpec(raw: string, filePath: string): Spec {
  const { data, body } = parseFrontmatter(raw);
  const sections = parseSections(body);
  return {
    id: String(data.id ?? ''),
    title: String(data.title ?? ''),
    version: Number(data.version ?? 0),
    status: (data.status ?? 'draft') as SpecStatus,
    owner: data.owner ?? null,
    approvedBy: data.approved_by ?? null,
    approvedAt: data.approved_at ?? null,
    body,
    filePath,
    raw,
    data,
    sections,
  };
}

export function findSection(sections: SpecSection[], keyword: string): SpecSection | null {
  return sections.find((s) => s.title.includes(keyword)) ?? null;
}
