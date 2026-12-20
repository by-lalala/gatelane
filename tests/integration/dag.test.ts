import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeFixtureRepo, cleanupDir, runCli, runCliJson } from '../helpers/repo';

describe('integration: dag commands', () => {
  it('dag build/show/check on the fixture: 4 waves, critical path T1→T2→T4→T6, parallelism 2', () => {
    const dir = makeFixtureRepo();
    try {
      const build = runCliJson(dir, ['dag', 'build']);
      expect(build.res.status).toBe(0);
      expect(build.json.ok).toBe(true);
      expect(build.json.data.waves).toEqual([
        { level: 1, cards: ['T1'] },
        { level: 2, cards: ['T2', 'T3'] },
        { level: 3, cards: ['T4'] },
        { level: 4, cards: ['T5', 'T6'] },
      ]);
      expect(build.json.data.criticalPath).toEqual(['T1', 'T2', 'T4', 'T6']);
      expect(build.json.data.criticalWeight).toBe(6);
      expect(build.json.data.parallelGroups[1]).toEqual(['T2', 'T3']);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'generated', 'dag.json'))).toBe(true);

      const text = runCli(dir, ['dag', 'show']);
      expect(text.status).toBe(0);
      expect(text.stdout).toContain('DAG · order-service (6 cards)');
      expect(text.stdout).toContain('Wave 1  T1');
      expect(text.stdout).toContain('Critical path: T1 → T2 → T4 → T6  (weight 6)');
      expect(text.stdout).toContain('最大并行度 2');
      expect(text.stdout).not.toMatch(/Warnings:/);

      const md = runCli(dir, ['dag', 'show', '--format', 'md']);
      expect(md.status).toBe(0);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'generated', 'dag.md'))).toBe(true);
      expect(fs.readFileSync(path.join(dir, '.gatelane', 'generated', 'dag.md'), 'utf8')).toContain('```mermaid');

      const mermaid = runCli(dir, ['dag', 'show', '--format', 'mermaid']);
      expect(mermaid.stdout).toContain('graph LR');
      const dot = runCli(dir, ['dag', 'show', '--format', 'dot']);
      expect(dot.stdout).toContain('digraph G');

      const check = runCliJson(dir, ['dag', 'check']);
      expect(check.res.status).toBe(0);
      expect(check.json.ok).toBe(true);
      expect(check.json.issues).toEqual([]);
    } finally {
      cleanupDir(dir);
    }
  });

  it('dag check reports D001 with cycle path and exits 1; D002 on same-wave conflict', () => {
    const dir = makeFixtureRepo();
    try {
      const t2 = path.join(dir, '.gatelane', 'cards', 'T2-order-export-backend.md');
      const orig = fs.readFileSync(t2, 'utf8');
      fs.writeFileSync(t2, orig.replace('depends_on: [T1]', 'depends_on: [T1, T3]'), 'utf8');
      const t3 = path.join(dir, '.gatelane', 'cards', 'T3-order-export-frontend.md');
      fs.writeFileSync(t3, fs.readFileSync(t3, 'utf8').replace('depends_on: [T1]', 'depends_on: [T1, T2]'), 'utf8');
      const check = runCliJson(dir, ['dag', 'check']);
      expect(check.res.status).toBe(1);
      expect(check.json.ok).toBe(false);
      const d001 = check.json.issues.find((i: any) => i.rule === 'D001');
      expect(d001.message).toMatch(/T2 → T3 → T2|T3 → T2 → T3/);
      fs.writeFileSync(t2, orig, 'utf8');
      fs.writeFileSync(t3, fs.readFileSync(t3, 'utf8').replace('depends_on: [T1, T2]', 'depends_on: [T1]'), 'utf8');

      // same-wave conflict: T3 touches T2's write_scope
      fs.writeFileSync(t3, fs.readFileSync(t3, 'utf8').replace('  - src/pages/order-list/exportButton.mjs', '  - src/features/order-export/exportCsv.mjs'), 'utf8');
      const conflict = runCliJson(dir, ['dag', 'check']);
      expect(conflict.res.status).toBe(1);
      expect(conflict.json.issues.some((i: any) => i.rule === 'D002' && i.message.includes('Wave 2'))).toBe(true);
    } finally {
      cleanupDir(dir);
    }
  });
});
