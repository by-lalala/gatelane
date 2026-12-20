import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { makeTempDir, cleanupDir, copyFixture, initGitRepo, git, runCliJson, writeFiles } from '../helpers/repo';
import { createBoardServer, type BoardServerHandle } from '../../src/board/server/server';
import { updateFrontmatterFields } from '../../src/adapters/fs/frontmatter';

const HEADERS = { 'Content-Type': 'application/json', 'X-Gatelane-Board': '1' };

async function api(base: string, method: string, p: string, body?: unknown) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: method === 'GET' ? undefined : HEADERS,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

async function setupWorkspace(): Promise<{ ws: string; staticDir: string; alpha: string }> {
  const ws = await makeTempDir('gl-bug-');
  fs.mkdirSync(path.join(ws, '.gatelane'), { recursive: true });
  writeFiles(ws, {
    '.gatelane/workspace.yaml': [
      'version: 1',
      'name: 缺陷测试工作台',
      'projects_root: ["projects"]',
      'include_self: false',
      'ai:',
      '  command: ""',
      '  timeout_seconds: 60',
      '',
    ].join('\n'),
  });
  const alpha = path.join(ws, 'projects', 'alpha');
  fs.mkdirSync(alpha, { recursive: true });
  copyFixture(alpha);
  initGitRepo(alpha);
  const staticDir = path.join(ws, 'static-stub');
  fs.mkdirSync(staticDir, { recursive: true });
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><html><body></body></html>', 'utf8');
  return { ws, staticDir, alpha };
}

function finishCard(alpha: string, cardId: string, fileName: string): void {
  const cardPath = path.join(alpha, '.gatelane', 'cards', fileName);
  const raw = fs.readFileSync(cardPath, 'utf8');
  fs.writeFileSync(cardPath, updateFrontmatterFields(raw, { status: 'done' }), 'utf8');
  const evDir = path.join(alpha, '.gatelane', 'evidence', cardId);
  fs.mkdirSync(evDir, { recursive: true });
  writeFiles(evDir, {
    'manual.yaml': ['card: ' + cardId, 'confirmations: []', 'verification:', '  verified_by: qa', '  verified_at: "2026-12-20T12:00:00+08:00"', ''].join('\n'),
    'verify.json': JSON.stringify(
      {
        card: cardId,
        head_sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        branch: 'fix/bug-0001-timeout',
        started_at: '2026-12-20T11:59:00+08:00',
        finished_at: '2026-12-20T12:00:00+08:00',
        passed: true,
        commands: [{ index: 0, cmd: 'pnpm test', exit_code: 0, duration_ms: 12, output_tail: '' }],
      },
      null,
      2,
    ),
  });
}

describe('integration: bug-fix workflow', () => {
  it('covers full standard loop, hotfix shortcut, triage actions, export, DDL and cockpit/workspace stats', async () => {
    const { ws, staticDir, alpha } = await setupWorkspace();
    let server: BoardServerHandle | null = null;
    try {
      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true, debounceMs: 25, ttlCheckMs: 100 });
      const base = `http://127.0.0.1:${server.port}`;

      // ---- create / confirm (B001/B003 gate)
      expect((await api(base, 'GET', '/api/bugs')).json).toMatchObject({ total: 0, bugs: [] });
      const created = await api(base, 'POST', '/api/bugs', {
        title: '订单导出偶发超时',
        project: 'alpha',
        severity: 'S2',
        fixMode: 'standard',
        environment: 'prod / v1.4.2',
        affectedVersion: '1.4.2',
        reproSteps: '1. 打开订单列表\n2. 选择 1000 条记录点击导出',
        expected: '导出成功返回 CSV',
        actual: '10 秒后超时',
        evidence: '超时日志片段',
      });
      expect(created.status).toBe(200);
      const d0 = created.json.detail;
      expect(d0).toMatchObject({
        id: 'bug-0001',
        status: 'new',
        statusLabel: '待分诊',
        severity: 'S2',
        fixMode: 'standard',
        project: 'alpha',
        projectFolder: 'projects/alpha',
        folderPath: '.gatelane/bugs/bug-0001',
      });
      // single-user workflow: confirm does not require an owner/reporter field
      expect(d0.allowed.confirm).toBe(true);
      expect(d0.owner).toBe('owner');
      expect(fs.existsSync(path.join(ws, '.gatelane', 'bugs', 'bug-0001', 'bug.md'))).toBe(true);

      // DDL set + invalid format
      const ddl = await api(base, 'PUT', '/api/bugs/bug-0001/ddl', { ddl: '2026-12-31 18:00' });
      expect(ddl.status).toBe(200);
      expect(ddl.json.detail.ddl).toBe('2026-12-31 18:00');
      expect((await api(base, 'PUT', '/api/bugs/bug-0001/ddl', { ddl: '2026-02-30' })).status).toBe(422);

      const confirmed = await api(base, 'POST', '/api/bugs/bug-0001/confirm', {});
      expect(confirmed.status).toBe(200);
      expect(confirmed.json.detail).toMatchObject({ status: 'confirmed' });
      expect(confirmed.json.detail.confirmedAt).toBeTruthy();
      expect(confirmed.json.detail.allowed.analyze).toBe(true);
      expect(confirmed.json.detail.allowed.start).toBe(false);

      // ---- analyze → save root cause/repro → split
      const analyzed = await api(base, 'POST', '/api/bugs/bug-0001/analyze', {});
      expect(analyzed.status).toBe(200);
      expect(analyzed.json.detail.status).toBe('analyzing');

      const saved = await api(base, 'PUT', '/api/bugs/bug-0001', {
        rootCause: '大结果集一次性序列化导致阻塞超时',
        reproVerified: true,
        reproCommand: 'pnpm test -- tests/export.test.ts',
        rootCauseAnalysis: '逐行查看日志确认序列化占满事件循环',
        fixPlan: '改为分批流式导出并补充回归测试',
      });
      expect(saved.status).toBe(200);
      expect(saved.json.detail.rootCause).toContain('序列化');
      expect(saved.json.detail.sections.rootCauseAnalysis).toContain('事件循环');
      expect(saved.json.detail.sections.fixPlan).toContain('回归测试');

      const split = await api(base, 'POST', '/api/bugs/bug-0001/split', {
        cards: 1,
        verifyCommands: ['pnpm test'],
        writeScope: ['src/**', 'tests/**'],
      });
      expect(split.status).toBe(200);
      expect(split.json.cards).toHaveLength(1);
      expect(split.json.cards[0]).toMatchObject({ id: 'B1', ok: true });
      expect(split.json.detail.linkedCards).toHaveLength(1);
      expect(split.json.detail.linkedCardIds).toEqual(['B1']);
      const cardFile = split.json.cards[0].fileName as string;
      const cardRaw = fs.readFileSync(path.join(alpha, '.gatelane', 'cards', cardFile), 'utf8');
      expect(cardRaw).toContain('bug: bug-0001');
      expect(cardRaw).toContain('type: bugfix');
      expect(cardRaw).toContain('回归测试');
      expect(cardRaw).toContain('根因');
      // card detail API shows bug link and C015 passes
      const cardDetail = await api(base, 'GET', '/api/projects/alpha/cards/B1');
      expect(cardDetail.status).toBe(200);
      expect(cardDetail.json.bug).toBe('bug-0001');
      expect(cardDetail.json.checkIssues.filter((i: any) => i.rule === 'C015')).toEqual([]);

      // ---- branch create → start → card done/verify/human verify → submit-verify
      const branch = await api(base, 'POST', '/api/bugs/bug-0001/branch/create', { name: 'fix/bug-0001-timeout' });
      expect(branch.status).toBe(200);
      expect(branch.json.detail.branch).toBe('fix/bug-0001-timeout');
      const branchView = await api(base, 'GET', '/api/bugs/bug-0001/branch');
      expect(branchView.status).toBe(200);
      expect(branchView.json).toMatchObject({ bugBranch: 'fix/bug-0001-timeout', bugBranchExists: true, isGitRepo: true });

      const started = await api(base, 'POST', '/api/bugs/bug-0001/start', {});
      expect(started.status).toBe(200);
      expect(started.json.detail.status).toBe('fixing');
      expect(started.json.promoted).toEqual(['B1']);

      const earlySubmit = await api(base, 'POST', '/api/bugs/bug-0001/submit-verify', {});
      expect(earlySubmit.status).toBe(422);
      expect(earlySubmit.json.issues.some((i: any) => i.rule === 'BUG_VERIFY')).toBe(true);

      finishCard(alpha, 'B1', cardFile);
      const submitted = await api(base, 'POST', '/api/bugs/bug-0001/submit-verify', {});
      expect(submitted.status).toBe(200);
      expect(submitted.json.detail.status).toBe('verifying');
      expect(submitted.json.detail.progress).toMatchObject({ total: 1, done: 1, verified: 1, percent: 100 });

      // close gate blocked before branch merge
      const closeEarly = await api(base, 'POST', '/api/bugs/bug-0001/close', { fixedVersion: '1.4.3', rootCauseCategory: 'code' });
      expect(closeEarly.status).toBe(422);
      expect(closeEarly.json.issues.some((i: any) => i.message.includes('分支尚未合并'))).toBe(true);

      // commit work then merge branch into main
      git(alpha, 'add', '-A');
      git(alpha, 'commit', '-m', 'fix: bug-0001 regression test');
      const merged = await api(base, 'POST', '/api/bugs/bug-0001/branch/merge', { target: 'main' });
      expect(merged.status).toBe(200);
      expect(merged.json.detail.branchMergedAt).toBeTruthy();
      expect(merged.json.detail.mergeCommit).toBeTruthy();
      expect(merged.json.merge).toMatchObject({ source: 'fix/bug-0001-timeout', target: 'main' });

      const closed = await api(base, 'POST', '/api/bugs/bug-0001/close', {
        fixedVersion: '1.4.3',
        rootCauseCategory: 'code',
        note: '回归通过并合入',
      });
      expect(closed.status).toBe(200);
      expect(closed.json.detail).toMatchObject({
        status: 'closed',
        fixedVersion: '1.4.3',
        rootCauseCategory: 'code',
      });
      expect(closed.json.detail.acceptedAt).toBeTruthy();
      expect(closed.json.detail.closedAt).toBeTruthy();

      // frontmatter + events persisted
      const bugRaw = fs.readFileSync(path.join(ws, '.gatelane', 'bugs', 'bug-0001', 'bug.md'), 'utf8');
      expect(bugRaw).toContain('status: closed');
      expect(bugRaw).toContain('branch_merged_at:');
      expect(bugRaw).toContain('accepted_by: owner');
      const events = fs.readFileSync(path.join(ws, '.gatelane', 'metrics', 'events.jsonl'), 'utf8');
      for (const ev of ['bug_created', 'bug_confirmed', 'bug_analysis_started', 'bug_cards_created', 'bug_fix_started', 'bug_verify_submitted', 'bug_branch_merged', 'bug_closed', 'bug_ddl_set']) {
        expect(events).toContain(`"event":"${ev}"`);
      }

      // export single bug includes linked card list
      const exported = await fetch(`${base}/api/bugs/bug-0001/export`);
      expect(exported.status).toBe(200);
      const md = await exported.text();
      expect(md).toContain('bug-0001');
      expect(md).toContain('关联修复任务卡');
      expect(md).toContain('B1');

      // reopen: clears merge/close fields, increments reopenedCount, requires adding a new card before start
      expect((await api(base, 'POST', '/api/bugs/bug-0001/reopen', { reason: '' })).status).toBe(422);
      const reopened = await api(base, 'POST', '/api/bugs/bug-0001/reopen', { reason: '线上再次复现' });
      expect(reopened.status).toBe(200);
      expect(reopened.json.detail).toMatchObject({ status: 'confirmed', reopenedCount: 1, branchMergedAt: null, acceptedBy: null, closedAt: null });
      expect(reopened.json.detail.branch).toBe('fix/bug-0001-timeout');
      const splitAgain = await api(base, 'POST', '/api/bugs/bug-0001/split', {});
      expect(splitAgain.status).toBe(200);
      expect(splitAgain.json.cards.map((c: any) => c.id)).toEqual(['B2']);

      // ---- hotfix shortcut: confirmed → fixing directly, analyze blocked
      const hot = await api(base, 'POST', '/api/bugs', {
        title: '支付回调 500 紧急修复',
        project: 'alpha',
        severity: 'S1',
        fixMode: 'hotfix',
        environment: 'prod',
        reproSteps: '回调触发 500',
        expected: '回调 200',
        actual: '返回 500',
      });
      expect(hot.status).toBe(200);
      const hotId = hot.json.detail.id;
      const hotConfirmed = await api(base, 'POST', `/api/bugs/${hotId}/confirm`, {});
      expect(hotConfirmed.status).toBe(200);
      expect(hotConfirmed.json.detail.allowed.analyze).toBe(false);
      expect(hotConfirmed.json.detail.allowed.split).toBe(true);
      const hotSplit = await api(base, 'POST', `/api/bugs/${hotId}/split`, {});
      expect(hotSplit.status).toBe(200);
      const hotBranch = await api(base, 'POST', `/api/bugs/${hotId}/branch/create`, {});
      expect(hotBranch.status).toBe(200);
      expect(hotBranch.json.detail.branch).toContain(`fix/${hotId}-`);
      const hotStart = await api(base, 'POST', `/api/bugs/${hotId}/start`, {});
      expect(hotStart.status).toBe(200);
      expect(hotStart.json.detail.status).toBe('fixing');

      // ---- reject / wontfix / duplicate triage actions
      const b3 = await api(base, 'POST', '/api/bugs', { title: '非缺陷咨询', project: 'alpha', severity: 'S4' });
      const id3 = b3.json.detail.id;
      expect((await api(base, 'POST', `/api/bugs/${id3}/reject`, {})).status).toBe(422);
      const rejected = await api(base, 'POST', `/api/bugs/${id3}/reject`, { reason: '使用咨询，非缺陷' });
      expect(rejected.status).toBe(200);
      expect(rejected.json.detail).toMatchObject({ status: 'rejected', closeReason: '使用咨询，非缺陷' });
      expect((await api(base, 'POST', `/api/bugs/${id3}/reopen`, { reason: '确认是缺陷' })).json.detail.status).toBe('confirmed');

      const b4 = await api(base, 'POST', '/api/bugs', { title: '重复缺陷', project: 'alpha', severity: 'S3' });
      const id4 = b4.json.detail.id;
      expect((await api(base, 'POST', `/api/bugs/${id4}/duplicate`, { of: id4, reason: 'x' })).status).toBe(422);
      expect((await api(base, 'POST', `/api/bugs/${id4}/duplicate`, { of: 'bug-9999', reason: 'x' })).status).toBe(422);
      const dup = await api(base, 'POST', `/api/bugs/${id4}/duplicate`, { of: 'bug-0001', reason: '与导出超时同因' });
      expect(dup.status).toBe(200);
      expect(dup.json.detail).toMatchObject({ status: 'duplicate', duplicateOf: 'bug-0001' });
      const dupReopen = await api(base, 'POST', `/api/bugs/${id4}/reopen`, { reason: '想重开' });
      expect(dupReopen.status).toBe(422);
      expect(dupReopen.json.error).toContain('重复');

      const b5 = await api(base, 'POST', '/api/bugs', { title: '暂不修复项', project: 'alpha', severity: 'S4' });
      const id5 = b5.json.detail.id;
      const wont = await api(base, 'POST', `/api/bugs/${id5}/wontfix`, { reason: '低频且可规避' });
      expect(wont.status).toBe(200);
      expect(wont.json.detail.status).toBe('wontfix');

      // ---- list filters + workspace/cockpit bug stats + bug export in project export
      const list = await api(base, 'GET', '/api/bugs?project=alpha&severity=S2&q=' + encodeURIComponent('导出'));
      expect(list.status).toBe(200);
      expect(list.json.bugs.map((b: any) => b.id)).toContain('bug-0001');
      expect(list.json.counts.closed).toBe(0);
      expect(list.json.counts.wontfix).toBe(1);
      const wsOverview = await api(base, 'GET', '/api/workspace');
      expect(wsOverview.json.totals.bugs).toBe(5);
      expect(wsOverview.json.bugsByStatus.wontfix).toBe(1);
      expect(wsOverview.json.totals.bugsOpen).toBeGreaterThanOrEqual(3);
      expect(wsOverview.json.projects.find((p: any) => p.id === 'alpha').bugsTotal).toBe(5);
      const cockpit = await api(base, 'GET', '/api/cockpit');
      expect(cockpit.status).toBe(200);
      expect(cockpit.json.bugs.total).toBe(5);
      expect(cockpit.json.bugs.bySeverity.S1).toBeGreaterThanOrEqual(1);
      expect(cockpit.json.bugs.byStatus.wontfix).toBe(1);
      expect(cockpit.json.bugs.open).toBeGreaterThanOrEqual(3);
      expect(cockpit.json.bugs.activeList.length).toBeGreaterThan(0);
      expect(cockpit.json.daily.items.some((d: any) => d.bugsCreated > 0)).toBe(true);
      const projectExport = await fetch(`${base}/api/projects/alpha/export`);
      const projectMd = await projectExport.text();
      expect(projectMd).toContain('缺陷（5 条）');
      expect(projectMd).toContain('bug-0001');
    } finally {
      if (server) await server.close();
      cleanupDir(ws);
    }
  }, 60000);

  it('CLI: bug new / save / confirm / show / list / check / ddl', async () => {
    const { ws } = await setupWorkspace();
    try {
      const created = runCliJson(ws, ['bug', 'new', '--title', 'CLI 缺陷', '--project', 'alpha', '--severity', 'S3', '--env', 'staging']);
      expect(created.res.status).toBe(0);
      expect(created.json.ok).toBe(true);
      const id = created.json.data.id as string;
      expect(id).toMatch(/^bug-\d{4}$/);

      const saved = runCliJson(ws, ['bug', 'save', id, '--repro-steps', '1. 点击按钮', '--expected', '成功', '--actual', '报错']);
      expect(saved.res.status).toBe(0);

      const ddl = runCliJson(ws, ['bug', 'ddl', id, '--set', '2026-12-31']);
      expect(ddl.res.status).toBe(0);
      expect(ddl.json.data.ddl).toBe('2026-12-31');

      const confirm = runCliJson(ws, ['bug', 'confirm', id]);
      expect(confirm.res.status).toBe(0);
      expect(confirm.json.data.status).toBe('confirmed');

      const list = runCliJson(ws, ['bug', 'list', '--status', 'confirmed']);
      expect(list.res.status).toBe(0);
      expect(list.json.data.total).toBe(1);

      const show = runCliJson(ws, ['bug', 'show', id]);
      expect(show.res.status).toBe(0);
      expect(show.json.data.id).toBe(id);

      const check = runCliJson(ws, ['bug', 'check', id]);
      expect(check.res.status).toBe(0);
      expect(check.json.data.allowed.confirm).toBe(false);
      expect(check.json.data.allowed.analyze).toBe(true);

      // start fails with precise B004 issues and exit code 1
      const start = runCliJson(ws, ['bug', 'start', id]);
      expect(start.res.status).toBe(1);
      expect(start.json.ok).toBe(false);
      expect(Array.isArray(start.json.issues)).toBe(true);
      expect(start.json.issues.some((i: any) => i.rule === 'BUG')).toBe(true);
    } finally {
      cleanupDir(ws);
    }
  }, 60000);
});
