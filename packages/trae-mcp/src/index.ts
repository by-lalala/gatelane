import { READ_ONLY_TOOLS, callTool, type CommandExecutor, type GateReportSummary, type ToolResult, type TraeToolIO } from './tools';

export { READ_ONLY_TOOLS, callTool };
export type { CommandExecutor, GateReportSummary, ToolResult, TraeToolIO };

export interface TraeMcpServerDescriptor {
  name: 'gatelane';
  version: string;
  tools: { name: string; description: string }[];
  callTool: typeof callTool;
  io: TraeToolIO;
}

const TOOL_DOCS: Record<string, string> = {
  gatelane_status: '查看 GateLane 全局状态（卡分组、WIP、阻塞、Gate 统计、下一步）— 只读',
  gatelane_next: '推荐下一张可派单的卡（按波次 → 关键路径 → ID）— 只读',
  gatelane_gate_report: '读取某张卡最近一次 gate 报告摘要（需要参数 card）— 只读',
  gatelane_board_url: '返回本地看板 URL（优先取 runtime/board.lock 端口，缺失时回退配置）— 只读',
};

/** Build the MCP server descriptor consumed by a thin host entrypoint (no MCP SDK dependency here). */
export function createGatelaneTraeServer(io: TraeToolIO): TraeMcpServerDescriptor {
  return {
    name: 'gatelane',
    version: '0.1.0',
    tools: READ_ONLY_TOOLS.map((name) => ({ name, description: TOOL_DOCS[name] })),
    callTool: (tool, params = {}) => callTool(tool, params, io),
    io,
  };
}
