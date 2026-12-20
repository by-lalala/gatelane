---
id: T16
title: AgentFlow：模板校验（F001–F012）与运行推进
type: feature
status: backlog
risk: medium
size: L
depends_on: [T3, T11, T13, T15]
write_scope:
  - src/core/flow/**
  - src/cli/commands/flow.ts
  - src/core/dispatch/**
  - src/cli/commands/dispatch.ts
  - src/core/board/snapshot.ts
  - web/src/components/CardDrawer.tsx
  - web/src/views/AgentsView.tsx
  - tests/unit/flow/**
  - tests/integration/flow.test.ts
read_only:
  - templates/flows/feature-standard.yaml
  - templates/flows/bugfix-standard.yaml
  - src/core/model/flow.ts
  - src/core/model/event.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "flow check 对 templates/flows 两个内置模板通过；缺 verify、gate 或 human 节点报 F010 error 且退出码 1"
    verify: "cmd:0"
  - id: AC2
    text: "on_fail 缺 max_attempts 报 F006，仅由 next 与 on_pass 成环报 F005，存在不可达或死路步骤报 F004，prompt 越界报 F008，command 非白名单报 F009，actor 与 action 不匹配报 F007"
    verify: "cmd:0"
  - id: AC3
    text: "flow start 为 planned 或 in_progress 的卡写 runtime/flows/<card>.json 并进入入口步骤，写 flow_step started 事件；同一卡已有活跃 flow 时重复 start 被拒绝且退出码 1"
    verify: "cmd:0"
  - id: AC4
    text: "flow advance --fail 按 on_fail 回退并累计 attempt，达到 max_attempts 后 status 为 escalated 且不再自动循环，人工 --pass 可继续或 flow abort 中止并写 aborted 记录"
    verify: "cmd:0"
  - id: AC5
    text: "运行实例保存启动时 flowHash，模板随后修改不影响进行中的实例；require_approval 步骤在 plan_approved 事件出现前拒绝 --pass"
    verify: "cmd:0"
  - id: AC6
    text: "dispatch 匹配 trigger 为 on_dispatch 的模板时自动启动 flow，命中多个模板时报错要求 --flow，零命中不启动；匹配到的模板 check 有 error 时阻断 dispatch"
    verify: "cmd:0"
  - id: AC7
    text: "快照卡片对象包含可选 flow 字段（id、step、attempt、max、status），卡片抽屉与 Agents 面板展示步骤进度，DAG 视图仍只画卡与依赖"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/flow tests/integration/flow.test.ts
  - pnpm typecheck
  - pnpm build
  - pnpm --dir web build
estimated_files: 10
out_of_scope:
  - 不做可视化 Flow 编辑器与自定义表达式
  - 不允许 flow 建卡、改 depends_on、改 write_scope 或直接改卡片状态
  - 不实现定时或云端触发
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 15.9、5.17。Flow 只管卡内步骤（谁做、交付物、回退上限、人工确认），与任务 DAG 正交；权重是增强项，不改变既有门禁与状态机。

- `core/flow/templates.ts`：读取 `.gatelane/flows/*.yaml`，`when` 匹配（显式 `--flow` 优先，否则按 cardType 与 risk；多命中报错，零命中不启动）。
- `core/flow/check.ts`：F001 严格 schema（`additionalProperties: false`、steps 1–20）、F002 id 与文件名一致且全局唯一、F003 entry 与步骤 id、F004 可达与死路、F005 next/on_pass 无环、F006 on_fail 上界与 else、F007 actor×action 矩阵、F008 prompt 路径、F009 命令与事件白名单及元字符、F010 强制门禁节点、F011 高风险人工确认、F012 建议项 warn；`dispatch` 与 `flow start` 复用同一函数。
- `core/flow/run.ts`：运行态读写、`run_agent` / `run_command` / `wait_for` 推进、attempt、escalate、abort、`flow_step` 事件（status 枚举：started/passed/failed/waiting/escalated/completed/aborted）；`run_command` 在卡对应 worktree 内执行白名单命令。
- `cli/commands/flow.ts`：`list` / `check` / `start` / `status` / `advance --pass|--fail [--note] [--by]` / `abort --reason`。

## 边界与失败路径

- `wait_for` 监听 events.jsonl 中匹配事件，不满足 `expect` 的忽略；`plan_approved`、`review_recorded`、`card_status`、`ac_confirmed` 为合法事件。
- `flow abort` 不改卡片状态与槽位占用；`escalated` 状态保留现场且 blockage 提示给出下一步命令。
- 模板目录不存在时 `flow list` 输出空列表与初始化提示，退出码 0。
- 修改 `web/` 文件仅限 flow 进度展示与快照可选字段，不触碰草稿与 DAG 编辑逻辑。
