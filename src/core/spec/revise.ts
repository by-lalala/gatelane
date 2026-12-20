import { parseFrontmatter, updateFrontmatterFields } from '../../adapters/fs/frontmatter';
import { dateOnly } from '../../shared/time';

export interface RevisedSpecResult {
  raw: string;
  fromVersion: number;
  toVersion: number;
}

function appendChangeLog(raw: string, line: string): string {
  const lines = raw.split(/\r?\n/);
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s+.*变更记录/.test(lines[i])) {
      start = i;
      break;
    }
  }
  if (start === -1) {
    return raw.replace(/\s*$/, '\n') + `\n## 变更记录\n${line}\n`;
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  // insert before trailing blank lines of the section
  let insertAt = end;
  while (insertAt > start + 1 && lines[insertAt - 1].trim() === '') insertAt--;
  lines.splice(insertAt, 0, line);
  return lines.join('\n');
}

export function buildRevisedSpec(raw: string, note: string, now: Date = new Date()): RevisedSpecResult {
  const { data } = parseFrontmatter(raw);
  const fromVersion = Number(data.version ?? 0);
  const toVersion = fromVersion + 1;
  let updated = updateFrontmatterFields(raw, { version: toVersion, status: 'changed' });
  updated = appendChangeLog(updated, `- v${toVersion} (${dateOnly(now)}): ${note}`);
  return { raw: updated, fromVersion, toVersion };
}
