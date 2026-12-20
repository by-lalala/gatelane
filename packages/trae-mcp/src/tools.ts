/** The four read-only tools exposed to TRAE. No write tools, no arbitrary command passthrough. */
export const READ_ONLY_TOOLS = ['gatelane_status', 'gatelane_next', 'gatelane_gate_report', 'gatelane_board_url'] as const;

export type ReadOnlyTool = (typeof READ_ONLY_TOOLS)[number];

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CommandExecutor = (args: string[]) => Promise<CliResult>;

export interface GateReportSummary {
  card: string;
  passed: boolean;
  head: string;
  generatedAt: string;
  violations: { rule: string; level: string; message: string; waived?: boolean }[];
}

export interface TraeToolIO {
  exec: CommandExecutor;
  /** Latest gate report json for a card (from generated/gate/<card>-*.json), or null. */
  readLatestGateReport: (card: string) => GateReportSummary | null;
  readBoardLock: () => { pid?: number; port?: number } | null;
  isPidAlive: (pid: number) => boolean;
  configPort: number;
  host?: string;
}

export interface ToolResult {
  ok: boolean;
  tool: ReadOnlyTool;
  data?: unknown;
  issues?: unknown[];
  error?: string;
}

function parseEnvelope(stdout: string): { ok?: boolean; data?: unknown; issues?: unknown[] } | null {
  try {
    const o = JSON.parse(stdout);
    if (!o || typeof o !== 'object' || typeof o.ok !== 'boolean') return null;
    return o;
  } catch {
    return null;
  }
}

async function runReadOnly(tool: ReadOnlyTool, args: string[], io: TraeToolIO): Promise<ToolResult> {
  try {
    const res = await io.exec(args);
    const env = parseEnvelope(res.stdout);
    if (!env) {
      const detail = (res.stderr || res.stdout || '').trim().slice(0, 200);
      return { ok: false, tool, error: `gatelane 输出不是合法 JSON（exit ${res.exitCode}）：${detail || '无输出'}` };
    }
    return { ok: !!env.ok, tool, data: env.data ?? null, issues: env.issues ?? [] };
  } catch (e: any) {
    return { ok: false, tool, error: `无法执行 gatelane：${e?.message ?? String(e)}（请确认已安装并在 PATH 中）` };
  }
}

export async function callTool(
  tool: string,
  params: { card?: string; n?: number } = {},
  io: TraeToolIO,
): Promise<ToolResult> {
  if (!(READ_ONLY_TOOLS as readonly string[]).includes(tool)) {
    return { ok: false, tool: tool as ReadOnlyTool, error: `工具不存在或不是只读工具：${tool}` };
  }
  const t = tool as ReadOnlyTool;
  switch (t) {
    case 'gatelane_status':
      return runReadOnly(t, ['status', '--json'], io);
    case 'gatelane_next': {
      const args = ['next', '--json'];
      if (typeof params.n === 'number' && params.n > 0) args.push('--n', String(params.n));
      return runReadOnly(t, args, io);
    }
    case 'gatelane_gate_report': {
      if (!params.card) return { ok: false, tool: t, error: '缺少参数 card' };
      const report = io.readLatestGateReport(params.card);
      if (!report) {
        return { ok: false, tool: t, error: `卡片 ${params.card} 暂无 gate 报告（先在本地运行 gatelane gate pr --card ${params.card}）` };
      }
      return { ok: true, tool: t, data: report };
    }
    case 'gatelane_board_url': {
      const lock = io.readBoardLock();
      const host = io.host ?? '127.0.0.1';
      if (lock && typeof lock.port === 'number') {
        const running = typeof lock.pid === 'number' ? io.isPidAlive(lock.pid) : true;
        return {
          ok: true,
          tool: t,
          data: {
            url: `http://${host}:${lock.port}`,
            port: lock.port,
            running,
            source: 'lock',
            ...(running ? {} : { hint: '看板进程未在运行，请先执行 gatelane board' }),
          },
        };
      }
      return {
        ok: true,
        tool: t,
        data: {
          url: `http://${host}:${io.configPort}`,
          port: io.configPort,
          running: false,
          source: 'config',
          hint: '未找到 runtime/board.lock，请先执行 gatelane board',
        },
      };
    }
    default:
      return { ok: false, tool: t, error: `未实现工具：${tool}` };
  }
}
