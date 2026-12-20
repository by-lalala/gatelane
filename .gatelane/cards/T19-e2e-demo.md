---
id: T19
title: e2e 全流程脚本与 demo.sh
type: integration
status: backlog
risk: medium
size: M
depends_on: [T13, T15, T16, T17, T18]
write_scope:
  - examples/order-service/demo.sh
  - tests/e2e/**
read_only:
  - docs/GateLane-开发文档.md
  - examples/order-service/**
contract_refs: []
acceptance:
  - id: AC1
    text: "bash examples/order-service/demo.sh 一条命令完成 12.5 的 1–9 步并退出码 0，不依赖真实 Agent 与浏览器交互"
    verify: "cmd:0"
  - id: AC2
    text: "demo 展示门禁拦截：越界文件报 G001、删除测试报 G002、console.log 报 G006，退出码 1；修复后 verify 与 gate 全绿"
    verify: "cmd:0"
  - id: AC3
    text: "demo 通过 API 模拟 DAG 编辑器：成环或同层冲突的边返回 422 不落盘，合法边保存后 depends_on 回写且出现 dag_edited 事件"
    verify: "cmd:0"
  - id: AC4
    text: "demo 结束后存在 arch-0001/SUMMARY.md、retro 复盘文件与 generated/gate 报告，且重复运行不污染仓库工作区"
    verify: "cmd:1"
  - id: AC5
    text: "tests/e2e 在夹具仓库的临时副本中跑通 7.3 全流程，断言各步退出码与关键产物，不修改仓库内 examples 原文件"
    verify: "cmd:1"
verify_commands:
  - bash examples/order-service/demo.sh
  - pnpm test -- tests/e2e
  - pnpm typecheck
estimated_files: 5
out_of_scope:
  - 不录制演示 GIF 或视频
  - 不依赖 Playwright 做真实浏览器拖拽（UI 拖拽用 API 调用模拟）
  - 不发布 npm 包
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 12.1、12.5。demo 与 e2e 是同一套剧本的两种载体：demo 给面试与 README 用，e2e 给 CI 用。

- `examples/order-service/demo.sh`：把夹具复制到临时目录并 `git init`，依次执行 init、card import、card check、dag show、dispatch T2/T3、后台 board + `agent report` / `agent watch` 模拟两个 Worker、API 模拟 DAG 拖拽、模拟 Worker 违规、gate 拦截、修复、review/move、archive、metrics、retro；每步打印标题行。
- `tests/e2e/`：TypeScript 测试驱动同一剧本，直接调用构建后的 `dist/cli.js` 与 board HTTP API，临时目录用后清理；兼容 Windows（通过 `execa` 直接调用 node 而非依赖 bash）。
- 仅使用 `examples/order-service` 与临时目录，不向主仓库写数据。

## 边界与失败路径

- demo 任一步退出码非预期即 `set -e` 中止并打印当前步骤；结束时清理后台 board 进程。
- 端口冲突时读取 board 实际输出端口；Windows 下通过 Git for Windows 的 bash 运行。
- 临时目录位于系统临时目录；重复运行不残留 worktree 与分支。
- 剧本中所有断言只依赖退出码与生成文件，不解析带颜色的终端文本。
