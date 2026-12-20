import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeFixtureRepo, cleanupDir, runCli, runCliJson, git } from '../helpers/repo';

const PLAN_OK = ['---', 'id: T2', 'card: T2', 'status: draft', 'approved_by: null', 'approved_at: null', '---', '', '## 实施计划', '1. 修改文件：src/features/order-export/exportCsv.mjs', '2. 先写失败测试：exportCsv.test.mjs', '3. 实现步骤：最小实现', '4. 验证命令：npm test', '', '## 风险与应对', '- 风险：无', ''].join('\n');

describe('integration: plan / review / card move / archive', () => {
  it('plan approve requires the plan file and sections, then records event', () => {
    const dir = makeFixtureRepo();
    try {
      const missing = runCliJson(dir, ['plan', 'approve', 'T2', '--by', 'stuart']);
      expect(missing.res.status).toBe(1);
      expect(runCli(dir, ['plan', 'show', 'T2']).status).toBe(1);

      fs.mkdirSync(path.join(dir, '.gatelane', 'plans'), { recursive: true });
      const planPath = path.join(dir, '.gatelane', 'plans', 'T2.md');
      fs.writeFileSync(planPath, '---\nid: T2\ncard: T2\nstatus: draft\n---\n## 实施计划\n1. 改 exportCsv.mjs\n', 'utf8');
      const incomplete = runCliJson(dir, ['plan', 'approve', 'T2', '--by', 'stuart']);
      expect(incomplete.res.status).toBe(1);
      expect(incomplete.json.issues.some((i: any) => i.message.includes('风险与应对'))).toBe(true);

      fs.writeFileSync(planPath, PLAN_OK, 'utf8');
      const ok = runCliJson(dir, ['plan', 'approve', 'T2', '--by', 'stuart']);
      expect(ok.res.status).toBe(0);
      const raw = fs.readFileSync(planPath, 'utf8');
      expect(raw).toContain('status: approved');
      expect(raw).toContain('approved_by: stuart');
      const events = fs.readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8');
      expect(events).toContain('plan_approved');
      const show = runCliJson(dir, ['plan', 'show', 'T2']);
      expect(show.json.data.approved).toBe(true);
    } finally {
      cleanupDir(dir);
    }
  });

  it('review record validates flags and records decisions for later move', () => {
    const dir = makeFixtureRepo();
    try {
      expect(runCli(dir, ['review', 'record', 'T2', '--by', 'stuart']).status).toBe(2);
      expect(runCli(dir, ['review', 'record', 'T2', '--by', 'stuart', '--approve', '--reject']).status).toBe(2);
      expect(runCli(dir, ['review', 'record', 'T2', '--by', 'stuart', '--reject']).status).toBe(2);
      const reject = runCliJson(dir, ['review', 'record', 'T2', '--by', 'stuart', '--reject', '--reason', '缺测试']);
      expect(reject.res.status).toBe(0);
      expect(reject.json.data).toMatchObject({ by: 'stuart', decision: 'changes_requested', note: '缺测试' });
      const approve = runCliJson(dir, ['review', 'record', 'T2', '--by', 'stuart', '--approve', '--note', 'LGTM']);
      expect(approve.res.status).toBe(0);
      expect(approve.json.data.decision).toBe('approve');
      const events = fs
        .readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l))
        .filter((e) => e.event === 'review_recorded' && e.card === 'T2');
      expect(events).toHaveLength(2);
    } finally {
      cleanupDir(dir);
    }
  });

  it('card move enforces the state machine: rejections, blocked/rejected reasons, real verified → reviewed path', () => {
    const dir = makeFixtureRepo();
    try {
      // illegal jumps list missing items and exit 1
      const jump = runCliJson(dir, ['card', 'move', 'T2', 'reviewed']);
      expect(jump.res.status).toBe(1);
      expect(jump.json.data.missing.join(' ')).toContain('verified');

      const merged = runCliJson(dir, ['card', 'move', 'T2', 'merged', '--by', 'stuart']);
      expect(merged.res.status).toBe(1);
      expect(merged.json.data.missing.join(' ')).toContain('reviewed');

      const blockedNoReason = runCli(dir, ['card', 'move', 'T2', 'blocked']);
      expect(blockedNoReason.status).toBe(1);
      const blocked = runCliJson(dir, ['card', 'move', 'T3', 'blocked', '--reason', '等接口定义']);
      expect(blocked.res.status).toBe(0);
      const t3Path = path.join(dir, '.gatelane', 'cards', 'T3-order-export-frontend.md');
      expect(fs.readFileSync(t3Path, 'utf8')).toContain('status: blocked');
      const eventsAfterBlock = fs.readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8');
      expect(eventsAfterBlock).toContain('等接口定义');

      // approved plan then move T2 to planned
      fs.mkdirSync(path.join(dir, '.gatelane', 'plans'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.gatelane', 'plans', 'T2.md'), PLAN_OK, 'utf8');
      runCli(dir, ['plan', 'approve', 'T2', '--by', 'stuart']);
      expect(runCli(dir, ['card', 'move', 'T2', 'planned']).status).toBe(0);

      // simulate dispatch: T1 merged + T2 in_progress (scaffolding)
      const t1Path = path.join(dir, '.gatelane', 'cards', 'T1-order-export-contract.md');
      fs.writeFileSync(t1Path, fs.readFileSync(t1Path, 'utf8').replace('status: ready', 'status: merged'), 'utf8');
      const t2Path = path.join(dir, '.gatelane', 'cards', 'T2-order-export-backend.md');
      fs.writeFileSync(t2Path, fs.readFileSync(t2Path, 'utf8').replace('status: planned', 'status: in_progress'), 'utf8');

      // verified requires verify.json at HEAD + AC coverage
      const noEvidence = runCliJson(dir, ['card', 'move', 'T2', 'verified']);
      expect(noEvidence.res.status).toBe(1);
      expect(noEvidence.json.data.missing.join(' ')).toContain('verify');

      expect(runCli(dir, ['verify', 'T2']).status).toBe(0);
      const pendingManual = runCliJson(dir, ['card', 'move', 'T2', 'verified']);
      expect(pendingManual.res.status).toBe(1);
      expect(pendingManual.json.data.missing.join(' ')).toContain('AC AC5 未覆盖');
      expect(runCli(dir, ['ac', 'confirm', 'T2', 'AC5', '--by', 'stuart']).status).toBe(0);

      // commit + amend makes evidence stale
      git(dir, 'add', '-A');
      git(dir, 'commit', '--allow-empty', '-m', 'chore: checkpoint');
      const stale = runCliJson(dir, ['card', 'move', 'T2', 'verified']);
      expect(stale.res.status).toBe(1);
      expect(stale.json.data.missing.join(' ')).toContain('head 与当前 HEAD 不一致');

      expect(runCli(dir, ['verify', 'T2']).status).toBe(0);
      const verified = runCliJson(dir, ['card', 'move', 'T2', 'verified']);
      expect(verified.res.status).toBe(0);
      expect(fs.readFileSync(t2Path, 'utf8')).toContain('status: verified');

      // reviewed needs review record
      const noReview = runCliJson(dir, ['card', 'move', 'T2', 'reviewed']);
      expect(noReview.res.status).toBe(1);
      expect(noReview.json.data.missing.join(' ')).toContain('review record');
      runCli(dir, ['review', 'record', 'T2', '--by', 'stuart', '--approve']);
      expect(runCli(dir, ['card', 'move', 'T2', 'reviewed']).status).toBe(0);

      // merged needs a passing gate at HEAD
      const head = git(dir, 'rev-parse', 'HEAD').stdout.trim();
      const noGate = runCliJson(dir, ['card', 'move', 'T2', 'merged', '--by', 'stuart']);
      expect(noGate.res.status).toBe(1);
      expect(noGate.json.data.missing.join(' ')).toContain('gate pr');

      // record a passing gate at HEAD (diff empty against main → only G008 warn) then merged succeeds
      const gate = runCliJson(dir, ['gate', 'pr', '--card', 'T2', '--base', 'main']);
      expect(gate.json.data.report.head).toBe(head);
      expect(gate.res.status).toBe(0);
      const mergedOk = runCliJson(dir, ['card', 'move', 'T2', 'merged', '--by', 'stuart']);
      expect(mergedOk.res.status).toBe(0);
      expect(mergedOk.json.data).toMatchObject({ from: 'reviewed', to: 'merged', by: 'stuart' });
      // done requires merged + a human verification record
      const doneNoHuman = runCliJson(dir, ['card', 'move', 'T2', 'done']);
      expect(doneNoHuman.res.status).toBe(1);
      expect(doneNoHuman.json.data.missing.join(' ')).toContain('人工验证');
      const hv = runCliJson(dir, ['card', 'human-verify', 'T2', '--by', 'stuart', '--note', '验收通过']);
      expect(hv.res.status).toBe(0);
      expect(hv.json.data.verification).toMatchObject({ verified_by: 'stuart', note: '验收通过' });
      expect(fs.readFileSync(path.join(dir, '.gatelane', 'evidence', 'T2', 'manual.yaml'), 'utf8')).toContain('verified_by: stuart');
      expect(runCli(dir, ['card', 'move', 'T2', 'done']).status).toBe(0);
      expect(runCli(dir, ['card', 'move', 'T2', 'done']).status).toBe(1);
    } finally {
      cleanupDir(dir);
    }
  });

  it('archive --done moves cards, copies dispatch/plan artifacts, renders SUMMARY, increments arch ids and is idempotent', () => {
    const dir = makeFixtureRepo();
    try {
      const t1Path = path.join(dir, '.gatelane', 'cards', 'T1-order-export-contract.md');
      fs.writeFileSync(t1Path, fs.readFileSync(t1Path, 'utf8').replace('status: ready', 'status: done'), 'utf8');
      fs.mkdirSync(path.join(dir, '.gatelane', 'generated', 'dispatch'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.gatelane', 'generated', 'dispatch', 'T1.md'), '# packet T1\n', 'utf8');
      fs.mkdirSync(path.join(dir, '.gatelane', 'plans'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.gatelane', 'plans', 'T1.md'), PLAN_OK.replace(/T2/g, 'T1'), 'utf8');

      const first = runCliJson(dir, ['archive', '--done']);
      expect(first.res.status).toBe(0);
      expect(first.json.data.archiveId).toBe('arch-0001');
      expect(first.json.data.cards).toEqual(['T1']);
      const arch = path.join(dir, '.gatelane', 'archive', 'arch-0001');
      expect(fs.existsSync(path.join(arch, 'cards', 'T1-order-export-contract.md'))).toBe(true);
      expect(fs.existsSync(path.join(arch, 'dispatch', 'T1.md'))).toBe(true);
      expect(fs.existsSync(path.join(arch, 'plans', 'T1.md'))).toBe(true);
      expect(fs.existsSync(t1Path)).toBe(false);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'generated', 'dispatch', 'T1.md'))).toBe(false);
      expect(fs.existsSync(path.join(dir, '.gatelane', 'plans', 'T1.md'))).toBe(false);
      const summary = fs.readFileSync(path.join(arch, 'SUMMARY.md'), 'utf8');
      expect(summary).toContain('# Archive Summary · arch-0001');
      expect(summary).toContain('T1');
      expect(summary).toContain('## 事件时间线');
      const ev = fs.readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8');
      expect(ev).toContain('"archived"');
      expect(ev).toContain('arch-0001');

      const again = runCliJson(dir, ['archive', '--done']);
      expect(again.res.status).toBe(0);
      expect(again.json.data.archiveId).toBeNull();

      const t3Path = path.join(dir, '.gatelane', 'cards', 'T3-order-export-frontend.md');
      fs.writeFileSync(t3Path, fs.readFileSync(t3Path, 'utf8').replace('status: ready', 'status: done'), 'utf8');
      const second = runCliJson(dir, ['archive', '--done']);
      expect(second.json.data.archiveId).toBe('arch-0002');
      expect(fs.existsSync(path.join(dir, '.gatelane', 'archive', 'arch-0002', 'SUMMARY.md'))).toBe(true);
    } finally {
      cleanupDir(dir);
    }
  });
});
