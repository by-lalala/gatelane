---
id: T12
title: 终端看板 status
type: feature
status: backlog
risk: low
size: M
depends_on: [T6, T8, T10]
write_scope:
  - src/core/status/**
  - src/cli/commands/status.ts
  - tests/unit/status/**
read_only:
  - src/core/model/card.ts
  - src/core/dag/build.ts
  - src/core/model/event.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "status 输出按状态分组的卡列表：Ready、In Progress 含 critical 标注与 WIP n/上限、Verified、In Review、Blocked、Merged"
    verify: "cmd:0"
  - id: AC2
    text: "status 输出 Next dispatch 推荐（依赖未合并时标注等待的卡）与最近 7 天 Gate 统计：首次通过率、通过数、阻断数、警告数"
    verify: "cmd:0"
  - id: AC3
    text: "--json 输出含 counts、groups、next、gate 统计的单个 JSON 对象，200 张卡夹具下运行时间不超过 500ms"
    verify: "cmd:0"
  - id: AC4
    text: "无卡片或 events.jsonl 缺失时正常输出空分组与零值统计，退出码 0"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/status
  - pnpm typecheck
  - pnpm build
estimated_files: 4
out_of_scope:
  - 不实现本地 Web 看板与 SSE（属于 T14 / T15）
  - 不写入任何事件与文件
  - 不计算 metrics 全量指标（属于 T18）
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 5.11。`status` 是终端里的全局一屏，输入仅为卡片、DAG 结果、配置与最近事件，输出为确定性的文本或 JSON。

- `core/status/summarize.ts`：分组、WIP 计数（in_progress 与 reviewed 未 merged）、阻塞数、下一步推荐（复用 `core/dag` 的关键路径与状态）。
- `core/status/render.ts`：按 5.11 示例排版，含底部提示行；无颜色时纯文本。
- `cli/commands/status.ts`：`status [--json]`，只读，不写事件。

## 边界与失败路径

- 时间窗口（最近 7 天）由调用方注入 `now`，测试用固定时间。
- `gate_run` 事件缺字段时忽略该条并继续统计，不让整条命令失败。
- 卡片解析失败的卡在输出中归入「解析失败」提示并以非零退出码提示运行 `card check`（错误不影响其他卡展示）。
