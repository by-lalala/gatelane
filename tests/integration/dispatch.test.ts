import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeFixtureRepo, cleanupDir, runCli, runCliJson, git } from '../helpers/repo';
import { loadProject } from '../../src/cli/helpers';
import { addWorktree, worktreePathFor } from '../../src/adapters/git/worktree';

const PLAN_T2 = ['---', 'id: T2', 'card: T2', 'status: draft', 'approved_by: null', 'approved_at: null', '---', '', '## 实施计划', '1. 修改文件：src/features/order-export/exportCsv.mjs', '2. 先写失败测试：exportCsv.test.mjs', '3. 实现步骤：最小实现', '4. 验证命令：npm test', '', '## 风险与应对', '- 风险：无', ''].join('\n');

function setStatus(dir: string, file: string, to: string): void {
  const p = path.join(dir, '.gatelane', 'cards', file);
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/^status: .*$/m, `status: ${to}`), 'utf8');
}

describe('integration: next / dispatch', () => {
  it('first-and-risk sets plan.required on first dispatched card and rejects until plan approved; then creates worktree + packet and migrates status', async () => {
    const dir = makeFixtureRepo();
    try {
      setStatus(dir, 'T1-order-export-contract.md', 'merged');
      setStatus(dir, 'T1-order-export-contract.md', 'merged');

      // First dispatched card gets plan.required=true automatically (T2 is feature/medium → was false)
      const blocked = runCliJson(dir, ['dispatch', 'T2']);
      expect(blocked.res.status).toBe(1);
      expect(blocked.json.data.blockers.some((b: any) => b.message.includes('plan approve'))).toBe(true);
      const t2Path = path.join(dir, '.gatelane', 'cards', 'T2-order-export-backend.md');
      expect(fs.readFileSync(t2Path, 'utf8')).toMatch(/required: true/);

      fs.mkdirSync(path.join(dir, '.gatelane', 'plans'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.gatelane', 'plans', 'T2.md'), PLAN_T2, 'utf8');
      expect(runCli(dir, ['plan', 'approve', 'T2', '--by', 'stuart']).status).toBe(0);

      const d2 = runCliJson(dir, ['dispatch', 'T2']);
      expect(d2.res.status).toBe(0);
      expect(d2.json.data).toMatchObject({ card: 'T2', wave: 2, branch: 'feat/t2-backend-csv-export-core' });
      const wt2 = d2.json.data.worktree as string;
      expect(fs.existsSync(wt2)).toBe(true);
      expect(fs.existsSync(path.join(wt2, 'src', 'features', 'order-export', 'exportCsv.mjs'))).toBe(true);

      const packet = fs.readFileSync(path.join(dir, '.gatelane', 'generated', 'dispatch', 'T2.md'), 'utf8');
      for (const h of ['## 1. 任务卡', '## 2. 冻结契约（禁止修改）', '## 3. 文件所有权', '## 4. 验证与验收', '## 5. 工作流程（必须按顺序）', '## 6. 熔断（触发任一立即停止并汇报）', '## 7. 交付物', '## 8. 上下文索引']) {
        expect(packet).toContain(h);
      }
      expect(packet).toContain('order-export @ v1');
      expect(packet).toContain('src/features/order-export/exportCsv.mjs');
      expect(packet).toContain('feat/t2-backend-csv-export-core');
      expect(fs.readFileSync(t2Path, 'utf8')).toContain('status: in_progress');

      const events = fs
        .readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l));
      expect(events.some((e) => e.event === 'dispatched' && e.card === 'T2' && e.data.wave === 2 && e.data.branch === 'feat/t2-backend-csv-export-core')).toBe(true);
      expect(events.some((e) => e.event === 'card_status' && e.card === 'T2' && e.data.to === 'in_progress')).toBe(true);

      // second dispatch of the same card is rejected
      const again = runCliJson(dir, ['dispatch', 'T2']);
      expect(again.res.status).toBe(1);

      // T3 dispatch in parallel (same wave, different scope)
      const d3 = runCliJson(dir, ['dispatch', 'T3']);
      expect(d3.res.status).toBe(0);
      expect(d3.json.data.branch).toBe('feat/t3-frontend-export-button-and-state');
      expect(fs.existsSync(d3.json.data.worktree)).toBe(true);

      // next: no more ready cards
      const next = runCliJson(dir, ['next']);
      expect(next.res.status).toBe(0);
      expect(next.json.data.candidates).toEqual([]);

      // worktree reuse when clean; dirty directory errors
      const { root, config } = await loadProject(dir);
      const reused = await addWorktree(root, config, 'T2', 'feat/t2-backend-csv-export-core');
      expect(reused.reused).toBe(true);
      expect(reused.path).toBe(worktreePathFor(root, config, 'T2'));
      fs.writeFileSync(path.join(wt2, 'dirty.txt'), 'dirty', 'utf8');
      await expect(addWorktree(root, config, 'T2', 'feat/t2-backend-csv-export-core')).rejects.toThrow(/未提交改动/);
      fs.rmSync(path.join(wt2, 'dirty.txt'));
    } finally {
      cleanupDir(dir);
    }
  });

  it('next recommends ready cards sorted by wave → critical → id and filters conflicts', () => {
    const dir = makeFixtureRepo();
    try {
      setStatus(dir, 'T1-order-export-contract.md', 'merged');
      const next = runCliJson(dir, ['next', '--n', '3']);
      expect(next.res.status).toBe(0);
      expect(next.json.data.wipFull).toBe(false);
      expect(next.json.data.candidates.map((c: any) => c.id)).toEqual(['T2', 'T3']);
      expect(next.json.data.candidates[0]).toMatchObject({ wave: 2, critical: true });
    } finally {
      cleanupDir(dir);
    }
  });

  it('WIP limit blocks dispatch unless --force (event records force:true)', () => {
    const dir = makeFixtureRepo();
    try {
      const cfgPath = path.join(dir, '.gatelane', 'config.yaml');
      fs.writeFileSync(cfgPath, fs.readFileSync(cfgPath, 'utf8').replace('  in_progress: 3', '  in_progress: 1'), 'utf8');
      setStatus(dir, 'T1-order-export-contract.md', 'merged');
      fs.mkdirSync(path.join(dir, '.gatelane', 'plans'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.gatelane', 'plans', 'T2.md'), PLAN_T2, 'utf8');
      runCli(dir, ['plan', 'approve', 'T2', '--by', 'stuart']);
      expect(runCliJson(dir, ['dispatch', 'T2']).res.status).toBe(0);

      const blocked = runCliJson(dir, ['dispatch', 'T3']);
      expect(blocked.res.status).toBe(1);
      expect(blocked.json.data.blockers.some((b: any) => b.message.includes('WIP 已满'))).toBe(true);

      const next = runCliJson(dir, ['next']);
      expect(next.json.data.wipFull).toBe(true);
      expect(next.json.data.candidates).toEqual([]);

      const forced = runCliJson(dir, ['dispatch', 'T3', '--force']);
      expect(forced.res.status).toBe(0);
      expect(forced.json.data.forced).toBe(true);
      const events = fs
        .readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l));
      const ev = events.find((e) => e.event === 'dispatched' && e.card === 'T3');
      expect(ev.data.force).toBe(true);
    } finally {
      cleanupDir(dir);
    }
  });

  it('agent slots block dispatch when occupied; exiting releases the slot', () => {
    const dir = makeFixtureRepo();
    try {
      const cfgPath = path.join(dir, '.gatelane', 'config.yaml');
      fs.writeFileSync(cfgPath, fs.readFileSync(cfgPath, 'utf8').replace('  max_total: 3', '  max_total: 1'), 'utf8');
      setStatus(dir, 'T1-order-export-contract.md', 'merged');
      fs.mkdirSync(path.join(dir, '.gatelane', 'plans'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.gatelane', 'plans', 'T2.md'), PLAN_T2, 'utf8');
      runCli(dir, ['plan', 'approve', 'T2', '--by', 'stuart']);
      expect(runCliJson(dir, ['dispatch', 'T2']).res.status).toBe(0);
      expect(runCli(dir, ['agent', 'report', '--card', 'T2', '--state', 'working', '--step', '实现', '--agent', 'claude']).status).toBe(0);

      const blocked = runCliJson(dir, ['dispatch', 'T3']);
      expect(blocked.res.status).toBe(1);
      expect(blocked.json.data.blockers.some((b: any) => b.message.includes('槽位已满'))).toBe(true);

      // exit releases the slot
      expect(runCli(dir, ['agent', 'report', '--card', 'T2', '--state', 'exited']).status).toBe(0);
      const ok = runCliJson(dir, ['dispatch', 'T3']);
      expect(ok.res.status).toBe(0);

      // stale heartbeat also frees the slot
      const rtPath = path.join(dir, '.gatelane', 'runtime', 'agents', 'T3.json');
      fs.writeFileSync(rtPath, JSON.stringify({ card: 'T3', agent: 'codex', state: 'working', started_at: '2020-01-01T00:00:00+08:00', heartbeat_at: '2020-01-01T00:00:00+08:00' }), 'utf8');
      expect(runCliJson(dir, ['agent', 'list']).json.data.slots.used).toBe(0);
    } finally {
      cleanupDir(dir);
    }
  });

  it('dispatch --no-worktree skips worktree creation', () => {
    const dir = makeFixtureRepo();
    try {
      setStatus(dir, 'T1-order-export-contract.md', 'merged');
      fs.mkdirSync(path.join(dir, '.gatelane', 'plans'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.gatelane', 'plans', 'T2.md'), PLAN_T2, 'utf8');
      runCli(dir, ['plan', 'approve', 'T2', '--by', 'stuart']);
      const r = runCliJson(dir, ['dispatch', 'T2', '--no-worktree']);
      expect(r.res.status).toBe(0);
      expect(r.json.data.worktree).toBeNull();
      expect(fs.existsSync(path.join(dir, '.gatelane', 'generated', 'dispatch', 'T2.md'))).toBe(true);
    } finally {
      cleanupDir(dir);
    }
  });
});
