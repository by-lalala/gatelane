import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { updateFrontmatterFields, parseFrontmatter, splitFrontmatter } from '../../../src/adapters/fs/frontmatter';
import { normalizePosix, isGlob, staticPrefix, scopesConflict, globMatch } from '../../../src/adapters/fs/glob';
import { parseEvents, serializeEvent } from '../../../src/adapters/fs/events';
import { writeFileAtomic } from '../../../src/adapters/fs/atomic';
import { slugify } from '../../../src/shared/slug';
import { GatelaneError } from '../../../src/shared/errors';
import { exitCodeForError } from '../../../src/shared/exitCodes';
import { isValidSpecId, isValidCardId } from '../../../src/shared/ids';
import { detectColor } from '../../../src/shared/logger';

describe('foundation: frontmatter', () => {
  it('only updates target field, preserving comments and body byte-for-byte', () => {
    const raw = ['---', '# keep this comment', 'id: T1', 'title: "Hello"', 'status: backlog  # inline', 'plan:', '  required: false', '  approved_by: null', '---', '', '## 正文', '第二行（逐字节保留）', ''].join('\n');
    const sp = splitFrontmatter(raw)!;
    expect(sp.body).toBe('\n## 正文\n第二行（逐字节保留）\n');
    const updated = updateFrontmatterFields(raw, { 'plan.required': true, status: 'ready' });
    expect(updated).toContain('# keep this comment');
    // body identical
    const sp2 = splitFrontmatter(updated)!;
    expect(sp2.body).toBe(sp.body);
    const parsed = parseFrontmatter(updated).data;
    expect(parsed.status).toBe('ready');
    expect(parsed.plan.required).toBe(true);
    expect(parsed.plan.approved_by).toBeNull();
    expect(updated).toContain('# inline');
  });

  it('throws VALIDATION when frontmatter is missing', () => {
    expect(() => updateFrontmatterFields('no frontmatter', { a: 1 })).toThrow(GatelaneError);
  });
});

describe('foundation: glob & conflict', () => {
  it('normalizes posix paths and trailing slash', () => {
    expect(normalizePosix('.\\src\\a.ts')).toBe('src/a.ts');
    expect(normalizePosix('./src//dir/')).toBe('src/dir/**');
    expect(isGlob('src/**')).toBe(true);
    expect(isGlob('src/a.ts')).toBe(false);
    expect(staticPrefix('src/features/order-export/**')).toBe('src/features/order-export');
    expect(staticPrefix('**/*.ts')).toBe('');
    expect(globMatch('**/*.test.*', 'src/a.test.ts')).toBe(true);
    expect(globMatch('src/**', 'src/a/b.ts')).toBe(true);
  });

  it('literal/literal, literal/glob, glob/glob and wildcard-start rules', () => {
    expect(scopesConflict('src/a.ts', 'src/a.ts')).toBe(true);
    expect(scopesConflict('src/a.ts', 'src/b.ts')).toBe(false);
    expect(scopesConflict('src/features/order-export/**', 'src/features/order-export/exportCsv.ts')).toBe(true);
    expect(scopesConflict('src/features/order-export/**', 'src/pages/order-list/**')).toBe(false);
    expect(scopesConflict('src/features/**', 'src/features/order-export/**')).toBe(true);
    expect(scopesConflict('src/a/**', 'src/b/**')).toBe(false);
    expect(scopesConflict('**/*.ts', 'src/a.ts')).toBe(true);
    expect(scopesConflict('*.md', 'docs/**')).toBe(true);
  });
});

describe('foundation: events', () => {
  it('serializes and parses jsonl, reporting bad lines without aborting', () => {
    const line1 = serializeEvent({ ts: '2026-12-20T10:00:00+08:00', event: 'spec_approved', card: null, data: { spec: 'a' } });
    const raw = line1 + 'not-json\n' + JSON.stringify({ ts: 'x', event: 'gate_run', card: 'T1', data: {} }) + '\n';
    const res = parseEvents(raw);
    expect(res.events).toHaveLength(2);
    expect(res.events[1].card).toBe('T1');
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0].line).toBe(2);
  });
});

describe('foundation: atomic write, shared utils', () => {
  it('writes atomically and leaves no temp files', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gl-atomic-'));
    const target = path.join(dir, 'nested', 'file.txt');
    await writeFileAtomic(target, 'hello');
    expect(fs.readFileSync(target, 'utf8')).toBe('hello');
    const files = fs.readdirSync(path.dirname(target));
    expect(files).toEqual(['file.txt']);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('slug, ids, exit codes, color detection', () => {
    expect(slugify('Backend CSV export core')).toBe('backend-csv-export-core');
    expect(slugify('中文标题')).toBe('item');
    expect(slugify('A'.repeat(60), 10)).toBe('aaaaaaaaaa');
    expect(isValidSpecId('order-export')).toBe(true);
    expect(isValidSpecId('Order_Export')).toBe(false);
    expect(isValidCardId('T2')).toBe(true);
    expect(isValidCardId('AUTH-3')).toBe(true);
    expect(exitCodeForError('USAGE')).toBe(2);
    expect(exitCodeForError('CONFIG')).toBe(2);
    expect(exitCodeForError('VALIDATION')).toBe(1);
    expect(exitCodeForError('INTERNAL')).toBe(3);
    expect(detectColor({ GATELANE_NO_COLOR: '1' }, true)).toBe(false);
    expect(detectColor({ CI: 'true' }, true)).toBe(false);
    expect(detectColor({}, true)).toBe(true);
    expect(detectColor({}, false)).toBe(false);
  });
});
