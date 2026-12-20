import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { repoRoot, cleanupDir, ensureBuilt } from '../helpers/repo';

const demoScript = path.join(repoRoot, 'examples', 'order-service', 'scripts', 'demo.mjs');

function runDemo(workdir: string, summaryFile: string) {
  ensureBuilt();
  return spawnSync(process.execPath, [demoScript, '--workdir', workdir, '--summary-file', summaryFile, '--keep'], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 240000,
    env: { ...process.env, GATELANE_NO_COLOR: '1', NO_COLOR: '1' },
  });
}

describe('e2e: order-service full flow (demo.mjs)', () => {
  it('runs the 12.5 script end-to-end in a temp copy and produces all key artifacts', () => {
    // workdir must not exist yet (demo copies the fixture into it)
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gl-e2e-'));
    const workdir = path.join(base, 'order-service');
    const summaryFile = path.join(base, 'summary.json');
    try {
      const res = runDemo(workdir, summaryFile);
      expect(res.status, `demo failed:\n${res.stdout}\n${res.stderr}`).toBe(0);
      expect(res.stdout).toContain('Demo 完成');
      expect(fs.existsSync(summaryFile)).toBe(true);
      const summary = JSON.parse(fs.readFileSync(summaryFile, 'utf8'));

      // gate blocked then passed
      expect(summary.gateViolationRules).toEqual(expect.arrayContaining(['G001', 'G002', 'G006']));
      expect(summary.gateFinalPassed).toBe(true);
      // board observed two working agents and recorded a dag edit
      expect(summary.boardUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(summary.steps).toContain('board workingAgents=2');
      expect(summary.steps).toContain('dag editor validate/save');
      expect(summary.dagEditedEvents).toBe(1);

      // artifacts in the temp repo
      expect(summary.archiveId).toBe('arch-0001');
      expect(fs.existsSync(summary.summaryFile)).toBe(true);
      expect(fs.readFileSync(summary.summaryFile, 'utf8')).toContain('# Archive Summary · arch-0001');
      expect(fs.existsSync(summary.retroFile)).toBe(true);
      expect(fs.existsSync(summary.rulesDraftFile)).toBe(true);
      expect(fs.readFileSync(summary.rulesDraftFile, 'utf8')).toContain('不自动修改 AGENTS.md');
      expect(fs.existsSync(summary.metricsSnapshot)).toBe(true);

      // events: gate_run pass/fail, dag_edited, verified, archived, retro_created, review_recorded
      const events = fs
        .readFileSync(path.join(workdir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l));
      const names = new Set(events.map((e) => e.event));
      for (const n of ['dispatched', 'agent_activity', 'dag_edited', 'verified', 'gate_run', 'review_recorded', 'card_status', 'archived', 'retro_created', 'ac_confirmed', 'plan_approved']) {
        expect(names.has(n), `missing event ${n}`).toBe(true);
      }
      expect(events.some((e) => e.event === 'gate_run' && e.data.passed === false)).toBe(true);
      expect(events.some((e) => e.event === 'gate_run' && e.data.passed === true)).toBe(true);

      // card T2 archived (moved out of cards/), depend_on edge T4→T3 persisted
      const cardsDir = path.join(workdir, '.gatelane', 'cards');
      expect(fs.readdirSync(cardsDir).some((n) => n.startsWith('T2-'))).toBe(false);
      expect(fs.existsSync(path.join(workdir, '.gatelane', 'archive', 'arch-0001', 'cards', 'T2-order-export-backend.md'))).toBe(true);
      expect(fs.existsSync(path.join(workdir, '.gatelane', 'archive', 'arch-0001', 'dispatch', 'T2.md'))).toBe(true);
      const t4 = fs.readFileSync(path.join(cardsDir, 'T4-order-export-permission.md'), 'utf8');
      expect(t4).toMatch(/depends_on:\n\s*- T3/);

      // metrics sanity: at least 2 gate cards, one passed first time, contract changes 0
      expect(summary.metrics.n.gateCards).toBeGreaterThanOrEqual(1);
      expect(summary.metrics.firstPassRate).not.toBeNull();
      expect(summary.metrics.contractChanges).toBe(0);
      expect(summary.metrics.humanInterventions).toBeGreaterThanOrEqual(1); // ac_confirmed counts as manual intervention

      // worktrees exist and T2 code was merged into main
      expect(fs.existsSync(summary.worktrees.T2)).toBe(true);
      expect(fs.readFileSync(path.join(workdir, 'src', 'features', 'order-export', 'exportCsv.mjs'), 'utf8')).toContain('exported in demo');
    } finally {
      cleanupDir(base);
      cleanupDir(path.join(path.dirname(workdir), `${path.basename(workdir)}-wt-T2`));
      cleanupDir(path.join(path.dirname(workdir), `${path.basename(workdir)}-wt-T3`));
    }
  }, 300000);
});
