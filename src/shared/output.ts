import type { Command } from 'commander';

export interface CliEnvelope<T = unknown> {
  ok: boolean;
  command: string;
  data: T;
  issues: unknown[];
}

export interface EmitPayload {
  ok: boolean;
  data?: unknown;
  issues?: unknown[];
  human?: string;
  exitCode?: number;
}

/** Print command output respecting --json, set process.exitCode. */
export function emit(cmd: Command, command: string, payload: EmitPayload): void {
  const g = cmd.optsWithGlobals() as { json?: boolean };
  const code = payload.exitCode ?? (payload.ok ? 0 : 1);
  if (g.json) {
    const env: CliEnvelope = {
      ok: payload.ok,
      command,
      data: payload.data ?? null,
      issues: payload.issues ?? [],
    };
    process.stdout.write(JSON.stringify(env, null, 2) + '\n');
  } else if (payload.human) {
    process.stdout.write(payload.human.endsWith('\n') ? payload.human : payload.human + '\n');
  }
  process.exitCode = code;
}

export function isJsonMode(cmd: Command): boolean {
  return !!(cmd.optsWithGlobals() as { json?: boolean }).json;
}
