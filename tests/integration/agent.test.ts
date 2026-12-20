import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeFixtureRepo, cleanupDir, runCli, runCliJson } from '../helpers/repo';

describe('integration: agent report / list / watch', () => {
  it('report writes runtime file, records events on state change only, and list shows slots', () => {
    const dir = makeFixtureRepo();
    try {
      runCli(dir, ['init']);
      const r1 = runCliJson(dir, ['agent', 'report', '--card', 'T2', '--state', 'working', '--step', '实现 AC1–AC4', '--agent', 'claude']);
      expect(r1.res.status).toBe(0);
      const rtPath = path.join(dir, '.gatelane', 'runtime', 'agents', 'T2.json');
      const rt = JSON.parse(fs.readFileSync(rtPath, 'utf8'));
      expect(rt).toMatchObject({ card: 'T2', agent: 'claude', state: 'working', step: '实现 AC1–AC4' });
      expect(rt.heartbeat_at).toBeTruthy();

      // same state again: heartbeat updated but no second agent_activity event
      const r2 = runCliJson(dir, ['agent', 'report', '--card', 'T2', '--state', 'working', '--step', '实现 AC2']);
      expect(r2.res.status).toBe(0);
      const events = fs.readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
      expect(events.filter((e) => e.event === 'agent_activity' && e.card === 'T2')).toHaveLength(1);

      const r3 = runCliJson(dir, ['agent', 'report', '--card', 'T3', '--state', 'testing', '--agent', 'codex']);
      expect(r3.res.status).toBe(0);
      const list = runCliJson(dir, ['agent', 'list']);
      expect(list.res.status).toBe(0);
      expect(list.json.data.slots).toMatchObject({ used: 2, total: 3, working: 2 });
      expect(list.json.data.agents.map((a: any) => a.card)).toEqual(['T2', 'T3']);

      const bad = runCli(dir, ['agent', 'report', '--card', 'T2', '--state', 'dancing']);
      expect(bad.status).toBe(2);
    } finally {
      cleanupDir(dir);
    }
  });

  it('report resolves role/model, accumulates tokens and enforces the role token quota', () => {
    const dir = makeFixtureRepo();
    try {
      runCli(dir, ['init']);
      // auto-resolved role for T2 (backend feature) + token usage
      const r1 = runCliJson(dir, ['agent', 'report', '--card', 'T2', '--state', 'working', '--agent', 'claude', '--tokens', '1200']);
      expect(r1.res.status).toBe(0);
      const rtPath = path.join(dir, '.gatelane', 'runtime', 'agents', 'T2.json');
      const rt1 = JSON.parse(fs.readFileSync(rtPath, 'utf8'));
      expect(rt1).toMatchObject({ card: 'T2', state: 'working', role_id: 'backend-dev', model: 'deepseek-v4', tokens_used: 1200 });
      if (typeof rt1.tokens_used !== 'number') throw new Error('tokens_used should be number');

      // same state, more tokens → accumulates, still one agent_activity event
      const r2 = runCliJson(dir, ['agent', 'report', '--card', 'T2', '--state', 'working', '--tokens', '300']);
      expect(r2.res.status).toBe(0);
      expect(JSON.parse(fs.readFileSync(rtPath, 'utf8')).tokens_used).toBe(1500);
      const eventsAfter2 = fs
        .readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      expect(eventsAfter2.filter((e) => e.event === 'agent_activity' && e.card === 'T2')).toHaveLength(1);

      // explicit role override changes role + model and keeps accumulating tokens
      const r3 = runCliJson(dir, ['agent', 'report', '--card', 'T2', '--state', 'testing', '--role', 'qa-engineer', '--tokens', '100']);
      expect(r3.res.status).toBe(0);
      const rt3 = JSON.parse(fs.readFileSync(rtPath, 'utf8'));
      expect(rt3).toMatchObject({ role_id: 'qa-engineer', model: 'qwen3-coder', tokens_used: 1600, state: 'testing' });

      // unknown role rejected
      const badRole = runCliJson(dir, ['agent', 'report', '--card', 'T2', '--state', 'working', '--role', 'nope']);
      expect(badRole.res.status).not.toBe(0);
      expect(JSON.stringify(badRole.json ?? '') + (badRole.res.stderr ?? '')).toContain('角色不存在');

      // custom roles file: a tiny quota role manually assigned via card agent_role frontmatter
      fs.mkdirSync(path.join(dir, '.gatelane', 'agents'), { recursive: true });
      fs.writeFileSync(
        path.join(dir, '.gatelane', 'agents', 'roles.yaml'),
        ['version: 1', 'roles:', '  - id: tiny', '    name: 小额度测试', '    kind: test', '    description: ""', '    skills: [s1]', '    model: tiny-model', '    token_quota: 100', '    enabled: true', ''].join('\n'),
        'utf8',
      );
      const cardsDir = path.join(dir, '.gatelane', 'cards');
      const t3Name = fs.readdirSync(cardsDir).find((n) => n.startsWith('T3-'))!;
      const t3Path = path.join(cardsDir, t3Name);
      fs.writeFileSync(t3Path, fs.readFileSync(t3Path, 'utf8').replace(/^---\r?\n/, '---\nagent_role: tiny\n'), 'utf8');

      const r4 = runCliJson(dir, ['agent', 'report', '--card', 'T3', '--state', 'working', '--agent', 'a2', '--tokens', '60']);
      expect(r4.res.status).toBe(0);
      const t3RtPath = path.join(dir, '.gatelane', 'runtime', 'agents', 'T3.json');
      expect(JSON.parse(fs.readFileSync(t3RtPath, 'utf8'))).toMatchObject({ role_id: 'tiny', model: 'tiny-model', tokens_used: 60 });

      // exceeding quota is rejected and runtime file stays unchanged
      const r5 = runCliJson(dir, ['agent', 'report', '--card', 'T3', '--state', 'working', '--tokens', '50']);
      expect(r5.res.status).not.toBe(0);
      expect(JSON.stringify(r5.json ?? '') + (r5.res.stderr ?? '')).toContain('额度不足');
      expect(JSON.parse(fs.readFileSync(t3RtPath, 'utf8')).tokens_used).toBe(60);

      // exactly at quota is allowed
      const r6 = runCliJson(dir, ['agent', 'report', '--card', 'T3', '--state', 'working', '--tokens', '40']);
      expect(r6.res.status).toBe(0);
      expect(JSON.parse(fs.readFileSync(t3RtPath, 'utf8')).tokens_used).toBe(100);

      const list = runCliJson(dir, ['agent', 'list']);
      const t3row = list.json.data.agents.find((a: any) => a.card === 'T3');
      expect(t3row).toMatchObject({ roleId: 'tiny', model: 'tiny-model', tokensUsed: 100 });
    } finally {
      cleanupDir(dir);
    }
  });

  it('enforces the whole-DAG token quota across cards linked to the same requirement', () => {
    const dir = makeFixtureRepo();
    try {
      runCli(dir, ['init']);
      const cardsDir = path.join(dir, '.gatelane', 'cards');
      for (const id of ['T2', 'T3']) {
        const name = fs.readdirSync(cardsDir).find((n) => n.startsWith(`${id}-`))!;
        const p = path.join(cardsDir, name);
        fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/^---\r?\n/, '---\nrequirement: req-0001\n'), 'utf8');
      }
      fs.mkdirSync(path.join(dir, '.gatelane', 'requirements', 'req-0001'), { recursive: true });
      fs.writeFileSync(
        path.join(dir, '.gatelane', 'requirements', 'req-0001', 'dag.yaml'),
        [
          'version: 1',
          'requirement: req-0001',
          'project: order-service',
          'cards:',
          '  - T2',
          '  - T3',
          'edges: []',
          'start_mode: manual',
          "schedule: ''",
          'token_quota: 150',
          'created_at: 2026-12-20T10:00:00+08:00',
          'updated_at: 2026-12-20T10:00:00+08:00',
          '',
        ].join('\n'),
        'utf8',
      );

      // T2 uses 100 tokens (role quota is much larger)
      const r1 = runCliJson(dir, ['agent', 'report', '--card', 'T2', '--state', 'working', '--tokens', '100']);
      expect(r1.res.status).toBe(0);
      const t2Path = path.join(dir, '.gatelane', 'runtime', 'agents', 'T2.json');
      expect(JSON.parse(fs.readFileSync(t2Path, 'utf8')).tokens_used).toBe(100);

      // T3 adds 60 → DAG total 160 > 150 → rejected, runtime file not created
      const r2 = runCliJson(dir, ['agent', 'report', '--card', 'T3', '--state', 'working', '--tokens', '60']);
      expect(r2.res.status).not.toBe(0);
      expect(JSON.stringify(r2.json ?? '') + (r2.res.stderr ?? '')).toContain('整条 DAG Token 限额不足');
      const t3Path = path.join(dir, '.gatelane', 'runtime', 'agents', 'T3.json');
      expect(fs.existsSync(t3Path)).toBe(false);

      // exactly filling the DAG quota is allowed
      const r3 = runCliJson(dir, ['agent', 'report', '--card', 'T3', '--state', 'working', '--tokens', '50']);
      expect(r3.res.status).toBe(0);
      expect(JSON.parse(fs.readFileSync(t3Path, 'utf8')).tokens_used).toBe(50);

      // one more token exceeds the DAG total and leaves T2's runtime unchanged
      const r4 = runCliJson(dir, ['agent', 'report', '--card', 'T2', '--state', 'working', '--tokens', '1']);
      expect(r4.res.status).not.toBe(0);
      expect(JSON.stringify(r4.json ?? '') + (r4.res.stderr ?? '')).toContain('整条 DAG Token 限额不足');
      expect(JSON.parse(fs.readFileSync(t2Path, 'utf8')).tokens_used).toBe(100);
    } finally {
      cleanupDir(dir);
    }
  });

  it('watch wraps a command, propagates its exit code and records exited + exit_code', () => {
    const dir = makeFixtureRepo();
    try {
      runCli(dir, ['init']);
      const res = runCli(dir, ['agent', 'watch', 'T2', '--agent', 'claude', '--', process.execPath, '-e', 'process.exit(3)']);
      expect(res.status).toBe(3);
      const rt = JSON.parse(fs.readFileSync(path.join(dir, '.gatelane', 'runtime', 'agents', 'T2.json'), 'utf8'));
      expect(rt.state).toBe('exited');
      expect(rt.exit_code).toBe(3);
      expect(rt.agent).toBe('claude');
      const events = fs.readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      expect(events.some((e) => e.event === 'agent_activity' && e.data.state === 'claimed')).toBe(true);
      expect(events.some((e) => e.event === 'agent_activity' && e.data.state === 'exited' && e.data.exit_code === 3)).toBe(true);
      // exited agent does not occupy a slot
      const list = runCliJson(dir, ['agent', 'list']);
      expect(list.json.data.slots.used).toBe(0);
    } finally {
      cleanupDir(dir);
    }
  });
});
