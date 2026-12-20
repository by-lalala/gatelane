---
id: F3
title: 接入缺陷 CLI、Board API、导出与驾驶舱后端聚合
type: feature
status: backlog
risk: medium
size: M
depends_on: [ F2 ]
write_scope:
  - src/cli/commands/bug.ts
  - src/cli/index.ts
  - src/board/server/**
  - src/adapters/export/service.ts
  - src/core/export/markdown.ts
  - src/adapters/cockpit/service.ts
  - src/core/metrics/daily.ts
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "gatelane bug 子命令支持 JSON 输出与 0 1 2 3 退出码"
    verify: "cmd:1"
  - id: AC2
    text: "Board API 覆盖缺陷列表、详情、状态动作、DDL 与分支路由"
    verify: "cmd:1"
  - id: AC3
    text: "工作台与驾驶舱聚合返回缺陷统计与每日缺陷计数"
    verify: "cmd:1"
verify_commands:
  - "pnpm typecheck"
  - "pnpm vitest run tests/integration/bug.test.ts tests/unit/metrics/daily.test.ts"
estimated_files: 9
out_of_scope:
  - "不实现缺陷 DAG 可视化编辑器"
  - "不实现 AI 复现辅助按钮"
reviewer: null
requirement: req-0003
---

## 目标与背景

把缺陷服务能力暴露给 CLI 与本地看板 API，并接入导出、每日指标与驾驶舱聚合。

## 实现要点

- `gatelane bug` 全套命令注册到 CLI 入口，支持 `--json`。
- `/api/bugs` 路由接入统一 JSON 外壳、安全校验、写队列与项目广播。
- 工作台导出、项目导出附带缺陷记录；`/api/bugs/:id/export` 下载缺陷与关联卡清单。
- `/api/workspace` 与 `/api/cockpit` 增加缺陷统计与每日缺陷事件计数。

## 边界与失败路径

- 校验失败返回 422 与 issues；不存在返回 404；未知操作返回 400。

## 验证方式

运行 `pnpm typecheck` 与 `pnpm vitest run tests/integration/bug.test.ts tests/unit/metrics/daily.test.ts`。
