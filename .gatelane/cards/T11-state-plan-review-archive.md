---
id: T11
title: 状态机、计划门、评审与归档
type: feature
status: backlog
risk: medium
size: L
depends_on: [T6, T9, T10]
write_scope:
  - src/core/card/state.ts
  - src/core/plan/**
  - src/core/review/**
  - src/core/archive/**
  - src/cli/commands/plan.ts
  - src/cli/commands/review.ts
  - src/cli/commands/card.ts
  - tests/unit/state/**
  - tests/unit/archive/**
  - tests/integration/state.test.ts
  - tests/integration/archive.test.ts
read_only:
  - src/core/model/card.ts
  - src/core/model/plan.ts
  - src/core/card/check.ts
  - src/core/gate/report.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "card move 按 4.5 校验目标状态：未评审直接 merged、无 HEAD 通过 gate 记录 merged、无计划 planned、依赖未合并 in_progress 均被拒绝并列出缺失项，退出码 1"
    verify: "cmd:0"
  - id: AC2
    text: "card move blocked 与 rejected 必须带 --reason 并写入事件；每次成功迁移追加 card_status 事件"
    verify: "cmd:0"
  - id: AC3
    text: "plan approve 校验计划文件存在与必要章节齐全，写入 status、approved_by、approved_at 并记录 plan_approved 事件"
    verify: "cmd:0"
  - id: AC4
    text: "review record --approve 使 card move reviewed 可通过，--reject 记录打回并追加 review_recorded 事件；无评审记录时 move reviewed 拒绝"
    verify: "cmd:0"
  - id: AC5
    text: "archive --done 把 done 卡移入 archive/arch-0001/cards，复制派单包与计划并删除原文件，生成 SUMMARY.md，追加 archived 事件，重复执行不二次归档"
    verify: "cmd:0"
  - id: AC6
    text: "归档编号取现有最大序号加 1，跨多次归档递增为 arch-0002"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/state tests/unit/archive tests/integration/state.test.ts tests/integration/archive.test.ts
  - pnpm typecheck
  - pnpm build
estimated_files: 12
out_of_scope:
  - 不执行真实 git merge、push 或 PR 操作
  - 不实现 dispatch 的自动迁移 in_progress（属于 T13）
  - 不实现 metrics 与 retro（属于 T18）
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 4.4、4.5、5.5、5.10、5.12。状态机是唯一允许改变卡片 `status` 的入口，所有门禁条件在这里强制校验。

- `core/card/state.ts`：`canTransition(card, target, ctx)` 返回缺失项列表；`verified` 要求 `verify.json.passed` 且 `head_sha === HEAD` 且全部 AC 覆盖；`merged` 要求 `reviewed` + 当前 HEAD 有通过 gate 记录（`generated/gate/*.json` 或 `gate_run` 事件）；`done` 要求 `merged`。
- `core/plan/`：计划文件解析与必要章节校验（实施计划、修改文件、验证命令、风险与应对），批准写入。
- `core/review/`：评审记录模型与 `review_recorded` 事件（含 `by`、`decision`、`note`、可选 `ai_summary`）。
- `core/archive/`：done 卡搬运、派单包与计划复制、`SUMMARY.md` 渲染（卡列表、关键路径、验证/门禁摘要、事件时间线）、`arch-NNNN` 序号递增。
- `cli/commands/`：`plan show/approve`、`review record`、`card move`（挂在 T6 的 card 命令下）。

## 边界与失败路径

- 状态迁移不满足时一次列出全部缺失项与对应修复命令，不只报第一条。
- 修改卡片状态只改 `status` 字段（原子写 + 保留注释与正文）。
- 归档搬运跨盘时复制后删除；中途失败提示可重跑且不产生重复 SUMMARY。
- 归档清理 `plans/<id>.md` 与 `generated/dispatch/<id>.md` 仅在归档目录对应文件已存在时执行。
