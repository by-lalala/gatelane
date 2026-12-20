# TRAE 安装说明（gatelane MCP + Skill）

本目录提供 GateLane 在 TRAE 里的只读 MCP Server（stdio）与 Skill。

## 1. 构建前置

在仓库根执行（让 MCP 能调用 CLI 与读取看板产物）：

```bash
pnpm install && pnpm build
```

如需在终端直接敲 `gatelane`：`npm i -g .`（本机已全局安装一次）。

## 2. 注册 MCP（项目级）

在要使用 GateLane 的仓库根创建 `.trae/mcp.json`：

```json
{
  "mcpServers": {
    "gatelane": {
      "command": "node",
      "args": ["C:/Users/stuart/gatelane/packages/trae-mcp/server.mjs"],
      "env": {
        "GATELANE_ROOT": "C:/你的仓库路径"
      }
    }
  }
}
```

说明：

- `GATELANE_ROOT` 省略时默认取 TRAE 启动 MCP 进程的工作目录（通常是当前打开的工作区）。
- `GATELANE_BIN` 可选，默认使用本仓库的 `dist/cli.js`。
- 保存后在 TRAE 的 MCP 面板确认 `gatelane` 已连接（4 个只读工具）。

## 3. 安装 Skill（用户级）

把 `examples/skills/gatelane/SKILL.md` 复制到 `C:\Users\stuart\.trae-cn\skills\gatelane\SKILL.md`，
并在 `C:\Users\stuart\.trae-cn\skill-config.json` 的 `managedSkills` 里加上 `"gatelane": "user_upload"`。
重启/新开一个会话后，在 Skills 列表里应能看到 `gatelane`。

## 4. 工具与 Skill 的分工

- MCP 工具（只读）：`gatelane_status` / `gatelane_next` / `gatelane_gate_report` / `gatelane_board_url`
- Skill `gatelane`：规格 → 拆卡 → 执行 → 收尾的流程约束，禁止跳过 gate、禁止手改规格与证据
- 需要看板操作（DAG 拖拽、看 Agents）时：在终端执行 `gatelane board`，打开 `gatelane_board_url` 返回的地址

## 5. 本机冒烟测试

```bash
node scripts/smoke-mcp.mjs
```
