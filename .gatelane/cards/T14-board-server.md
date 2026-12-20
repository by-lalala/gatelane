---
id: T14
title: 看板服务：core/board + board/server + gatelane board
type: feature
status: backlog
risk: high
size: L
depends_on: [T6, T7, T8, T11]
write_scope:
  - src/core/board/**
  - src/board/**
  - src/cli/commands/board.ts
  - tests/unit/board/**
  - tests/integration/board.test.ts
read_only:
  - src/core/dag/build.ts
  - src/core/agents/status.ts
  - src/core/card/parse.ts
  - src/adapters/fs/frontmatter.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "GET /api/snapshot 返回 BoardSnapshot：seq、generatedAt、project、counts（workingAgents、wip、blocked、byStatus）、cards（含 wave、critical、locked、cardHash）、agents、dag（waves、criticalPath、conflicts、issues）与最近 50 条事件摘要"
    verify: "cmd:0"
  - id: AC2
    text: "POST /api/dag/validate 不落盘并返回 waves、criticalPath、conflicts、issues、added、removed；成环或同层冲突时 ok 为 false 且给出规则 ID 与路径"
    verify: "cmd:0"
  - id: AC3
    text: "PUT /api/dag 校验 baseHashes，不一致返回 409 且不写任何文件；编辑锁定卡返回 403；候选图有 error 返回 422；合法保存只改对应卡 depends_on，注释与正文逐字节保留，追加 dag_edited 事件并返回新快照"
    verify: "cmd:0"
  - id: AC4
    text: "PUT /api/dag/layout 只写 generated/board/layout.yaml，不修改卡片、不写事件、不要求 baseHashes"
    verify: "cmd:0"
  - id: AC5
    text: "安全中间件对非回环 Host、缺少 X-Gatelane-Board 头、非 JSON Content-Type、跨源 Origin 的写请求返回 403，响应不含 Access-Control-Allow-Origin；非回环 --host 拒绝启动且退出码 2"
    verify: "cmd:0"
  - id: AC6
    text: "文件变更经防抖后通过 /api/stream 推送 snapshot 事件，seq 递增；TTL 复判使 Agent 由 working 变 stale 时推送新快照；端口被占用时尝试后续端口最多 10 次；已有存活 board 实例时 board.lock 复用或按提示报错"
    verify: "cmd:0"
  - id: AC7
    text: "200 张卡与 50 个 Agent 的快照生成不超过 100ms，board 冷启动不超过 1s"
    verify: "manual"
verify_commands:
  - pnpm test -- tests/unit/board tests/integration/board.test.ts
  - pnpm typecheck
  - pnpm build
estimated_files: 13
out_of_scope:
  - 不实现前端页面与 React 组件（属于 T15）
  - 不提供状态修改、审批、合并或通用写文件接口
  - 不做远程访问、鉴权、多用户与 CORS
reviewer: stuart
plan:
  required: true
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 6.9、15.1–15.5。看板是唯一从 UI 修改仓库事实的入口，必须与 CLI 共用同一套判定并保证不把图改坏。

- `core/board/snapshot.ts`：纯函数聚合 `BoardSnapshot`（15.3 结构），`cardHash` 为卡片文件内容 SHA-256，`locked` 为状态在 in_progress 及之后或已归档。
- `core/board/dagEdit.ts`：`validateDraft(deps)` 叠加草稿边调用 `core/dag/build`；`saveDraft(baseHashes, deps, rawCards)` 先哈希比对 → 锁定校验 → 候选图校验 → 仅改 frontmatter `depends_on` → 失败回滚内存原文。
- `core/board/layout.ts`：`generated/board/layout.yaml` 读写（version、viewport、positions）。
- `board/server/`：`server.ts`（内置 http、端口 +10 重试、board.lock）、`routes.ts`（15.4 接口表：GET /api/snapshot、GET /api/stream、GET /api/cards/:id、POST /api/dag/validate、PUT /api/dag、PUT /api/dag/layout）、`sse.ts`、`watcher.ts`（监听 `.gatelane/{cards,specs,plans,evidence,runtime,metrics}`，防抖 `snapshot_debounce_ms`，5s TTL 复判仅变化时广播）、`security.ts`（Host/Origin/自定义头/Content-Type 校验，无 CORS）、`static.ts`（只服务 `dist/board-web/`）。
- 单队列 Promise 互斥：所有写操作串行；`GET /api/cards/:id` 返回卡片正文、校验问题、证据摘要（不含 verify.json 全文与敏感日志）。
- `cli/commands/board.ts`：`board [--port] [--host] [--no-open]`，自动打开浏览器可配置关闭。

## 边界与失败路径

- 状态码语义按 15.4：400 schema 错误、403 安全或锁定、404 卡不存在、409 乐观锁、422 候选图 error、500 写失败（已尽力回滚）。
- 同一卡多个 runtime 文件时取心跳最新并附 warning；不存在的卡不会出现在快照。
- 静态目录缺失时给出构建提示（`pnpm --dir web build`）并退出码 2，不抛出堆栈。
- 快照与 SSE 推送不含密钥与 `verify.json` 输出全文。
