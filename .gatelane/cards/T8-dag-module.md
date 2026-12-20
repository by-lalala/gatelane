---
id: T8
title: DAG 模块 dag 与 D001–D008
type: feature
status: backlog
risk: medium
size: L
depends_on: [T2, T6]
write_scope:
  - src/core/dag/**
  - src/core/rules/dag/**
  - src/cli/commands/dag.ts
  - tests/unit/dag/**
  - tests/integration/dag.test.ts
read_only:
  - src/core/model/dag.ts
  - src/core/card/parse.ts
  - src/core/rules/registry.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "在夹具仓库执行 dag build 输出 4 个波次、关键路径 T1→T2→T4→T6 权重 8、最大并行度 2，并写入 generated/dag.json"
    verify: "cmd:0"
  - id: AC2
    text: "链式、菱形与权重并列夹具结果确定：层级按拓扑序计算，并列回溯取 id 较小者，输出排序固定为 layer→id"
    verify: "cmd:0"
  - id: AC3
    text: "互相依赖报 D001 并输出环路径，自依赖与缺失依赖报 C006，dag check 退出码 1"
    verify: "cmd:0"
  - id: AC4
    text: "同层 write_scope 冲突报 D002，共享文件同层多卡命中报 D003，字面量、glob、glob 对 glob 与通配符开头四类比较符合 6.1 保守策略"
    verify: "cmd:0"
  - id: AC5
    text: "D004–D008 按 6.4 输出 warn：被阻塞依赖、同层超 WIP、受保护路径、同波粒度不均衡、契约注册表符号重复各有用例"
    verify: "cmd:0"
  - id: AC6
    text: "dag show 支持 text、md、mermaid、dot 四种格式，md 写入 generated/dag.md，输出不含时间戳"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/dag tests/integration/dag.test.ts
  - pnpm typecheck
  - pnpm build
estimated_files: 10
out_of_scope:
  - 不提供看板编辑与候选图保存（属于 T14）
  - 不读取 runtime 与 Agent 槽位
  - 不做关键路径可视化交互
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 6.1、6.4、5.6。`core/dag/build.ts` 是 CLI、看板与 AgentFlow 共用的唯一建图实现，后续 T13、T14 直接复用。

- `core/dag/build.ts`：入边校验 → Kahn 拓扑排序 → 剩余节点 DFS 输出环路径 → 分层 `level(T)=1+max(level(deps))` → 关键路径（权重取 `dag.weights[size]`）→ 冲突与共享文件检测 → 组装 `DagModel`。
- `core/dag/conflict.ts`：6.1 步骤 4 四类比较表与静态前缀计算。
- `core/dag/render.ts`：text / md / mermaid / dot 渲染，纯函数，时间参数注入。
- `core/rules/dag/`：D001–D008；D002/D003 依赖 6.1 冲突与共享文件结果；D007 读 `align.max_size_gap` 与 `align.max_file_ratio`；D008 从规格 Contract 章节或 `contracts/` 解析 Export/Route/ErrorCode/Event 清单并按卡统计归属。
- `cli/commands/dag.ts`：`build` / `show [--format]` / `check`，`--json` 输出 `DagModel`；输入为未归档且非 rejected 的卡。

## 边界与失败路径

- 重复依赖去重；不存在的依赖由 C006 报告且不参与建图。
- 500 张卡建图与检查 ≤ 300ms（单元测试用生成夹具计时并断言上界）。
- D002 消息必须同时输出两张卡的冲突条目与修复建议（加 depends_on、收窄范围或抽契约/集成卡）。
- 渲染结果中除固定夹具时间外不得出现当前时间，保证快照可复现。
