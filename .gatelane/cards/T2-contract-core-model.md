---
id: T2
title: 核心契约：数据模型、配置 Schema 与规则注册表
type: contract
status: backlog
risk: high
size: L
depends_on: [T1]
write_scope:
  - src/core/model/**
  - src/core/config/**
  - src/core/rules/registry.ts
  - src/core/rules/text.ts
  - tests/unit/contract/**
  - tests/fixtures/config/**
read_only:
  - src/shared/errors.ts
  - src/shared/exitCodes.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "配置 schema 接受附录 A 完整示例并补齐默认值，未知字段给出字段路径错误"
    verify: "cmd:0"
  - id: AC2
    text: "非法配置的解析结果为带字段路径的问题列表且不抛异常"
    verify: "cmd:0"
  - id: AC3
    text: "导出 Card、Spec、Plan、DagModel、GateReport、AgentRuntime、DagEditRequest、DagEditResult 等类型且 pnpm typecheck 通过"
    verify: "cmd:1"
  - id: AC4
    text: "规则注册表可按 scope 注册与查询规则；主观词匹配函数对配置词表中的词命中、对「返回 403」不命中"
    verify: "cmd:0"
  - id: AC5
    text: "主观词表默认值与附录 A 一致，并可由 spec.vague_words 覆盖"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/contract
  - pnpm typecheck
estimated_files: 12
out_of_scope:
  - 不实现任何具体规则的 check 函数（由 S/C/D/G 各卡实现）
  - 不做配置文件读取（由 cli 层读取后传入原始文本）
  - 不改 shared 与 adapters 目录
reviewer: stuart
plan:
  required: true
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 4.2–4.8、6.2、10.2、附录 A。这是全仓库共享的契约卡，后续所有卡都从此导入类型、配置与规则接口；任何字段变更必须先改本卡并重新评审。

- `src/core/model/`：`card.ts`、`spec.ts`、`plan.ts`、`dag.ts`、`evidence.ts`、`gate.ts`、`event.ts`、`agent.ts`、`flow.ts`、`board.ts`，字段与命名对齐 10.2，frontmatter 的 snake_case 到内部 camelCase 的映射在此定义。
- `src/core/config/`：`schema.ts`（zod，含全部默认值：wip 3/3、`plan.mode: first-and-risk`、dag 权重 S1/M2/L3、`align.max_size_gap: 1`、`align.max_file_ratio: 3`、gate 各规则级别、`agents.max_total: 3`、`board.port: 4173`、`board.heartbeat_ttl_seconds: 120`、`board.snapshot_debounce_ms: 150` 等）；`load.ts` 纯函数 `parseConfig(rawText)` 返回 `{ ok, config, issues }`，错误带字段路径与修复提示。
- `src/core/rules/registry.ts`：`Rule`、`RuleContext`、`RuleFinding` 接口与注册表（注册、按 scope 查询、确定性排序）。
- `src/core/rules/text.ts`：主观词匹配、占位符判定、`< 20 字` 字数判断等文本检查纯函数。
- `tests/unit/contract/` 与 `tests/fixtures/config/`：附录 A 示例、缺字段、类型错误、未知字段等夹具。

## 边界与失败路径

- 配置校验走 zod 的 issue 列表并转换为 `RuleFinding`（rule 用 `CONFIG`），绝不抛出。
- `additionalProperties: false` 对 `flow` 模板由 T16 复用本卡方式，不在本卡实现。
- 事件类型枚举完整列出基线 4.7 全部事件名，含 `agent_activity`、`dag_edited`、`flow_step`。
