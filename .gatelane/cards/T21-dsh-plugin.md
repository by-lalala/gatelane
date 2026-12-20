---
id: T21
title: dsh 适配插件 dsh-gatelane
type: feature
status: backlog
risk: medium
size: M
depends_on: [T14, T15, T19]
write_scope:
  - packages/dsh-gatelane/**
  - tests/unit/dsh-adapter/**
read_only:
  - AGENTS.md
  - docs/GateLane-开发文档.md
  - src/board/api/types.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "工具插件把 spec、card、dag、dispatch、verify、gate、status、next、agent report 封装为宿主工具，内部 spawn gatelane 命令加 --json 并解析统一外壳"
    verify: "cmd:0"
  - id: AC2
    text: "生命周期映射把宿主 Agent 开始、工具调用、结束事件转换为 agent report 参数，状态依次对应 claimed、working、verifying、exited，映射函数有单元测试"
    verify: "cmd:0"
  - id: AC3
    text: "调度对接在启动 Agent 前调用 gatelane agent list --json 读取 slots，used 大于等于 total 时拒绝启动并返回原因"
    verify: "cmd:0"
  - id: AC4
    text: "插件目录不把 dsh 与 Cordis 依赖写入根 package.json，根 pnpm build 与 pnpm typecheck 通过"
    verify: "cmd:1"
  - id: AC5
    text: "UI 插件读取 board.lock 或配置端口生成看板 URL，同一仓库同时只复用已有 board 实例"
    verify: "cmd:0"
  - id: AC6
    text: "插件在 dsh 运行时中加载，工具调用返回 gatelane --json 结果，UI 面板可打开本地看板"
    verify: "manual"
verify_commands:
  - pnpm test -- tests/unit/dsh-adapter
  - pnpm build
estimated_files: 6
out_of_scope:
  - 不修改核心包与 CLI 行为，不重写任何规则
  - 不复刻看板前端，只嵌入本地看板 URL 或复用 dist/board-web
  - 不开发 Cordis 内核或宿主运行时本身
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 15.8。dsh 适配优先但不进核心：`packages/dsh-gatelane` 只是薄包装，所有事实仍来自 `.gatelane/` 与 `gatelane --json`。

- `packages/dsh-gatelane/` 独立 package（自己的 package.json 与 tsconfig），导出工具定义、生命周期 hook、UI 面板注册与调度守卫四部分。
- 可测试的纯函数（事件到 state 映射、命令构造、槽位判断）放在 `src/mapping.ts` 供 `tests/unit/dsh-adapter` 单测；宿主 SDK 调用隔离在薄适配文件。
- 槽位上限以 `gatelane agent list --json` 的 `slots` 为准，不在插件内另存计数。
- UI 面板指向 `http://127.0.0.1:<port>`，端口优先取 `runtime/board.lock`，其次配置 `board.port`。

## 边界与失败路径

- 宿主事件缺字段时映射跳过并记录警告，不抛出导致宿主循环中断。
- `gatelane` 可执行文件路径可配置，默认从 PATH 查找；找不到时工具返回包含安装提示的错误对象。
- 所有工具输出遵循 `{ ok, command, data, issues }` 外壳，宿主插件不二次包装破坏字段。
- 本卡不承诺在未安装 dsh 的环境中自动联调；AC6 需人工在 dsh 中确认。
