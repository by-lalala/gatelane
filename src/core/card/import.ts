import { parse as parseYaml } from 'yaml';
import type { RuleFinding } from '../rules/registry';
import { finding } from '../rules/registry';

export interface RawCardBlock {
  index: number;
  block: string;
  data: Record<string, any>;
  issues: RuleFinding[];
}

/**
 * Split a multi-card markdown document (as produced by split-cards.md) into card blocks.
 * A block starts at a line "---" whose YAML frontmatter contains an `id:` key.
 */
export function splitCardBlocks(raw: string): RawCardBlock[] {
  const re = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/gm;
  const matches: { start: number; end: number; fm: string }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    if (!/^\s*id\s*:/m.test(m[1])) continue;
    matches.push({ start: m.index, end: m.index + m[0].length, fm: m[1] });
  }
  const out: RawCardBlock[] = [];
  matches.forEach((match, i) => {
    const bodyEnd = i + 1 < matches.length ? matches[i + 1].start : raw.length;
    let body = raw.slice(match.end, bodyEnd);
    body = body.replace(/\r\n/g, '\n');
    // Strip trailing summary sections that belong to the split-cards document, not to the card.
    const cut = body.search(/\n##\s+(?:依赖分层|并行分组建议|需求覆盖矩阵)/);
    if (cut >= 0) body = body.slice(0, cut);
    body = body.replace(/\s+$/, '') + '\n';
    const block = `---\n${match.fm.replace(/\r\n/g, '\n')}\n---\n${body}`;
    const issues: RuleFinding[] = [];
    let data: Record<string, any> = {};
    try {
      data = (parseYaml(match.fm) ?? {}) as Record<string, any>;
    } catch (e: any) {
      issues.push(finding('C001', 'error', `第 ${i + 1} 个卡片块 frontmatter 解析失败：${e?.message ?? String(e)}`, { hint: '检查 YAML 语法' }));
    }
    out.push({ index: i, block, data, issues });
  });
  return out;
}
