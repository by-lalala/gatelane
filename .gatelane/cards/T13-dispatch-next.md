---
id: T13
title: 派单调度 next / dispatch
type: feature
status: backlog
risk: medium
size: L
depends_on: [T6, T7, T8, T11]
write_scope:
  - src/core/dispatch/**
  - src/adapters/git/worktree.ts
  - src/cli/commands/dispatch.ts
  - src/cli/commands/next.ts
  - tests/unit/dispatch/**
  - tests/integration/dispatch.test.ts
read_only:
  - src/core/dag/build.ts
  - src/core/agents/status.ts
  - src/core/card/state.ts
  - docs/GateLane-开发文档.md
contract_refs: []
acceptance:
  - id: AC1
    text: "在夹具仓库 dispatch T2 与 dispatch T3 各生成一个 worktree、分支与一份派单包，派单包含任务卡、冻结契约摘录、文件所有权、验证与验收、工作流程 0–7 步、熔断、交付物、上下文索引八节"
    verify: "cmd:0"
  - id: AC2
    text: "dispatch 就绪校验拒绝依赖未合并、contract_refs 版本漂移与存在 card check error 的卡，列出原因并退出码 1"
    verify: "cmd:0"
  - id: AC3
    text: "WIP 超限与 Agent 槽位已满时 dispatch 拒绝派单，--force 可越过并写入 force 为 true 的事件"
    verify: "cmd:0"
  - id: AC4
    text: "plan.required 为 true 且计划未批准时拒绝派单并提示 plan approve；first-and-risk 模式下首张被派单卡自动置 plan.required 为 true"
    verify: "cmd:0"
  - id: AC5
    text: "dispatch 成功后卡片迁移为 in_progress 并追加 dispatched 与 card_status 事件，重复派单同一卡被拒绝；worktree 目录存在且干净时复用，脏目录报错"
    verify: "cmd:0"
  - id: AC6
    text: "next 按波次、关键路径、ID 排序输出推荐列表，自动过滤依赖未合并与写入范围冲突的卡；在制卡达 WIP 上限时只提示等待合并"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/dispatch tests/integration/dispatch.test.ts
  - pnpm typecheck
  - pnpm build
estimated_files: 10
out_of_scope:
  - 不实现 dispatch --launch 自动拉起宿主 Agent
  - 不实现 AgentFlow 自动启动（属于 T16）
  - 不执行 git push 或 PR 创建
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 5.7、8.2、8.3。dispatch 把一张卡变成 Worker 可直接开工的最小上下文与隔离工作区。

- `core/dispatch/ready.ts`：就绪校验（card check 无 error、依赖全部 merged/done、状态 ready/planned、规格版本一致）、WIP 与槽位检查（槽位数据取自 `core/agents/status.ts`）、计划门、同波 write_scope 冲突二次确认（复用 `core/dag/conflict.ts`）。
- `core/dispatch/packet.ts`：派单包渲染，参数注入分支名、worktree 路径与时间；`generated/dispatch/<id>.md`。
- `adapters/git/worktree.ts`：`add` / `reuse` / `isDirty` / `list`，分支名按 `git.branch_pattern`（`{id}`、`{slug}`）。
- `cli/commands/dispatch.ts`：`dispatch <id> [--no-worktree] [--force] [--json]`，输出派单包路径、worktree 路径与启动提示（`agents.default_launch` 非空时打印启动命令，不实际启动）。
- `cli/commands/next.ts`：`next [--n 3]`，候选排序 wave → critical → id，校验候选写入范围与在制卡不冲突。

## 边界与失败路径

- 槽位占用 = `runtime/agents/*.json` 中 state 非 exited 且心跳未超 TTL 的数量；`--force` 越过 WIP、槽位或冲突时事件记 `force: true`。
- worktree 创建失败（分支已存在、目录脏、非 git 仓库）回滚已建分支并退出码 2。
- 状态迁移与事件写入顺序：先写卡片与 worktree，再写事件；事件失败退出码 2 且重跑不重复创建 worktree。
- `packet.md` 中只放本卡、契约摘录、规则与只读参考，不放其他卡内容或整份规格。
