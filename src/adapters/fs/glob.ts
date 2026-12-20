import picomatch from 'picomatch';

const GLOB_CHARS = /[*?[\]{}()!]/;

/** Normalize a repo-relative path/pattern to POSIX semantics per baseline 6.1. */
export function normalizePosix(p: string): string {
  let s = (p ?? '').trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  while (s.startsWith('./')) s = s.slice(2);
  if (s.length > 1 && s.endsWith('/')) s = s.replace(/\/+$/, '') + '/**';
  return s;
}

export function isGlob(p: string): boolean {
  return GLOB_CHARS.test(p);
}

/** Static prefix directory of a glob: everything before the first wildcard, minus the partial segment. */
export function staticPrefix(pattern: string): string {
  const p = normalizePosix(pattern);
  const idx = p.search(GLOB_CHARS);
  if (idx === -1) {
    const parts = p.split('/');
    parts.pop();
    return parts.filter(Boolean).join('/');
  }
  const pre = p.slice(0, idx);
  const parts = pre.split('/');
  parts.pop();
  return parts.filter(Boolean).join('/');
}

export function globMatch(pattern: string, filePath: string): boolean {
  const pat = normalizePosix(pattern);
  const fp = normalizePosix(filePath);
  if (!isGlob(pat)) return pat === fp;
  try {
    return picomatch(pat, { dot: true })(fp);
  } catch {
    return false;
  }
}

/** Does a file path match any write_scope entry? Returns the matching entry or null. */
export function matchAnyScope(entries: string[], filePath: string): string | null {
  for (const e of entries) {
    if (globMatch(e, filePath)) return e;
  }
  return null;
}

/** Does a write_scope entry touch a shared-file pattern? */
export function entryTouchesPattern(entry: string, sharedPattern: string): boolean {
  const e = normalizePosix(entry);
  const s = normalizePosix(sharedPattern);
  if (!isGlob(e)) {
    if (!isGlob(s)) return e === s;
    return picomatch(s, { dot: true })(e);
  }
  if (!isGlob(s)) {
    return picomatch(e, { dot: true })(s);
  }
  return scopesConflict(e, s);
}

/**
 * Conservative write_scope conflict detection per baseline 6.1 step 4.
 */
export function scopesConflict(a: string, b: string): boolean {
  const A = normalizePosix(a);
  const B = normalizePosix(b);
  const ag = isGlob(A);
  const bg = isGlob(B);
  if (!ag && !bg) return A === B;
  if (!ag && bg) return globMatch(B, A);
  if (!bg) return globMatch(A, B);
  const pa = staticPrefix(A);
  const pb = staticPrefix(B);
  if (!pa || !pb) return true;
  return pa === pb || pa.startsWith(pb + '/') || pb.startsWith(pa + '/');
}
