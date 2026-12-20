import { Command, CommanderError } from 'commander';
import { setColorEnabled, detectColor } from '../shared/logger';
import { GatelaneError } from '../shared/errors';
import { exitCodeForError } from '../shared/exitCodes';
import { registerInit } from './commands/init';
import { registerSpec } from './commands/spec';
import { registerCard } from './commands/card';
import { registerPlan } from './commands/plan';
import { registerDag } from './commands/dag';
import { registerDispatch } from './commands/dispatch';
import { registerVerify } from './commands/verify';
import { registerGate } from './commands/gate';
import { registerReview } from './commands/review';
import { registerStatus } from './commands/status';
import { registerArchive } from './commands/archive';
import { registerMetrics } from './commands/metrics';
import { registerRetro } from './commands/retro';
import { registerAgent } from './commands/agent';
import { registerBoard } from './commands/board';
import { registerFlow } from './commands/flow';
import { registerHooks } from './commands/hooks';
import { registerCi } from './commands/ci';
import { registerPrompts } from './commands/prompts';
import { registerRequirement } from './commands/requirement';
import { registerBug } from './commands/bug';

export function buildProgram(): Command {
  const program = new Command();
  program
    .name('gatelane')
    .description('GateLane（闸道）— Guardrails and lanes for multi-agent development.')
    .version('0.1.0')
    .option('--json', '机器可读输出（stdout 仅一个 JSON 对象）')
    .option('--no-color', '禁用 ANSI 颜色')
    .option('-v, --verbose', '输出详细日志')
    .exitOverride();

  registerInit(program);
  registerSpec(program);
  registerCard(program);
  registerPlan(program);
  registerDag(program);
  registerDispatch(program);
  registerVerify(program);
  registerGate(program);
  registerReview(program);
  registerStatus(program);
  registerArchive(program);
  registerMetrics(program);
  registerRetro(program);
  registerAgent(program);
  registerBoard(program);
  registerFlow(program);
  registerHooks(program);
  registerCi(program);
  registerPrompts(program);
  registerRequirement(program);
  registerBug(program);

  program.hook('preAction', (_thisCommand, actionCommand) => {
    const g = actionCommand.optsWithGlobals() as { color?: boolean };
    setColorEnabled(g.color !== false && detectColor());
  });

  return program;
}

async function main(): Promise<void> {
  const program = buildProgram();
  await program.parseAsync(process.argv);
}

function isJsonArgv(): boolean {
  return process.argv.includes('--json');
}

function commandLabelFromArgv(): string {
  const parts = process.argv.slice(2).filter((t) => !t.startsWith('-'));
  return parts.slice(0, 2).join(' ');
}

function writeJsonError(code: string, message: string, hint?: string): void {
  const issues = [{ rule: code, level: 'error', message, ...(hint ? { hint } : {}) }];
  process.stdout.write(JSON.stringify({ ok: false, command: commandLabelFromArgv(), data: null, issues }, null, 2) + '\n');
}

main().catch((err: any) => {
  if (err instanceof GatelaneError) {
    if (isJsonArgv()) {
      writeJsonError(err.code, err.message, err.hint);
    } else {
      process.stderr.write(`✗ ${err.message}\n`);
      if (err.hint) process.stderr.write(`  → ${err.hint}\n`);
    }
    process.exitCode = exitCodeForError(err.code);
    return;
  }
  if (err instanceof CommanderError || String(err?.code ?? '').startsWith('commander.')) {
    const code = String(err?.code ?? '');
    if (code === 'commander.helpDisplayed' || code === 'commander.version' || code === 'commander.help') {
      process.exitCode = 0;
    } else {
      if (isJsonArgv()) writeJsonError('USAGE', err?.message ?? '用法错误');
      process.exitCode = 2;
    }
    return;
  }
  process.stderr.write(`✗ 内部错误：${err?.stack ?? String(err)}\n`);
  process.stderr.write('  请把上面的堆栈与复现步骤提交为 issue。\n');
  process.exitCode = 3;
});
