---
id: T6
title: 任务卡模块 card 与 C001–C014
type: feature
status: backlog
risk: medium
size: L
depends_on: [T2, T3]
write_scope:
  - src/core/card/parse.ts
  - src/core/card/check.ts
  - src/core/card/import.ts
  - src/core/rules/card/**
  - src/cli/commands/card.ts
  - tests/unit/card/**
  - tests/fixtures/cards/**
  - tests/integration/card.test.ts
read_only:
  - src/core/model/card.ts
  - src/core/rules/registry.ts
  - src/core/rules/text.ts
  - templates/card.md
contract_refs: []
acceptance:
  - id: AC1
    text: "card parse 把 frontmatter 映射为 Card 对象并保留正文原文，六张夹具卡全部解析通过"
    verify: "cmd:0"
  - id: AC2
    text: "C001–C014 每条规则至少一个违例夹具与一个通过夹具，命中时带规则 ID 与修复提示"
    verify: "cmd:0"
  - id: AC3
    text: "card check 有 error 退出码 1，并只回写 plan.required 字段，注释与正文逐字节不变"
    verify: "cmd:0"
  - id: AC4
    text: "card import --dry-run 只输出校验报告不落盘；存在 error 时默认不写入，--force-write 写入为 backlog"
    verify: "cmd:0"
  - id: AC5
    text: "card id-from-branch 能从 feat/t2-order-export-backend 解析出 T2 并原样输出，无法解析时退出码 2"
    verify: "cmd:0"
  - id: AC6
    text: "card list 支持按 status 与 wave 过滤，输出 ID、类型、状态、波次、风险、标题六列"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/card tests/integration/card.test.ts
  - pnpm typecheck
  - pnpm build
estimated_files: 10
out_of_scope:
  - "不实现 card move 状态流转（属于 T11）"
  - 不实现 DAG 环与冲突检测（属于 T8）
  - 不修改规格与模板文件
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 4.3、5.4、6.3（C 规则）、6.8。`core/card/parse.ts` 是所有后续模块读取卡片的唯一入口。

- `parse.ts`：Markdown frontmatter ↔ `Card` 映射、文件名与 ID 一致性、`cardHash`（文件内容 SHA-256）计算。
- `check.ts` + `core/rules/card/`：C001 必填字段、C002 AC 数量 1–7、C003 AC 文本与 verify 下标、C004 out_of_scope、C005 write_scope 与 verify_commands、C006 依赖存在且非自身、C007 contract_refs 指向 frozen 规格且版本一致、C008 bugfix 复现与回归、C009 refactor 行为不变与测试保护、C010 高风险 reviewer、C011 spike 禁写、C012 规模预警、C013 计划文件路径越界（warn）、C014 粒度自洽（warn）。
- `import.ts`：解析单个文件（多个 `---` frontmatter 块）或目录，按 schema + DoR 逐张校验，`--dry-run` / `--force-write`，写入 `cards/<id>-<slug>.md` 并记录 `card_imported` 事件（`count`、`cards[]`）。
- `cli/commands/card.ts`：`new` / `check [id...]` / `import` / `list` / `show` / `id-from-branch`，支持 `--json`。

## 边界与失败路径

- C007 依赖规格模块的只读快照（传入的 specs 映射），不直接读盘；规格缺失或非 frozen 视为违例。
- `card check` 回写 `plan.required` 时用 yaml Document API，只改 `plan.required` 一个字段；`plan.mode: always` 时恒为 true，`first-and-risk` 时仅契约卡与高风险卡为 true，首卡由 T13 在 dispatch 时置位。
- ID 重复、slug 冲突、同名文件覆盖时拒绝写入并列出冲突文件。
- 解析失败（缺 frontmatter、YAML 语法错误）返回 `CONFIG`/`VALIDATION` 问题而不是堆栈。
