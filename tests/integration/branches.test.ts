import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execa } from 'execa';
import { makeTempDir, cleanupDir } from '../helpers/repo';
import { createBoardServer, type BoardServerHandle } from '../../src/board/server/server';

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

async function git(cwd: string, args: string[]): Promise<string> {
  const res = await execa('git', args, { cwd });
  return res.stdout.trim();
}

describe('integration: requirement branch management', () => {
  it('selects, creates, merges git branches per requirement (and reports non-git projects)', async () => {
    const ws = await makeTempDir('gl-branch-');
    let server: BoardServerHandle | null = null;
    try {
      fs.mkdirSync(path.join(ws, '.gatelane'), { recursive: true });
      fs.writeFileSync(
        path.join(ws, '.gatelane', 'workspace.yaml'),
        ['version: 1', 'name: 分支测试工作台', 'projects_root: ["projects"]', 'include_self: false', 'ai:', '  command: ""', '  timeout_seconds: 30', ''].join('\n'),
        'utf8',
      );

      // project with a real git repository
      const proj = path.join(ws, 'projects', 'demo');
      fs.mkdirSync(path.join(proj, '.gatelane', 'cards'), { recursive: true });
      fs.writeFileSync(
        path.join(proj, '.gatelane', 'config.yaml'),
        ['version: 1', 'project:', '  name: demo-service', '  language: zh-CN', 'git:', '  base_branch: main', ''].join('\n'),
        'utf8',
      );
      fs.writeFileSync(path.join(proj, 'README.md'), '# demo-service\n\n初始提交\n', 'utf8');
      await git(proj, ['init', '-b', 'main']);
      await git(proj, ['config', 'user.name', 'Branch Tester']);
      await git(proj, ['config', 'user.email', 'tester@example.com']);
      await git(proj, ['add', '-A']);
      await git(proj, ['commit', '-m', 'init']);

      // project without git repo
      const nogit = path.join(ws, 'projects', 'nogit');
      fs.mkdirSync(path.join(nogit, '.gatelane', 'cards'), { recursive: true });
      fs.writeFileSync(path.join(nogit, '.gatelane', 'config.yaml'), ['version: 1', 'project:', '  name: nogit-service', ''].join('\n'), 'utf8');

      const staticDir = path.join(ws, 'static-stub');
      fs.mkdirSync(staticDir, { recursive: true });
      fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>', 'utf8');

      server = await createBoardServer({ root: ws, port: 0, host: '127.0.0.1', staticDir, ignoreLock: true, debounceMs: 25, ttlCheckMs: 100, scheduleTickMs: 0 });
      const base = `http://127.0.0.1:${server.port}`;

      const created = await api(base, 'POST', '/api/requirements', { title: '分支管理需求', project: 'demo', content: '# 分支管理需求\n\n内容' });
      expect(created.status).toBe(200);
      const id: string = created.json.detail.id;
      expect(created.json.detail.branch).toBeNull();

      // linked card exists on main but is not accepted/human-verified yet
      const cardRaw = [
        '---',
        'id: B1',
        'title: Demo branch card',
        'type: feature',
        'status: in_progress',
        'risk: low',
        'size: S',
        'depends_on: []',
        'write_scope:',
        '  - src/b1/**',
        'acceptance:',
        '  - id: AC1',
        '    text: "返回 200"',
        '    verify: "manual"',
        'verify_commands: []',
        'out_of_scope:',
        '  - x',
        `requirement: ${id}`,
        '---',
        '',
        '## 目标与背景',
        'demo',
        '',
      ].join('\n');
      fs.writeFileSync(path.join(proj, '.gatelane', 'cards', 'B1-demo-branch-card.md'), cardRaw, 'utf8');
      await git(proj, ['add', '-A']);
      await git(proj, ['commit', '-m', 'chore: add requirement card']);

      // 1) initial branch view
      const initial = await api(base, 'GET', `/api/requirements/${id}/branches`);
      expect(initial.status).toBe(200);
      expect(initial.json).toMatchObject({
        requirementId: id,
        projectId: 'demo',
        isGitRepo: true,
        repoName: 'demo',
        currentBranch: 'main',
        baseBranch: 'main',
        requirementBranch: null,
        requirementBranchExists: false,
        defaultTarget: 'main',
        worktreeDirty: false,
        mergeReady: false,
        verifiedCards: 0,
        totalCards: 1,
      });
      expect(initial.json.mergeBlockers.join(' ')).toContain('尚未验收完毕');
      expect(initial.json.branches.map((b: any) => b.name)).toEqual(['main']);
      expect(initial.json.branches[0]).toMatchObject({ name: 'main', current: true, isBase: true, isRequirementBranch: false });
      expect(initial.json.branches[0].lastCommit).toMatchObject({ subject: 'chore: add requirement card' });
      expect((await api(base, 'GET', '/api/requirements/req-9999/branches')).status).toBe(404);

      // 2) selecting an unknown branch is rejected
      const badSel = await api(base, 'PUT', `/api/requirements/${id}/branch`, { branch: 'no-such-branch' });
      expect(badSel.status).toBe(422);
      expect(badSel.json.error).toContain('分支不存在');

      // 3) select existing branch, then clear
      const sel = await api(base, 'PUT', `/api/requirements/${id}/branch`, { branch: 'main' });
      expect(sel.status).toBe(200);
      expect(sel.json.detail.branch).toBe('main');
      const reqMdPath = path.join(ws, '.gatelane', 'requirements', id, 'requirement.md');
      expect(fs.readFileSync(reqMdPath, 'utf8')).toContain('branch: main');
      const selView = await api(base, 'GET', `/api/requirements/${id}/branches`);
      expect(selView.json).toMatchObject({
        requirementBranch: 'main',
        requirementBranchExists: true,
        ahead: 0,
        behind: 0,
        mergedIntoBase: true,
        mergeReady: false,
        verifiedCards: 0,
        totalCards: 1,
      });
      const listAfterSet = await api(base, 'GET', '/api/requirements');
      expect(listAfterSet.json.requirements.find((r: any) => r.id === id).branch).toBe('main');
      expect((await api(base, 'PUT', `/api/requirements/${id}/branch`, {})).status).toBe(400);

      const cleared = await api(base, 'PUT', `/api/requirements/${id}/branch`, { branch: null });
      expect(cleared.status).toBe(200);
      expect(cleared.json.detail.branch).toBeNull();
      expect(fs.readFileSync(reqMdPath, 'utf8')).not.toContain('branch: main');

      // 4) create branch validation + creation from base (does not switch working tree)
      const badName = await api(base, 'POST', `/api/requirements/${id}/branch/create`, { name: 'bad name' });
      expect(badName.status).toBe(422);
      expect(badName.json.error).toContain('分支名称非法');
      const dupName = await api(base, 'POST', `/api/requirements/${id}/branch/create`, { name: 'main' });
      expect(dupName.status).toBe(422);
      expect(dupName.json.error).toContain('已存在');
      const createdBranch = await api(base, 'POST', `/api/requirements/${id}/branch/create`, { name: 'feat/req-0001-demo' });
      expect(createdBranch.status).toBe(200);
      expect(createdBranch.json).toMatchObject({ branch: 'feat/req-0001-demo', from: 'main' });
      expect(createdBranch.json.detail.branch).toBe('feat/req-0001-demo');
      expect(await git(proj, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('main');
      expect((await git(proj, ['branch', '--list', 'feat/req-0001-demo'])).trim()).toContain('feat/req-0001-demo');
      expect(fs.readFileSync(reqMdPath, 'utf8')).toContain('branch: feat/req-0001-demo');
      const eventsRaw = fs.readFileSync(path.join(ws, '.gatelane', 'metrics', 'events.jsonl'), 'utf8');
      expect(eventsRaw).toContain('requirement_branch_created');
      expect(eventsRaw).toContain('requirement_branch_set');

      // 4b) merge gate: blocked until all linked cards are done AND human-verified
      const gateBlocked = await api(base, 'POST', `/api/requirements/${id}/branch/merge`, { target: 'main' });
      expect(gateBlocked.status).toBe(422);
      expect(gateBlocked.json.error).toContain('尚未全部通过人工验证');

      fs.writeFileSync(path.join(proj, '.gatelane', 'cards', 'B1-demo-branch-card.md'), cardRaw.replace('status: in_progress', 'status: done'), 'utf8');
      fs.mkdirSync(path.join(proj, '.gatelane', 'evidence', 'B1'), { recursive: true });
      fs.writeFileSync(
        path.join(proj, '.gatelane', 'evidence', 'B1', 'manual.yaml'),
        'card: B1\nverification:\n  verified_by: tester\n  verified_at: "2026-12-20T10:00:00+08:00"\n  note: 人工验证通过\n',
        'utf8',
      );
      await git(proj, ['add', '-A']);
      await git(proj, ['commit', '-m', 'chore: verify requirement card']);
      const readyView = await api(base, 'GET', `/api/requirements/${id}/branches`);
      expect(readyView.json).toMatchObject({ mergeReady: true, mergeBlockers: [], verifiedCards: 1, totalCards: 1 });

      // 5) commit on the feature branch; relation to base updates
      await git(proj, ['checkout', 'feat/req-0001-demo']);
      fs.writeFileSync(path.join(proj, 'feature.txt'), 'feature content\n', 'utf8');
      await git(proj, ['add', '-A']);
      await git(proj, ['commit', '-m', 'feat: add feature file']);
      await git(proj, ['checkout', 'main']);
      const afterCommit = await api(base, 'GET', `/api/requirements/${id}/branches`);
      expect(afterCommit.json).toMatchObject({
        requirementBranch: 'feat/req-0001-demo',
        requirementBranchExists: true,
        ahead: 1,
        behind: 1,
        mergedIntoBase: false,
        mergeReady: true,
      });
      expect(afterCommit.json.branches.find((b: any) => b.name === 'feat/req-0001-demo').lastCommit.subject).toBe('feat: add feature file');

      // 6) dirty target working tree blocks merge
      fs.appendFileSync(path.join(proj, 'README.md'), '\n未提交改动\n', 'utf8');
      const dirtyMerge = await api(base, 'POST', `/api/requirements/${id}/branch/merge`, { target: 'main' });
      expect(dirtyMerge.status).toBe(422);
      expect(dirtyMerge.json.error).toContain('未提交改动');
      await git(proj, ['checkout', '--', 'README.md']);

      // 7) merge into currently checked-out target branch (main, clean)
      const merged = await api(base, 'POST', `/api/requirements/${id}/branch/merge`, { target: 'main' });
      expect(merged.status).toBe(200);
      expect(merged.json.ok).toBe(true);
      expect(merged.json.merge).toMatchObject({ source: 'feat/req-0001-demo', target: 'main', mode: 'no-ff' });
      expect(merged.json.merge.commit).toMatch(/^[0-9a-f]{7,40}$/);
      expect(merged.json.detail.branch).toBe('feat/req-0001-demo');
      expect(fs.existsSync(path.join(proj, 'feature.txt'))).toBe(true);
      expect(await git(proj, ['merge-base', '--is-ancestor', 'feat/req-0001-demo', 'main']).then(() => true)).toBe(true);
      const afterMerge = await api(base, 'GET', `/api/requirements/${id}/branches`);
      expect(afterMerge.json.mergedIntoBase).toBe(true);
      expect(afterMerge.json.ahead).toBe(0);
      expect(fs.readFileSync(path.join(ws, '.gatelane', 'metrics', 'events.jsonl'), 'utf8')).toContain('requirement_branch_merged');

      // 8) merge into a target that is NOT checked out → temporary worktree, current working tree untouched
      const second = await api(base, 'POST', `/api/requirements/${id}/branch/create`, { name: 'feat/second', from: 'main' });
      expect(second.status).toBe(200);
      expect(second.json.detail.branch).toBe('feat/second');
      await git(proj, ['checkout', 'feat/second']);
      fs.writeFileSync(path.join(proj, 'second.txt'), 'second content\n', 'utf8');
      await git(proj, ['add', '-A']);
      await git(proj, ['commit', '-m', 'feat: second branch change']);
      const mergeFromOther = await api(base, 'POST', `/api/requirements/${id}/branch/merge`, { target: 'main', mode: 'ff-only' });
      expect(mergeFromOther.status).toBe(200);
      expect(mergeFromOther.json.merge).toMatchObject({ source: 'feat/second', target: 'main', mode: 'ff-only' });
      expect(await git(proj, ['show', 'main:second.txt'])).toBe('second content');
      expect(await git(proj, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('feat/second');
      const worktreeList = await git(proj, ['worktree', 'list', '--porcelain']);
      expect(worktreeList.match(/^worktree /gm)?.length).toBe(1);
      const ffView = await api(base, 'GET', `/api/requirements/${id}/branches`);
      expect(ffView.json).toMatchObject({ currentBranch: 'feat/second', requirementBranch: 'feat/second', mergedIntoBase: true });

      // 9) same source/target rejected
      await api(base, 'PUT', `/api/requirements/${id}/branch`, { branch: 'main' });
      const same = await api(base, 'POST', `/api/requirements/${id}/branch/merge`, { target: 'main' });
      expect(same.status).toBe(422);
      expect(same.json.error).toContain('相同');

      // 10) non-git project reports isGitRepo=false and rejects branch mutations
      const req2 = await api(base, 'POST', '/api/requirements', { title: '无仓库需求', project: 'nogit', content: '# 无仓库需求' });
      expect(req2.status).toBe(200);
      const id2: string = req2.json.detail.id;
      const noRepo = await api(base, 'GET', `/api/requirements/${id2}/branches`);
      expect(noRepo.status).toBe(200);
      expect(noRepo.json).toMatchObject({ isGitRepo: false, branches: [], requirementBranch: null, defaultTarget: null });
      const noRepoSet = await api(base, 'PUT', `/api/requirements/${id2}/branch`, { branch: 'main' });
      expect(noRepoSet.status).toBe(422);
      expect(noRepoSet.json.error).toContain('不是 Git 仓库');
      expect((await api(base, 'POST', `/api/requirements/${id2}/branch/create`, { name: 'feat/x' })).status).toBe(422);
    } finally {
      if (server) await server.close().catch(() => {});
      cleanupDir(ws);
    }
  }, 90000);
});
