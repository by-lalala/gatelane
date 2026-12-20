---
id: T18
title: 指标与复盘：metrics / retro
type: feature
status: backlog
risk: low
size: M
depends_on: [T10, T11]
write_scope:
  - src/core/metrics/aggregate.ts
  - src/core/retro/**
  - src/cli/commands/metrics.ts
  - src/cli/commands/retro.ts
  - tests/unit/metrics/**
  - tests/unit/retro/**
read_only:
  - src/core/model/event.ts
  - src/adapters/fs/events.ts
  - docs/GateLane-开发文档.md
contract_refs: []
acceptance:
  - id: AC1
    text: "metrics 按 5.13 口径从 events.jsonl 计算完成任务数、一次通过率、返工率、卡周期中位数、人工介入次数、契约变更次数与波次并行度，结果与手算夹具一致"
    verify: "cmd:0"
  - id: AC2
    text: "metrics 输出标注样本量 N，写入 metrics/snapshot.md，--json 导出可被解析的单个 JSON 对象"
    verify: "cmd:0"
  - id: AC3
    text: "retro 生成 retro/<YYYY-MM-DD>.md，包含数据摘要、返工与失败 gate 清单、追问问答清单（归因到需求、规格、卡、契约、规则、测试之一）"
    verify: "cmd:0"
  - id: AC4
    text: "retro --since 只统计指定日期之后的事件；retro 追加 retro_created 事件"
    verify: "cmd:0"
  - id: AC5
    text: "retro --draft-rules 只写 retro/<date>-rules-draft.md，不修改 AGENTS.md 与任何规则文件"
    verify: "cmd:0"
  - id: AC6
    text: "events.jsonl 缺失或为空时 metrics 输出零值与 N 为 0，退出码 0"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/metrics tests/unit/retro
  - pnpm typecheck
  - pnpm build
estimated_files: 6
out_of_scope:
  - 不把复盘建议自动合入 AGENTS.md 或模板
  - 不做图表可视化与 HTML 报告
  - 不编造缺失事件
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 5.13、5.14、12.4。指标与复盘是「教训有没有留下来」的闭环，输入只有事件日志、卡片与派单/归档摘要。

- `core/metrics/aggregate.ts`：纯函数输入事件数组与配置，返回 `MetricsSnapshot`；按卡去重统计；一次通过率 = 首轮 `gate_run` 通过的卡数 / 有 `gate_run` 的卡数；返工 = gate 失败后再次修改或 merged 后回退；卡周期 = 首次 `dispatched` 到 `card_status.to=merged` 的时长中位数；人工介入 = blocked + rejected + force 标记 + manual 确认条目。
- `core/retro/collect.ts`：汇总失败 gate、review 打回、blocked 与被返工卡的 reason/note。
- `core/retro/render.ts`：按 `prompts/retro.md` 约束渲染复盘草稿与规则草稿，时间注入。
- `cli/commands/metrics.ts`、`retro.ts`：`metrics [--json]`、`retro [--since <date>] [--draft-rules]`。

## 边界与失败路径

- 事件行 JSON 解析失败跳过该行并在输出末尾提示行号与数量，不中断统计。
- 卡周期样本为空时中位数输出 `—` 并标注 N=0。
- 同一天重复执行 retro 覆盖当日文件并在事件中记录，不产生第二份文件。
- 追踪卡类型可用参数注入 `now`，输出不写当前时间到指标表。
