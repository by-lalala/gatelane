# 拆卡结果 · gatelane缺陷修复功能开发（req-0003）

---
id: F1
title: 契约：缺陷模型、状态机与 B001–B006 / C015 / G012 规则
type: contract
status: backlog
risk: medium
size: M
depends_on: []
write_scope:
  - src/core/bug/**
  - src/core/rules/bug/**
  - src/core/shared/deadline.ts
  - src/core/model/card.ts
  - src/core/model/event.ts
  - src/core/config/schema.ts
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "缺陷 frontmatter 解析与序列化往返后保留未知字段与正文原文"
    verify: "cmd:0"
  - id: AC2
    text: "B001 至 B006 规则在单元测试中覆盖正例与反例"
    verify: "cmd:0"
  - id: AC3
    text: "C015 与 G012 规则在单元测试中覆盖命中与通过用例"
    verify: "cmd:0"
verify_commands:
  - "pnpm vitest run tests/unit/bug tests/unit/card/card.test.ts tests/unit/gate/gate.test.ts"
estimated_files: 8
out_of_scope:
  - "不实现文件存储与 Board API"
  - "不实现前端页面"
reviewer: null
---

## 目标与背景

建立缺陷修复工作流的纯领域契约：Bug 模型、解析与状态机、共享 DDL 纯函数、缺陷规则 B001–B006，以及卡片与门禁规则扩展 C015 / G012。

## 实现要点

- `src/core/bug/model.ts`、`parse.ts`、`status.ts` 定义缺陷状态、严重级别、修复方式、DDL 与动作权限。
- `src/core/rules/bug/rules.ts` 实现 B001–B006；C015 约束 bugfix 卡的缺陷关联；G012 约束 bugfix 回归测试证据。
- `core` 层保持无 I/O，时间等输入由调用方注入。

## 边界与失败路径

- 非法 severity / fix_mode / hotfix 非 S1/S2 由 B002 报告。
- 关闭门禁缺失字段逐项列在 B005 中，不抛异常。

## 验证方式

运行 `pnpm vitest run tests/unit/bug tests/unit/card/card.test.ts tests/unit/gate/gate.test.ts`。

---
id: F2
title: 实现缺陷存储、服务编排、修复卡生成与分支合并记录
type: feature
status: backlog
risk: medium
size: M
depends_on: [F1]
write_scope:
  - src/adapters/bug/**
  - src/adapters/workspace.ts
  - src/adapters/requirement/service.ts
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "缺陷 create 至 close 的状态流与门禁校验通过集成测试"
    verify: "cmd:1"
  - id: AC2
    text: "bug split 生成的修复卡带 bug 字段并通过 C008 与 C015 校验"
    verify: "cmd:1"
  - id: AC3
    text: "分支合并成功后缺陷 frontmatter 写入 branch_merged_at 与 merge_commit"
    verify: "cmd:1"
verify_commands:
  - "pnpm typecheck"
  - "pnpm vitest run tests/integration/bug.test.ts"
estimated_files: 6
out_of_scope:
  - "不新增 CLI 命令"
  - "不实现工作台前端页面"
reviewer: null
---

## 目标与背景

在 adapters 层实现缺陷工作台级存储、服务动作编排、bugfix 修复卡生成和 Git 分支操作，并复用现有卡片校验、verify/gate 与人工验证能力。

## 实现要点

- `src/adapters/bug/store.ts` 管理 `.gatelane/bugs/bug-0001/bug.md` 的原子读写与 yaml Document API 字段更新。
- `service.ts` 负责 create / save / confirm / analyze / split / start / submit-verify / merge / close / reopen 及 allowed / blockers 计算。
- `cardGen.ts` 生成 `type: bugfix`、`bug: bug-xxxx` 的修复卡正文与 frontmatter。
- `branchService.ts` 复用 Git 分支能力并在合并成功时写合并证据。

## 边界与失败路径

- 所有写入使用临时文件加原子 rename；状态前置不满足时返回带规则 ID 的问题列表。
- 分支不是 Git 仓库或合并冲突时给出可操作的修复提示。

## 验证方式

运行 `pnpm typecheck` 与 `pnpm vitest run tests/integration/bug.test.ts`。

---
id: F3
title: 接入缺陷 CLI、Board API、导出与驾驶舱后端聚合
type: feature
status: backlog
risk: medium
size: M
depends_on: [F2]
write_scope:
  - src/cli/commands/bug.ts
  - src/cli/index.ts
  - src/board/server/**
  - src/adapters/export/service.ts
  - src/core/export/markdown.ts
  - src/adapters/cockpit/service.ts
  - src/core/metrics/daily.ts
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "gatelane bug 子命令支持 JSON 输出与 0 1 2 3 退出码"
    verify: "cmd:1"
  - id: AC2
    text: "Board API 覆盖缺陷列表、详情、状态动作、DDL 与分支路由"
    verify: "cmd:1"
  - id: AC3
    text: "工作台与驾驶舱聚合返回缺陷统计与每日缺陷计数"
    verify: "cmd:1"
verify_commands:
  - "pnpm typecheck"
  - "pnpm vitest run tests/integration/bug.test.ts tests/unit/metrics/daily.test.ts"
estimated_files: 9
out_of_scope:
  - "不实现缺陷 DAG 可视化编辑器"
  - "不实现 AI 复现辅助按钮"
reviewer: null
---

## 目标与背景

把缺陷服务能力暴露给 CLI 与本地看板 API，并接入导出、每日指标与驾驶舱聚合。

## 实现要点

- `gatelane bug` 全套命令注册到 CLI 入口，支持 `--json`。
- `/api/bugs` 路由接入统一 JSON 外壳、安全校验、写队列与项目广播。
- 工作台导出、项目导出附带缺陷记录；`/api/bugs/:id/export` 下载缺陷与关联卡清单。
- `/api/workspace` 与 `/api/cockpit` 增加缺陷统计与每日缺陷事件计数。

## 边界与失败路径

- 校验失败返回 422 与 issues；不存在返回 404；未知操作返回 400。

## 验证方式

运行 `pnpm typecheck` 与 `pnpm vitest run tests/integration/bug.test.ts tests/unit/metrics/daily.test.ts`。

---
id: F4
title: 补齐缺陷模板、bugfix Prompts 与初始化目录
type: docs
status: backlog
risk: low
size: M
depends_on: [F3]
write_scope:
  - templates/bug/**
  - templates/prompts/bugfix-*.md
  - templates/flows/bugfix-standard.yaml
  - src/cli/commands/init.ts
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "init 释放 bugs 目录与 bugfix prompts 且重复执行保持幂等"
    verify: "cmd:0"
  - id: AC2
    text: "bugfix-standard 流程模板通过 flow check 校验"
    verify: "cmd:0"
verify_commands:
  - "pnpm vitest run tests/unit/init/init.test.ts tests/unit/flow/flow.test.ts"
estimated_files: 5
out_of_scope:
  - "不修改 feature-standard 流程模板"
reviewer: null
---

## 目标与背景

为缺陷修复流程提供可复用的缺陷单模板、bugfix 计划与评审提示词，以及更新后的 bugfix-standard AgentFlow 模板。

## 实现要点

- 新增 `templates/bug/bug.md` 作为缺陷单正文模板。
- 新增 `templates/prompts/bugfix-plan.md` 与 `bugfix-review.md`。
- `bugfix-standard.yaml` 引用新的 prompt 路径；`init` 创建 `bugs` 目录。

## 边界与失败路径

- 已存在模板文件时不覆盖用户修改。

## 验证方式

运行 `pnpm vitest run tests/unit/init/init.test.ts tests/unit/flow/flow.test.ts`。

---
id: F5
title: 实现工作台缺陷列表、新建页与独立详情页
type: feature
status: backlog
risk: medium
size: M
depends_on: [F3]
write_scope:
  - web/src/views/BugListView.tsx
  - web/src/views/BugNewView.tsx
  - web/src/views/BugDetailView.tsx
  - web/src/components/ProjectInfoBanner.tsx
  - web/src/components/BranchCard.tsx
  - web/src/api/client.ts
  - web/src/api/types.ts
  - web/src/App.tsx
  - web/src/views/ProjectView.tsx
  - web/src/components/TopBar.tsx
  - web/src/styles.css
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "操作 web 构建通过且缺陷列表支持搜索筛选分页"
    verify: "cmd:0"
  - id: AC2
    text: "新建缺陷表单可保存草稿或保存并确认并跳转详情页"
    verify: "cmd:0"
  - id: AC3
    text: "缺陷详情页展示摘要、阻塞项、状态动作、修复卡列表、分支管理与时间线"
    verify: "cmd:0"
verify_commands:
  - "pnpm --dir web build"
estimated_files: 10
out_of_scope:
  - "不实现缺陷 DAG 画布编辑"
reviewer: null
---

## 目标与背景

在现有看板设计系统内提供缺陷工作台界面，入口位于项目页「缺陷列表」页签，并提供独立的缺陷新建与详情页面。

## 实现要点

- `BugListView` 复用项目基础信息横幅与统一搜索分页组件，支持状态与严重级别筛选。
- `BugNewView` 提供基本信息、复现步骤与期望/实际表单，支持保存草稿与保存并确认。
- `BugDetailView` 展示摘要卡、步骤条、阻塞项、动作条、复现/根因/方案编辑、修复卡列表、分支卡与事件时间线。
- API 客户端增加缺陷详情与分支缓存、预取与请求去重。

## 边界与失败路径

- 不可用动作禁用并在 title 中展示服务端 allowedReasons。
- 非 Git 项目与分支缺失时在分支卡内展示明确提示。

## 验证方式

运行 `pnpm --dir web build`，并在浏览器验证缺陷列表、新建、详情与主题切换。

---
id: F6
title: 任务卡列表缺陷分组、来源徽章与卡片抽屉标记
type: feature
status: backlog
risk: low
size: S
depends_on: [F5]
write_scope:
  - web/src/views/TaskCardListView.tsx
  - web/src/components/CardDrawer.tsx
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "任务卡列表按缺陷分组并支持全部需求卡缺陷卡来源筛选"
    verify: "cmd:0"
  - id: AC2
    text: "任务卡抽屉展示缺陷来源徽章"
    verify: "cmd:0"
verify_commands:
  - "pnpm --dir web build"
estimated_files: 2
out_of_scope:
  - "不改动需求卡原有分组与流转逻辑"
reviewer: null
---

## 目标与背景

让缺陷修复任务卡在现有任务卡列表中可识别、可分组、可跳转。

## 实现要点

- 读取 `bug` frontmatter 字段对卡片分组，默认选中与分页逻辑复用原实现。
- 新增来源筛选与「缺陷 ↗」跳转，卡片抽屉显示缺陷徽章。

## 边界与失败路径

- 缺陷单缺失时展示「缺陷单缺失」占位，不影响卡片本身查看。

## 验证方式

运行 `pnpm --dir web build`。

---
id: F7
title: 驾驶舱缺陷面板与每日明细列扩展
type: feature
status: backlog
risk: low
size: S
depends_on: [F6]
write_scope:
  - web/src/views/CockpitView.tsx
  - web/src/components/charts/CockpitCharts.tsx
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "驾驶舱展示缺陷修复 KPI 与面板且可跳转缺陷详情"
    verify: "cmd:0"
  - id: AC2
    text: "每日执行图表与明细表包含缺陷新建验证关闭重开列"
    verify: "cmd:0"
verify_commands:
  - "pnpm --dir web build"
estimated_files: 2
out_of_scope:
  - "不新增第三方图表依赖"
reviewer: null
---

## 目标与背景

把缺陷工作流指标接入研发驾驶舱，用于观察未关闭缺陷、严重级别分布、DDL 风险与修复周期。

## 实现要点

- KPI 指标带新增 BUGS 卡片与缺陷修复面板。
- 每日组合图新增缺陷进展系列，明细表新增缺陷列与区间累计统计。

## 边界与失败路径

- 后端未返回 bugs 字段时使用零值兜底，避免页面崩溃。

## 验证方式

运行 `pnpm --dir web build`。

---
id: F8
title: 缺陷工作流单测集成测试与文档同步
type: docs
status: backlog
risk: low
size: M
depends_on: [F7]
write_scope:
  - tests/unit/bug/**
  - tests/integration/bug.test.ts
  - tests/unit/card/card.test.ts
  - tests/unit/gate/gate.test.ts
  - tests/unit/metrics/daily.test.ts
  - tests/unit/requirement/requirement.test.ts
  - docs/GateLane-开发文档.md
  - AGENTS.md
  - CHANGELOG.md
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "全量测试通过且包含缺陷单元测试与集成测试"
    verify: "cmd:0"
  - id: AC2
    text: "开发文档与 AGENTS 规则索引包含 B001 至 B006 与 C015 G012"
    verify: "cmd:0"
verify_commands:
  - "pnpm test"
estimated_files: 9
out_of_scope:
  - "不引入新的运行时依赖"
reviewer: null
---

## 目标与背景

为缺陷修复工作流补齐单元与集成测试，并同步开发文档、AGENTS 规则索引与 CHANGELOG。

## 实现要点

- 单元测试覆盖模型解析、状态机、B001–B006、C015、G012 与每日聚合。
- 集成测试覆盖标准闭环、hotfix 通道、拒绝重复暂不修复、导出与驾驶舱统计。
- 文档补充 B 规则表、缺陷事件与规则 ID 索引。

## 边界与失败路径

- 测试不写入固定时间戳快照，使用临时工作台与临时 git 仓库。

## 验证方式

运行 `pnpm test`。

## 依赖分层

- Wave 1: F1
- Wave 2: F2
- Wave 3: F3
- Wave 4: F4, F5
- Wave 5: F6
- Wave 6: F7
- Wave 7: F8
