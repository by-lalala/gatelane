import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeFixtureRepo, cleanupDir, runCli, runCliJson, git } from '../helpers/repo';

function readEvents(dir: string): any[] {
  return fs
    .readFileSync(path.join(dir, '.gatelane', 'metrics', 'events.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

describe('integration: gate pr & gate staged', () => {
  it('clean card change passes (with G008 warn), strict fails, override waives with record', () => {
    const dir = makeFixtureRepo();
    try {
      git(dir, 'checkout', '-b', 'feat/t2-backend-csv-export-core');
      const impl = path.join(dir, 'src', 'features', 'order-export', 'exportCsv.mjs');
      fs.appendFileSync(impl, '\n// scope-ok: minor comment\n');
      git(dir, 'add', '-A');
      git(dir, 'commit', '-m', 'feat(order-export): T2 backend');

      const verify = runCli(dir, ['verify', 'T2']);
      expect(verify.status).toBe(0);
      const confirm = runCli(dir, ['ac', 'confirm', 'T2', 'AC5', '--by', 'stuart']);
      expect(confirm.status).toBe(0);

      const gate = runCliJson(dir, ['gate', 'pr', '--card', 'T2']);
      expect(gate.res.status).toBe(0);
      expect(gate.json.ok).toBe(true);
      expect(gate.json.data.report.passed).toBe(true);
      expect(gate.json.data.warn).toBe(1); // G008 docs warn
      const head = git(dir, 'rev-parse', 'HEAD').stdout.trim();
      const reportMd = path.join(dir, '.gatelane', 'generated', 'gate', `T2-${head.slice(0, 7)}.md`);
      const reportJson = path.join(dir, '.gatelane', 'generated', 'gate', `T2-${head.slice(0, 7)}.json`);
      expect(fs.existsSync(reportMd)).toBe(true);
      expect(fs.existsSync(reportJson)).toBe(true);
      const md = fs.readFileSync(reportMd, 'utf8');
      expect(md).toContain('# Gate Report · T2 · feat/t2-backend-csv-export-core');
      expect(md).toContain('结论：✅ PASS');
      const parsed = JSON.parse(fs.readFileSync(reportJson, 'utf8'));
      expect(parsed.passed).toBe(true);
      expect(parsed.head).toBe(head);
      expect(parsed.evidence.fresh).toBe(true);
      expect(parsed.evidence.acMissing).toEqual([]);
      const ev = readEvents(dir).filter((e) => e.event === 'gate_run' && e.card === 'T2');
      expect(ev[0].data).toMatchObject({ passed: true, head_sha: head, block: 0, warn: 1 });

      // strict escalates warn → exit 1
      const strict = runCli(dir, ['gate', 'pr', '--card', 'T2', '--strict']);
      expect(strict.status).toBe(1);

      // override G008 with reason & by → waived and passes under strict
      const missingMeta = runCli(dir, ['gate', 'pr', '--card', 'T2', '--override', 'G008']);
      expect(missingMeta.status).toBe(2); // --override requires --reason and --by
      const override = runCliJson(dir, ['gate', 'pr', '--card', 'T2', '--strict', '--override', 'G008', '--reason', '文档由 T5 承接', '--by', 'stuart']);
      expect(override.res.status).toBe(0);
      expect(override.json.data.report.passed).toBe(true);
      expect(override.json.data.report.violations.find((v: any) => v.rule === 'G008').waived).toBe(true);
      expect(override.json.data.report.waivers[0]).toMatchObject({ rule: 'G008', reason: '文档由 T5 承接', by: 'stuart' });
      const reportDir = path.join(dir, '.gatelane', 'generated', 'gate');
      const latest = fs.readdirSync(reportDir).filter((n) => n.endsWith('.md')).map((n) => fs.readFileSync(path.join(reportDir, n), 'utf8')).join('\n');
      expect(latest).toContain('## 豁免记录');
      const ovEvents = readEvents(dir).filter((e) => e.event === 'gate_run' && e.data.overrides);
      expect(ovEvents.length).toBeGreaterThanOrEqual(1);
    } finally {
      cleanupDir(dir);
    }
  });

  it('violations: G001 scope, G002 tests, G005 secrets masked, G010 markers, stale evidence G004', () => {
    const dir = makeFixtureRepo();
    try {
      git(dir, 'checkout', '-b', 'feat/t2-backend-csv-export-core');
      const impl = path.join(dir, 'src', 'features', 'order-export', 'exportCsv.mjs');
      const testFile = path.join(dir, 'src', 'features', 'order-export', 'exportCsv.test.mjs');
      const outOfScope = path.join(dir, 'src', 'pages', 'order-list', 'exportButton.mjs');
      fs.appendFileSync(impl, '\nconst leakedKey = "sk-1234567890abcdef1234567890";\nconsole.log("debug");\n/*\n<<<<<<< HEAD\n=======\n*/\n');
      fs.appendFileSync(outOfScope, '\n// out of scope change\n');
      const testSrc = fs.readFileSync(testFile, 'utf8');
      const idx = testSrc.indexOf("test('AC4");
      fs.writeFileSync(testFile, testSrc.slice(0, idx), 'utf8');
      git(dir, 'add', '-A');
      git(dir, 'commit', '-m', 'feat: violation demo');
      // ensure evidence from previous state is stale: run verify before commit is the normal path,
      // here we run verify after commit to get fresh evidence, then test a fresh commit again below.

      // verify on previous evidence missing → G004 (no verify.json yet)
      const gateBeforeVerify = runCliJson(dir, ['gate', 'pr', '--card', 'T2']);
      expect(gateBeforeVerify.res.status).toBe(1);
      expect(gateBeforeVerify.json.issues.some((i: any) => i.rule === 'G004' || i.rule === 'G001')).toBe(true);

      const verify = runCli(dir, ['verify', 'T2']);
      expect(verify.status).toBe(0); // npm test still passes with one test removed
      runCli(dir, ['ac', 'confirm', 'T2', 'AC5', '--by', 'stuart']);
      const gate = runCliJson(dir, ['gate', 'pr', '--card', 'T2']);
      expect(gate.res.status).toBe(1);
      expect(gate.json.ok).toBe(false);
      const rules = gate.json.issues.map((i: any) => i.rule);
      expect(rules).toEqual(expect.arrayContaining(['G001', 'G002', 'G005', 'G006', 'G010']));
      const g1 = gate.json.issues.find((i: any) => i.rule === 'G001');
      expect(g1.message).toContain('exportButton.mjs');
      const g5 = gate.json.issues.find((i: any) => i.rule === 'G005');
      expect(g5.message).toContain('***');
      expect(JSON.stringify(gate.json)).not.toContain('sk-1234567890abcdef1234567890');

      // report md also masks secrets and lists hints
      const head = git(dir, 'rev-parse', 'HEAD').stdout.trim();
      const md = fs.readFileSync(path.join(dir, '.gatelane', 'generated', 'gate', `T2-${head.slice(0, 7)}.md`), 'utf8');
      expect(md).toContain('结论：❌ BLOCK');
      expect(md).not.toContain('sk-1234567890abcdef1234567890');
      expect(md).toContain('## 修复建议');

      // committing after verify makes evidence stale → G004 head mismatch
      fs.appendFileSync(impl, '\n// after verify\n');
      git(dir, 'add', '-A');
      git(dir, 'commit', '-m', 'chore: amend');
      const stale = runCliJson(dir, ['gate', 'pr', '--card', 'T2']);
      expect(stale.json.issues.some((i: any) => i.rule === 'G004' && i.message.includes('head 与当前 HEAD 不匹配'))).toBe(true);
      const skipped = runCliJson(dir, ['gate', 'pr', '--card', 'T2', '--skip-verify-check']);
      expect(skipped.json.issues.some((i: any) => i.rule === 'G004' && i.message.includes('head'))).toBe(false);
    } finally {
      cleanupDir(dir);
    }
  });

  it('gate pr resolves card from branch name; unknown card exits 2; --help usage errors exit 2', () => {
    const dir = makeFixtureRepo();
    try {
      git(dir, 'checkout', '-b', 'feat/t2-backend-csv-export-core');
      const impl = path.join(dir, 'src', 'features', 'order-export', 'exportCsv.mjs');
      fs.appendFileSync(impl, '\n// comment\n');
      git(dir, 'add', '-A');
      git(dir, 'commit', '-m', 'feat: t2');
      const r = runCliJson(dir, ['gate', 'pr']);
      expect(r.res.status).toBe(1); // resolved card T2, but missing evidence → block
      expect(r.json.data.report.card).toBe('T2');

      git(dir, 'checkout', '-b', 'chore/no-card-branch');
      const noCard = runCli(dir, ['gate', 'pr']);
      expect(noCard.status).toBe(2);
    } finally {
      cleanupDir(dir);
    }
  });

  it('gate staged checks only staged files: secret, protected path block; console.log warns', () => {
    const dir = makeFixtureRepo();
    try {
      // console.log only → warn, exit 0
      fs.writeFileSync(path.join(dir, 'src', 'tmp-debug.mjs'), 'console.log("debug");\n', 'utf8');
      git(dir, 'add', 'src/tmp-debug.mjs');
      const warn = runCliJson(dir, ['gate', 'staged']);
      expect(warn.res.status).toBe(0);
      expect(warn.json.ok).toBe(true);
      expect(warn.json.issues.some((i: any) => i.rule === 'G006')).toBe(true);
      git(dir, 'reset', '-q', 'HEAD', '--', 'src/tmp-debug.mjs');

      // secret → block
      fs.writeFileSync(path.join(dir, 'src', 'tmp-secret.mjs'), 'const key = "ghp_1234567890abcdefghijklmnop";\n', 'utf8');
      git(dir, 'add', 'src/tmp-secret.mjs');
      const secret = runCliJson(dir, ['gate', 'staged']);
      expect(secret.res.status).toBe(1);
      expect(secret.json.issues.some((i: any) => i.rule === 'G005')).toBe(true);
      expect(JSON.stringify(secret.json)).not.toContain('ghp_1234567890abcdefghijklmnop');
      git(dir, 'reset', '-q', 'HEAD', '--', 'src/tmp-secret.mjs');

      // protected path → block
      fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'on: push\n', 'utf8');
      git(dir, 'add', '.github/workflows/ci.yml');
      const prot = runCliJson(dir, ['gate', 'staged']);
      expect(prot.res.status).toBe(1);
      expect(prot.json.issues.some((i: any) => i.rule === 'G007')).toBe(true);
      git(dir, 'reset', '-q', 'HEAD', '--', '.github/workflows/ci.yml');

      // nothing staged → pass
      const clean = runCliJson(dir, ['gate', 'staged']);
      expect(clean.res.status).toBe(0);
      expect(clean.json.ok).toBe(true);
    } finally {
      cleanupDir(dir);
    }
  });
});
