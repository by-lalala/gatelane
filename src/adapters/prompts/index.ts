import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Locate the package root (folder containing templates/). Works from src/ and from dist/cli.js. */
export function findPackageRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    here,
    path.resolve(here, '..'),
    path.resolve(here, '../..'),
    path.resolve(here, '../../..'),
    path.resolve(here, '../../../..'),
  ];
  for (const c of candidates) {
    if (fsSync.existsSync(path.join(c, 'templates', 'prompts'))) return c;
  }
  return path.resolve(here, '../..');
}

export function templatesDir(): string {
  return path.join(findPackageRoot(), 'templates');
}

export function distBoardWebDir(): string {
  return path.join(findPackageRoot(), 'dist', 'board-web');
}

export async function listDirFiles(dir: string): Promise<string[]> {
  try {
    const names = await fs.readdir(dir);
    return names.filter((n) => !n.startsWith('.')).sort();
  } catch (e: any) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
}

export interface CopyResult {
  copied: string[];
  skipped: string[];
}

/** Copy *.md files from templates/prompts into dest, skipping existing unless force. */
export async function syncPromptTemplates(destDir: string, opts: { force?: boolean } = {}): Promise<CopyResult> {
  const srcDir = path.join(templatesDir(), 'prompts');
  const files = (await listDirFiles(srcDir)).filter((f) => f.endsWith('.md'));
  const copied: string[] = [];
  const skipped: string[] = [];
  await fs.mkdir(destDir, { recursive: true });
  for (const f of files) {
    const dest = path.join(destDir, f);
    const exists = fsSync.existsSync(dest);
    if (exists && !opts.force) {
      skipped.push(f);
      continue;
    }
    await fs.writeFile(dest, await fs.readFile(path.join(srcDir, f), 'utf8'), 'utf8');
    copied.push(f);
  }
  return { copied, skipped };
}

export function renderTemplateVars(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (m, key) => (vars[key] !== undefined ? String(vars[key]) : m));
}

export async function readTemplate(relPath: string): Promise<string> {
  return fs.readFile(path.join(templatesDir(), relPath), 'utf8');
}
