---
id: T5
title: 规格模块 spec 与 S001–S005
type: feature
status: backlog
risk: medium
size: M
depends_on: [T2, T3]
write_scope:
  - src/core/spec/**
  - src/core/rules/spec/**
  - src/cli/commands/spec.ts
  - tests/unit/spec/**
  - tests/integration/spec.test.ts
read_only:
  - src/core/model/spec.ts
  - src/core/rules/registry.ts
  - src/core/rules/text.ts
  - templates/spec.md
contract_refs: []
acceptance:
  - id: AC1
    text: "spec new 按模板创建 draft 规格，带 --from 时把粗需求放入第 1 节并保留待补充占位"
    verify: "cmd:0"
  - id: AC2
    text: "S001–S005 各有命中与通过用例：缺章节与待确认问题非空报 error，占位章节报 warn，验收标准含词表主观词时报 S004"
    verify: "cmd:0"
  - id: AC3
    text: "spec check 有 error 时退出码 1，spec approve 在有 error 时拒绝执行且退出码 1"
    verify: "cmd:0"
  - id: AC4
    text: "spec approve 写入 approved_by、approved_at、version=1、status=frozen 并追加 spec_approved 事件，重复 approve 被拒绝"
    verify: "cmd:0"
  - id: AC5
    text: "spec revise 将 version 加 1、status 置为 changed、追加变更记录并写入 spec_revised 事件"
    verify: "cmd:0"
  - id: AC6
    text: "spec show --section N 只打印指定章节，--json 输出含 ok、command、data、issues 四个字段"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/spec tests/integration/spec.test.ts
  - pnpm typecheck
  - pnpm build
estimated_files: 7
out_of_scope:
  - 不调用任何大模型补全规格
  - 不实现任务卡与契约漂移检查（属于 T6 / T10）
  - 不修改模板文件
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 4.2、5.3、6.3（S 规则）。规格是人审后冻结的单一事实来源，后续所有卡通过 `contract_refs` 引用它。

- `core/spec/`：`check.ts`（S001 必需章节、S002 待确认问题、S003 占位 warn、S004 验收可判定且至少 1 条、S005 目标与非目标非空）、`approve.ts`（冻结写入与事件载荷）、`revise.ts`（版本递增与变更记录追加）。
- `core/rules/spec/`：S001–S005 五个规则对象，注册到注册表。
- `cli/commands/spec.ts`：`new` / `check` / `approve --by` / `revise --note` / `show [--section N]`，支持 `--json`。
- 修改 frontmatter 一律经 `adapters/fs/frontmatter.ts`，只改目标字段，正文逐字节保留。

## 边界与失败路径

- 规格 ID 不符合 6.8 正则时按用法错误退出码 2；文件不存在退出码 2。
- `approve` 只允许 `draft` / `reviewed` 状态，已 `frozen` 或 `changed` 时拒绝并提示用 `revise`。
- S004 主观词表取配置 `spec.vague_words`，命中时消息给出具体词与所在 AC。
- 事件写入失败时命令退出码 2，且规格文件保持已写入状态（幂等可重跑）。
