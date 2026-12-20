import { execa } from 'execa';
import type { Card } from '../model/card';
import type { VerifyCommandResult, VerifyEvidence } from '../model/evidence';
import { isoNow } from '../../shared/time';

export interface CommandRunResult {
  exitCode: number;
  output: string;
  durationMs: number;
  timedOut: boolean;
}

export type CommandRunner = (cmd: string, opts: { cwd: string; timeoutMs: number }) => Promise<CommandRunResult>;

export const defaultRunner: CommandRunner = async (cmd, { cwd, timeoutMs }) => {
  const started = Date.now();
  try {
    const res = await execa(cmd, {
      shell: true,
      cwd,
      timeout: timeoutMs,
      reject: false,
      all: true,
      env: { ...process.env, GATELANE_NO_COLOR: '1', NO_COLOR: '1' },
    });
    const timedOut = Boolean(res.timedOut);
    const exitCode = typeof res.exitCode === 'number' ? res.exitCode : timedOut ? 124 : 1;
    return { exitCode, output: String(res.all ?? res.stdout ?? ''), durationMs: Date.now() - started, timedOut };
  } catch (e: any) {
    return { exitCode: 127, output: String(e?.message ?? e), durationMs: Date.now() - started, timedOut: false };
  }
};

export function tailOutput(output: string, maxLines: number): string {
  const lines = output.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
  const tail = lines.slice(-maxLines);
  return tail.join('\n').trimEnd();
}

export interface RunVerifyOptions {
  card: Card;
  cwd: string;
  timeoutSeconds: number;
  tailLines: number;
  headSha: string;
  branch: string;
  now?: () => Date;
  runner?: CommandRunner;
}

export async function runVerify(opts: RunVerifyOptions): Promise<VerifyEvidence> {
  const runner = opts.runner ?? defaultRunner;
  const clock = opts.now ?? (() => new Date());
  const startedAt = isoNow(clock());
  const results: VerifyCommandResult[] = [];
  let passed = true;
  for (let i = 0; i < opts.card.verifyCommands.length; i++) {
    const cmd = opts.card.verifyCommands[i];
    const r = await runner(cmd, { cwd: opts.cwd, timeoutMs: opts.timeoutSeconds * 1000 });
    const exitCode = r.timedOut && r.exitCode === 0 ? 124 : r.exitCode;
    if (exitCode !== 0) passed = false;
    results.push({
      index: i,
      cmd,
      exit_code: exitCode,
      duration_ms: r.durationMs,
      output_tail: tailOutput(r.timedOut ? `${r.output}\n[gatelane] 命令超时（${opts.timeoutSeconds}s）` : r.output, opts.tailLines),
      ...(r.timedOut ? { timed_out: true } : {}),
    });
  }
  const finishedAt = isoNow(clock());
  return {
    card: opts.card.id,
    head_sha: opts.headSha,
    branch: opts.branch,
    started_at: startedAt,
    finished_at: finishedAt,
    passed,
    commands: results,
  };
}
