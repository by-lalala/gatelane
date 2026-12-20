import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeFixtureRepo, cleanupDir, runCli, runCliJson, git } from '../helpers/repo';

describe('integration: verify & ac confirm', () => {
  it('verify runs commands, writes evidence with HEAD, prints AC reconciliation and exit code', () => {
    const dir = makeFixtureRepo();
    try {
      const head = git(dir, 'rev-parse', 'HEAD').stdout.trim();
      const r = runCliJson(dir, ['verify', 'T2']);
      expect(r.res.status).toBe(0);
      expect(r.json.ok).toBe(true);
      expect(r.json.data.evidence.passed).toBe(true);
      expect(r.json.data.evidence.head_sha).toBe(head);
      expect(r.json.data.evidence.commands).toHaveLength(3);
      expect(r.json.data.evidence.commands[0]).toMatchObject({ index: 0, cmd: 'npm test', exit_code: 0 });
      const recs = r.json.data.ac;
      expect(recs.map((x: any) => x.status)).toEqual(['PASS', 'PASS', 'PASS', 'PASS', 'PENDING']);
      const evidencePath = path.join(dir, '.gatelane', 'evidence', 'T2', 'verify.json');
      expect(fs.existsSync(evidencePath)).toBe(true);
      const evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
      expect(evidence.head_sha).toBe(head);
      expect(evidence.commands[0].output_tail).toContain('pass');

      const human = runCli(dir, ['verify', 'T2']);
      expect(human.stdout).toContain('Verify · T2');
      expect(human.stdout).toContain('AC coverage:');
      expect(human.stdout).toContain('AC5 manual');
      expect(human.stdout).toContain('gatelane ac confirm T2 AC5');

      const events = fs.readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      const verified = events.filter((e) => e.event === 'verified' && e.card === 'T2');
      expect(verified.length).toBeGreaterThanOrEqual(2);
      expect(verified[0].data.head_sha).toBe(head);
    } finally {
      cleanupDir(dir);
    }
  });

  it('failing verify command yields passed=false and exit 1; evidence still written', () => {
    const dir = makeFixtureRepo();
    try {
      const cardPath = path.join(dir, '.gatelane', 'cards', 'T2-order-export-backend.md');
      fs.writeFileSync(cardPath, fs.readFileSync(cardPath, 'utf8').replace('  - npm test\n  - npm run typecheck\n  - npm run lint', '  - node -e "process.exit(2)"\n  - npm run typecheck\n  - npm run lint'), 'utf8');
      const r = runCliJson(dir, ['verify', 'T2']);
      expect(r.res.status).toBe(1);
      expect(r.json.ok).toBe(false);
      expect(r.json.data.evidence.passed).toBe(false);
      expect(r.json.data.evidence.commands[0].exit_code).toBe(2);
      const ev = JSON.parse(fs.readFileSync(path.join(dir, '.gatelane', 'evidence', 'T2', 'verify.json'), 'utf8'));
      expect(ev.passed).toBe(false);
    } finally {
      cleanupDir(dir);
    }
  });

  it('ac confirm only accepts manual ACs, upserts manual.yaml and records events', () => {
    const dir = makeFixtureRepo();
    try {
      const ok = runCliJson(dir, ['ac', 'confirm', 'T2', 'AC5', '--by', 'stuart', '--note', '无权限账号实测 403']);
      expect(ok.res.status).toBe(0);
      const manualPath = path.join(dir, '.gatelane', 'evidence', 'T2', 'manual.yaml');
      const yamlText = fs.readFileSync(manualPath, 'utf8');
      expect(yamlText).toContain('ac: AC5');
      expect(yamlText).toContain('confirmed_by: stuart');
      expect(yamlText).toContain('无权限账号实测 403');

      // upsert: no duplicate entries
      runCliJson(dir, ['ac', 'confirm', 'T2', 'AC5', '--by', 'stuart', '--note', '再次确认']);
      const yaml2 = fs.readFileSync(manualPath, 'utf8');
      expect(yaml2.match(/ac: AC5/g)).toHaveLength(1);
      expect(yaml2).toContain('再次确认');

      const cmdAc = runCli(dir, ['ac', 'confirm', 'T2', 'AC1', '--by', 'stuart']);
      expect(cmdAc.status).toBe(1);
      const unknown = runCli(dir, ['ac', 'confirm', 'T2', 'AC9', '--by', 'stuart']);
      expect(unknown.status).toBe(1);

      const events = fs.readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8');
      expect(events).toContain('ac_confirmed');
    } finally {
      cleanupDir(dir);
    }
  });
});
