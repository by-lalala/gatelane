import type { NameStatusEntry } from '../../adapters/git/git';

export interface DiffLine {
  content: string;
  line: number;
}

export interface DiffFile {
  path: string;
  oldPath?: string;
  status: 'A' | 'M' | 'D' | 'R' | 'C';
  added: DiffLine[];
  removed: DiffLine[];
  addedCount: number;
  removedCount: number;
}

export interface ParsedFileDiff {
  path: string;
  oldPath?: string;
  added: DiffLine[];
  removed: DiffLine[];
}

function cleanPath(raw: string): string {
  let s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1);
  if (s.startsWith('a/') || s.startsWith('b/')) s = s.slice(2);
  return s;
}

export function parseUnifiedDiff(text: string): ParsedFileDiff[] {
  const out: ParsedFileDiff[] = [];
  let cur: ParsedFileDiff | null = null;
  let newLine = 0;
  let oldLine = 0;
  let inHunk = false;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.startsWith('diff --git ')) {
      const m = raw.match(/^diff --git a\/(.+?) b\/(.+)$/);
      cur = { path: m ? cleanPath(m[2]) : '', oldPath: m ? cleanPath(m[1]) : undefined, added: [], removed: [] };
      out.push(cur);
      inHunk = false;
      continue;
    }
    if (!cur) continue;
    if (!inHunk && raw.startsWith('--- ')) {
      const p = raw.slice(4).trim();
      if (p !== '/dev/null') cur.oldPath = cleanPath(p);
      continue;
    }
    if (!inHunk && raw.startsWith('+++ ')) {
      const p = raw.slice(4).trim();
      if (p !== '/dev/null') cur.path = cleanPath(p);
      continue;
    }
    if (!inHunk && raw.startsWith('rename to ')) {
      cur.path = cleanPath(raw.slice('rename to '.length));
      continue;
    }
    const hunk = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    if (raw.startsWith('+')) {
      cur.added.push({ content: raw.slice(1), line: newLine });
      newLine++;
    } else if (raw.startsWith('-')) {
      cur.removed.push({ content: raw.slice(1), line: oldLine });
      oldLine++;
    } else if (raw.startsWith(' ')) {
      oldLine++;
      newLine++;
    } else if (raw.startsWith('\\')) {
      // "\ No newline at end of file"
    } else if (raw.startsWith('diff ')) {
      inHunk = false;
    }
  }
  return out;
}

export function buildDiffFiles(nameStatus: NameStatusEntry[], unified: string): DiffFile[] {
  const parsed = parseUnifiedDiff(unified);
  const byPath = new Map<string, ParsedFileDiff>();
  for (const p of parsed) {
    byPath.set(p.path, p);
    if (p.oldPath) byPath.set(p.oldPath, p);
  }
  return nameStatus.map((e) => {
    const p = byPath.get(e.path) ?? (e.oldPath ? byPath.get(e.oldPath) : undefined);
    const added = p?.added ?? [];
    const removed = p?.removed ?? [];
    return {
      path: e.path,
      oldPath: e.oldPath,
      status: e.status as DiffFile['status'],
      added,
      removed,
      addedCount: added.length,
      removedCount: removed.length,
    };
  });
}

const TEST_CASE_RE = /\b(?:it|test)\s*\(|\bdef\s+test_\w+\s*\(/g;

export function countTestCases(lines: DiffLine[]): number {
  let n = 0;
  for (const l of lines) {
    const m = l.content.match(TEST_CASE_RE);
    if (m) n += m.length;
  }
  return n;
}
