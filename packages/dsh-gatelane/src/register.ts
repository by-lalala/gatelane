import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { DSH_TOOL_COMMANDS, buildToolCommand, parseEnvelope } from './mapping';

export interface CliRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  cwd?: string;
  signal?: AbortSignal;
}

/** Runs the gatelane CLI with an argument vector and resolves the raw process result. */
export type CliRunner = (argv: string[], options: RunOptions) => Promise<CliRunResult>;

/** Structural subset of `@deepseek-ai/dsh-tools`' `defineTool`; the real factory is injected in host.ts. */
export type DefineTool = (options: unknown) => unknown;

export interface RegisterContext {
  tools: { register(definition: unknown): void };
  get?(name: string): unknown;
}

export interface RegisterOptions {
  /** Command used to launch the CLI. Defaults to `gatelane` resolved through PATH. */
  cli?: string;
  /** Injectable runner (tests); defaults to spawning the real CLI. */
  run?: CliRunner;
}

export const TOOL_DESCRIPTIONS: Record<string, string> = {
  gatelane_spec_check: 'GateLane 规格检查（S001–S005）。card 为规格 id；等价于 `gatelane spec check <id> --json`。',
  gatelane_card_check: 'GateLane 任务卡 DoR/lint 检查（C001–C015）。card 为任务卡 id；等价于 `gatelane card check <id> --json`。',
  gatelane_card_list: 'GateLane 任务卡列表。可用 args 追加 `--status`、`--wave` 等过滤参数。',
  gatelane_dag_show: 'GateLane DAG 展示（波次、关键路径、并行分组）。可用 args 追加 `--format md|mermaid|dot`。',
  gatelane_dag_check: 'GateLane DAG 规则检查（D001–D008：环、冲突、共享文件、WIP、粒度、符号唯一）。',
  gatelane_dispatch: 'GateLane 派单：校验就绪/WIP/槽位/计划门/冲突，创建 worktree 与派单包并置为 in_progress。card 必填。',
  gatelane_verify: 'GateLane 验证：运行卡片 verify_commands，写入带 HEAD 的证据并输出 AC 对账表。card 必填。',
  gatelane_gate_pr: 'GateLane PR 门禁（G001–G012）：按 diff 规则判定。card 可选（缺省从分支名解析）。',
  gatelane_status: 'GateLane 终端看板：卡状态、WIP、阻塞、Gate 统计与下一步。',
  gatelane_next: 'GateLane 推荐下一张可派单的卡。可用 args 追加 `--n 3`。',
  gatelane_agent_report: 'GateLane Agent 运行态上报：card 以 --card 传入；`--state`、`--step`、`--note` 等经 args 传入。',
  gatelane_agent_list: 'GateLane 当前 Agent 与槽位列表（slots: used/total）。',
};

/** Windows command-line quoting for cmd.exe, honoring /s outer-quote stripping. */
function shellQuote(value: string): string {
  if (value === '') return '""';
  if (!/[\s&|<>^()%!]/.test(value)) return value;
  return `"${value.replace(/"/g, '\\"')}"`;
}

function isJavaScriptCli(cli: string): boolean {
  return /\.(?:[cm]?js)$/i.test(cli);
}

function runCli(cli: string, argv: string[], options: RunOptions): Promise<CliRunResult> {
  return new Promise<CliRunResult>((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    const stdio: ['ignore', 'pipe', 'pipe'] = ['ignore', 'pipe', 'pipe'];
    let child: ChildProcess;
    if (isJavaScriptCli(cli)) {
      if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
      const file = process.execPath;
      const args = [cli, ...argv];
      if (process.platform === 'win32') {
        const line = [file, ...args].map(shellQuote).join(' ');
        child = spawn('cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
          cwd: options.cwd,
          env,
          stdio,
          windowsHide: true,
          windowsVerbatimArguments: true,
        });
      } else {
        child = spawn(file, args, { cwd: options.cwd, env, stdio });
      }
    } else if (process.platform === 'win32') {
      const line = [cli, ...argv].map(shellQuote).join(' ');
      child = spawn('cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
        cwd: options.cwd,
        env,
        stdio,
        windowsHide: true,
        windowsVerbatimArguments: true,
      });
    } else {
      child = spawn(cli, argv, { cwd: options.cwd, env, stdio });
    }

    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
    });

    const onAbort = (): void => {
      try {
        child.kill();
      } catch {
        /* the process may already be gone */
      }
    };
    const signal = options.signal;
    let listener: (() => void) | undefined;
    if (signal) {
      if (signal.aborted) onAbort();
      else {
        listener = onAbort;
        signal.addEventListener('abort', listener, { once: true });
      }
    }

    child.on('error', (error) => {
      if (signal && listener) signal.removeEventListener('abort', listener);
      reject(error);
    });
    child.on('close', (code) => {
      if (signal && listener) signal.removeEventListener('abort', listener);
      resolve({ exitCode: typeof code === 'number' ? code : 1, stdout, stderr });
    });
  });
}

async function resolveWorkdir(ctx: RegisterContext, requested: string | undefined, exec: any): Promise<string | undefined> {
  if (requested) return requested;
  const service = typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined;
  const ensure = (service as { ensure?: (agent: unknown, signal?: AbortSignal) => Promise<string | undefined> } | undefined)?.ensure;
  if (typeof ensure === 'function' && exec?.agent) {
    try {
      return await ensure.call(service, exec.agent, exec.signal);
    } catch {
      /* fall back to the process cwd */
    }
  }
  return undefined;
}

function hostError(command: string, message: string, hint?: string): string {
  return JSON.stringify({
    ok: false,
    command,
    data: null,
    issues: [{ rule: 'HOST', message, ...(hint ? { hint } : {}) }],
  });
}

/** Registers one DSH tool per GateLane CLI wrapper. Returns the registered tool names. */
export function registerTools(ctx: RegisterContext, defineTool: DefineTool, options: RegisterOptions = {}): string[] {
  const cli = options.cli ?? 'gatelane';
  const run: CliRunner = options.run ?? ((argv, runOptions) => runCli(cli, argv, runOptions));
  const names = Object.keys(DSH_TOOL_COMMANDS);

  for (const toolName of names) {
    ctx.tools.register(
      defineTool({
        name: toolName,
        description: TOOL_DESCRIPTIONS[toolName] ?? `GateLane CLI：gatelane ${DSH_TOOL_COMMANDS[toolName].join(' ')} --json`,
        parameters: {
          card: {
            type: 'string',
            description: '任务卡/规格 ID（dispatch、verify、card_check、spec_check 为位置参数；gate_pr、agent_report 为 --card）',
          },
          args: {
            type: 'array',
            items: { type: 'string' },
            description: '附加 gatelane CLI 参数，原样追加在 --json 之前，例如 ["--state","working","--step","编辑代码"]',
          },
          workdir: {
            type: 'string',
            description: 'GateLane 项目根目录（含 .gatelane 的目录）；缺省使用当前会话工作区',
          },
        },
        output: {
          schema: { type: 'string' },
          render: (_args: unknown, value: string) => [{ type: 'text', text: value }],
        },
        async execute(args: { card?: string; args?: string[]; workdir?: string }, exec: any): Promise<string> {
          const argv = buildToolCommand(toolName, { card: args.card, args: args.args });
          if (!argv) return hostError(toolName, `未知工具：${toolName}`);
          const commandText = ['gatelane', ...argv].join(' ');
          const cwd = await resolveWorkdir(ctx, args.workdir, exec);
          let result: CliRunResult;
          try {
            result = await run(argv, { cwd, signal: exec?.signal });
          } catch (error: unknown) {
            const detail = error instanceof Error ? error.message : String(error);
            return hostError(
              commandText,
              `无法执行 gatelane：${detail}`,
              '请确认已安装 gatelane 并在 PATH 中，或设置环境变量 GATELANE_CLI 指向 CLI 入口（如 dist/cli.js）',
            );
          }
          const envelope = parseEnvelope(result.stdout);
          if (envelope) {
            return JSON.stringify({
              ok: envelope.ok,
              command: envelope.command ?? commandText,
              data: envelope.data ?? null,
              issues: envelope.issues ?? [],
            });
          }
          const stderr = (result.stderr || '').trim();
          const notFound = result.exitCode !== 0 && /not recognized|not found|ENOENT|不是内部或外部命令/i.test(stderr);
          return JSON.stringify({
            ok: false,
            command: commandText,
            data: { exitCode: result.exitCode, stderr: stderr.slice(0, 2000) },
            issues: [
              {
                rule: 'HOST',
                message: notFound
                  ? '无法执行 gatelane：命令未找到'
                  : `gatelane 输出不是合法 JSON（exit ${result.exitCode}）`,
                hint: notFound
                  ? '请确认已安装 gatelane 并在 PATH 中，或设置环境变量 GATELANE_CLI 指向 CLI 入口（如 dist/cli.js）'
                  : '请确认 workdir 指向 GateLane 项目根目录（含 .gatelane），并查看 stderr',
              },
            ],
          });
        },
      }),
    );
  }
  return names;
}
