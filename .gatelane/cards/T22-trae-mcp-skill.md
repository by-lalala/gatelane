---
id: T22
title: TRAE 兼容包：MCP Server + Skill
type: feature
status: backlog
risk: low
size: M
depends_on: [T13, T14, T19]
write_scope:
  - packages/trae-mcp/**
  - examples/skills/gatelane/SKILL.md
  - tests/unit/trae-mcp/**
read_only:
  - AGENTS.md
  - docs/GateLane-开发文档.md
  - src/board/api/types.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "MCP Server 暴露只读工具 gatelane_status、gatelane_next、gatelane_gate_report、gatelane_board_url，各自调用对应 gatelane --json 命令并返回结构化结果"
    verify: "cmd:0"
  - id: AC2
    text: "工具处理器单元测试使用 mock 命令输出，断言参数透传、结果解析与 gatelane 缺失时的错误对象"
    verify: "cmd:0"
  - id: AC3
    text: "四个工具均不写仓库文件、不改变卡片状态，代码中不存在写操作调用"
    verify: "cmd:0"
  - id: AC4
    text: "gatelane_board_url 优先读取 runtime/board.lock 的端口，缺失时回退配置 board.port，返回 http://127.0.0.1:<port> 与是否存活的提示"
    verify: "cmd:0"
  - id: AC5
    text: "examples/skills/gatelane/SKILL.md 含 8.4 的规格、拆卡、执行、收尾四步与禁止事项清单"
    verify: "cmd:0"
  - id: AC6
    text: "在 TRAE 中加载 Skill 与 MCP 后，可查询当前状态与下一步推荐，并拿到能在浏览器打开的看板 URL"
    verify: "manual"
verify_commands:
  - pnpm test -- tests/unit/trae-mcp
  - pnpm build
estimated_files: 6
out_of_scope:
  - 不提供写工具，不在聊天内做 React Flow 级别 DAG 编辑
  - 不开发 VS Code 扩展
  - 不把 MCP SDK 引入核心运行时依赖
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 8.4、15.8 的 TRAE 兼容路径：Skill + MCP Server 只读包装，重交互交给本地看板页面。

- `packages/trae-mcp/` 独立 package（自己的 package.json 与 tsconfig）；入口注册四个只读工具，每个工具通过注入的命令执行器调用 `gatelane <cmd> --json`。
- `examples/skills/gatelane/SKILL.md`：按 8.4 骨架书写，补充何时调用哪个 MCP 工具、何时提示用户打开看板 URL。
- 单元测试位于 `tests/unit/trae-mcp/`，用 mock 执行器覆盖成功、非零退出码、JSON 解析失败、gatelane 不存在四类路径。

## 边界与失败路径

- 只读工具集合固定为四个，不新增任何写工具或任意命令透传工具。
- 命令返回非 JSON 时把 stdout 摘要与退出码放进错误对象，不抛未捕获异常。
- `board.lock` 中的 pid 已退出时仍返回 URL 但标记 `running: false` 并提示先执行 `gatelane board`。
- 本卡不依赖 TRAE 私有 SDK 进入根依赖；与宿主联调由 AC6 人工确认。
