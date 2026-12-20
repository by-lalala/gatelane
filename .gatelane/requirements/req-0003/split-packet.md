# 拆卡指令包 · gatelane缺陷修复功能开发（req-0003）

> 把本文件交给 Agent（例如 TRAE），要求其按下方约束输出可直接导入的多卡 Markdown；由人工审阅修改后再导入。

## 需求信息

- 需求 ID：req-0003
- 需求标题：gatelane缺陷修复功能开发
- 目标项目：gatelane（gatelane）
- 项目文件夹：gatelane
- 需求文档：.gatelane/requirements/req-0003/requirement.md

## 需求文档（已确认）

# gatelane缺陷修复功能开发

> AI 优化补充（内置模板增强）：请人工审阅、修改并确认后再提交拆卡。

## 背景与问题

- **目标**：在 GateLane 中新增完整的缺陷修复工作流，覆盖「缺陷分诊 → 复现定位 → 修复执行 → 回归验证 → 合并关闭 → 重开」闭环，并接入现有任务卡、分支、DAG、verify/gate、AgentFlow、驾驶舱与 CLI。（请补充：当前痛点、发生频率、影响范围，以及不做这件事的代价）
- 目标项目：gatelane

## 目标、边界与默认决策

**目标**：在 GateLane 中新增完整的缺陷修复工作流，覆盖「缺陷分诊 → 复现定位 → 修复执行 → 回归验证 → 合并关闭 → 重开」闭环，并接入现有任务卡、分支、DAG、verify/gate、AgentFlow、驾驶舱与 CLI。

**非目标（一期排除）**：外部缺陷平台同步、附件上传/对象存储、评论协作、消息通知、自定义缺陷工作流编辑器、跨工作台缺陷流转。

**默认决策（评审时可调整）**：

| 决策点 | 默认方案 |
| --- | --- |
| 关闭门禁 | 必须同时满足：全部关联卡 `done` + 人工验证通过、回归验证通过、分支已合并、填写根因分类/修复版本/验收人 |
| 紧急修复通道 | 支持；仅 `S1/S2` 可设 `fix_mode: hotfix`，跳过独立「复现定位」状态，自动生成单张修复卡，但分支、回归测试、verify、gate、人工验证、验收均不可跳过 |
| 关联需求 | 可选；`requirement` 字段关联来源需求或由需求验收发现的缺陷 |
| 级别体系 | `severity: S1/S2/S3/S4`，`fix_mode: standard/hotfix`；一期不单独设 priority 字段 |
| 存储位置 | 工作台级 `.gatelane/bugs/bug-0001/bug.md`，通过 `project` 字段归属项目（与需求存储方式一致） |
| 缺陷 ID | 全局递增 `bug-0001`，正则 `^bug-\d{4,}$` |

---

## 非目标

- 与「gatelane缺陷修复功能开发」没有直接关系的功能扩展
- 不在本次目标项目中的其他模块改造
- （请确认：明确不做的事项）

## 功能范围（用户故事）

- 作为目标用户，我希望能够：...（请改写为「作为…我希望…以便…」）
- 作为目标用户，我希望能够：期望：（请改写为「作为…我希望…以便…」）
- 作为目标用户，我希望能够：实际：（请改写为「作为…我希望…以便…」）

## 验收标准

```

- 「复现步骤」「期望与实际」在创建/保存时允许不完整，但 `confirm` 前必须补齐；
- 「根因分析」「修复与回归方案」在 `analyze` 完成前补齐；`hotfix` 可简化但修复卡仍必须带复现与回归测试说明；
- 修改 frontmatter 用 yaml Document API，只改目标字段，正文逐字节保留；所有写入走原子 rename。

### 1.4 与任务卡的关联

- 卡片 frontmatter 新增可选字段 `bug?: string | null`（[card.ts](file:///c:/Users/stuart/gatelane/src/core/model/card.ts) 模型 + 解析/序列化同步支持）；
- 约束：一张卡不能同时设置 `requirement` 与 `bug`（C015 校验）；
- `bug.linked_cards` 由服务层扫描项目任务卡中 `bug === bugId` 的卡汇总，避免双写不一致；写入卡片时同步事件即可；
- 兼容性：现有 feature 卡无 `bug` 字段，解析为空，不影响既有流程与快照结构。

---

## 边界与异常

- 空输入 / 超长内容 / 非法格式：给出明确提示，不写入脏数据
- 无权限或未登录：拒绝操作并提示所需角色
- 重复提交 / 并发操作：保持幂等或给出冲突提示
- 依赖服务失败或超时：失败可恢复，保留原有数据

## 实施阶段与风险控制

### 阶段 1：领域核心与存储（可独立验证）

- 共享 DDL 纯函数、`core/bug/model|parse|status`、B001–B006、C015、G012、事件名、workspace `bugsDir`、bug store、bug service（含 linked cards 解析、allowed/blockers）、缺陷卡生成器与单测/集成测试。

### 阶段 2：CLI / Board API / 导出 / 事件

- `gatelane bug ...` 全套命令、Board 路由与上下文、分支泛化与合并记录、导出、每日聚合与 cockpit 后端聚合；集成测试覆盖状态机与门禁。

### 阶段 3：工作台前端

- 项目页签「缺陷列表」、新建页、详情页（摘要卡/区块编辑/动作条/关联卡/分支复用/时间线）、任务卡列表缺陷分组与标记、搜索分页；抽取 `ProjectInfoBanner`/`BranchCard` 复用组件；双主题与响应式验证。

### 阶段 4：增强与闭环深化

- 缺陷 DAG 编辑器（复用通用 DAG 画布与校验）、AI 复现/根因/回归测试辅助、hotfix 通道与回归卡流程、驾驶舱缺陷面板与每日明细、bugfix 提示词与 `bugfix-standard` 流程更新、文档/AGENTS/CHANGELOG 同步、全量回归与部署验证。

### 风险与对策

| 风险 | 对策 |
| --- | --- |
| 分支逻辑复制导致需求/缺陷行为不一致 | 抽取共享 git 分支适配器与校验函数，需求与缺陷共用；集成测试同时覆盖两边 |
| 重开缺陷后旧卡已 done 导致 cannot start | `start` 明确检查「存在未 done 的关联修复卡」，重开引导新增回归卡或新建修复卡 |
| 分支合并状态判定不明确 | 合并成功由服务写 `branch_merged_at/merge_commit`，close 只信该证据；需求分支行为保持兼容 |
| 卡片新增 `bug` 字段破坏旧解析/快照 | 字段可选且序列化省略空值；回归跑全量既有测试；C015 仅约束 bugfix |
| 规则新增导致基线/文档失配 | 先更新 `docs/GateLane-开发文档.md` 与 `AGENTS.md`，再实现并补规则正反用例 |
| 页面风格和框架漂移 | 复用现有卡片/工具栏/分页/主题变量，缺陷页沿用需求页布局与高度约束，浏览器实测验证 |
| 缺陷列表/驾驶舱性能 | 列表按需加载 + 前端分页；仅对需要进度的缺陷读取关联卡；驾驶舱聚合复用一次扫描结果 |

---

## 领域模型与存储设计


### 1.1 目录结构

```text
.gatelane/
├─ bugs/
│  └─ bug-0001/
│     ├─ bug.md              # frontmatter + 结构化正文
│     ├─ dag.yaml            # 可选：缺陷修复 DAG（复用 requirement DAG schema）
│     └─ dag.layout.json     # DAG 画布布局
└─ metrics/events.jsonl      # 追加缺陷事件
```

在 [workspace.ts](file:///c:/Users/stuart/gatelane/src/adapters/workspace.ts) 的 `WorkspacePaths` 中新增 `bugsDir`，默认 `<gatelane>/bugs`；`init` 释放 `templates/bug/` 与 `.gatelane/bugs/` 目录（可懒创建）。

### 1.2 缺陷 frontmatter

```yaml
id: bug-0001
title: 订单导出偶发超时
project: order-service            # 关联项目 id
status: new                       # 见状态机
severity: S2                      # S1 阻塞 / S2 严重 / S3 一般 / S4 轻微
fix_mode: standard                # standard | hotfix
owner: zhangsan                   # 确认后必填
reporter: 张三
environment: prod / v1.4.2        # 环境与版本
affected_version: 1.4.2
fixed_version: null               # 关闭时必填
root_cause_category: null         # 关闭时必填：code / boundary / concurrency / data / config / dependency / regression / other
root_cause: ""                    # 根因分析（可 AI 辅助）
repro_verified: false             # 标准流程：是否已复现并记录失败回归用例
repro_command: ""                 # 失败回归测试/复现命令，如 pnpm test -- tests/export.test.ts
requirement: null                 # 可选：来源需求 req-xxxx
branches: null                    # 当前修复分支 fix/bug-0001-xxx
branch_merged_at: null            # 分支合并成功时间（由 bug 合并动作写入）
merge_commit: null                # 合并提交 SHA
accepted_by: null                 # 验收人（report / QA）
accepted_at: null
duplicate_of: null                # 重复缺陷时关联主缺陷
close_reason: ""                  # 拒绝/暂不修复/重复/关闭原因
linked_cards: []                  # 关联修复卡 id 列表（由卡片 bug 字段反查 + 缓存）
reopened_count: 0
ddl: null                         # 截止时间，复用现有 DDL 规范（YYYY-MM-DD 或 YYYY-MM-DD HH:mm）
created_at: 2026-12-20T10:00:00+08:00
updated_at: 2026-12-20T10:00:00+08:00
closed_at: null
```

**ID 与校验**：`id` 由存储层扫描分配；`project` 必须是当前工作台有效项目；`severity`、`fix_mode`、`root_cause_category` 使用枚举校验；`hotfix` 仅允许 `S1/S2`；`ddl` 复用现有规范化函数（建议把 [model.ts](file:///c:/Users/stuart/gatelane/src/core/requirement/model.ts) 的 `normalizeRequirementDdl` 提取为共享纯函数 `core/shared/deadline.ts`，需求与缺陷共用）。

### 1.3 缺陷正文模板

```markdown



## 现象与影响

（待补充）

## 复现步骤

1. ...


## 期望与实际

- 期望：
- 实际：


## 环境与证据

（待补充）

## 根因分析

（待补充）

## 修复与回归方案

（待补充）

## 状态机与动作矩阵


### 2.1 状态定义

| 状态 | 中文标签 | 语义 |
| --- | --- | --- |
| `new` | 待分诊 | 新建缺陷，可编辑，等待确认或拒绝 |
| `confirmed` | 已确认 | 已定级、分派、确定修复方式；等待复现定位或修复卡准备 |
| `analyzing` | 复现定位 | 复现问题、记录失败回归用例、根因分析、制定修复方案 |
| `fixing` | 修复中 | 关联 bugfix 卡执行修复（含 DAG、Agent、门禁） |
| `verifying` | 待验证 | 修复卡全部完成且人工验证通过，等待回归验证、分支合并与验收 |
| `closed` | 已关闭 | 修复已合并且验收完成，终态，可重新打开 |
| `rejected` | 已拒绝 | 非缺陷/无效，需原因；可重新打开 |
| `duplicate` | 重复 | 关联主缺陷，需原因；终态（不可直接重开） |
| `wontfix` | 暂不修复 | 需原因；可重新打开 |

### 2.2 动作与流转表

| 动作 | 迁移 | 前置条件 | 副作用 / 事件 |
| --- | --- | --- | --- |
| `create` | — → `new` | 标题、项目、严重级别、环境、复现/期望/实际基本字段；解析 `linked requirement` 合法性 | 写入 `bug.md`，`bug_created` |
| `save` | `new/confirmed/analyzing` 内更新 | 状态可编辑；不改变状态 | 写回正文/frontmatter，`updated_at`，`bug_updated` |
| `set-ddl` | 任意非终态（建议任意状态均允许） | DDL 格式合法（复用 `normalizeRequirementDdl`） | `bug_ddl_set` |
| `confirm` | `new` → `confirmed` | 校验 B001/B003：负责人、严重级别、修复方式、环境、复现步骤、期望与实际齐全；`hotfix` 仅 S1/S2 | 记录 `confirmed_at`，`bug_confirmed` |
| `reject` | `new/confirmed` → `rejected` | `reason` 必填 | 记录原因，`bug_rejected` |
| `duplicate` | `new/confirmed` → `duplicate` | `reason` 必填；`duplicate_of` 指向存在的其他缺陷 | `bug_duplicated` |
| `wontfix` | `new/confirmed` → `wontfix` | `reason` 必填 | `bug_wontfix` |
| `start-analysis` | `confirmed` → `analyzing` | 非 hotfix；基本字段完整 | `bug_analysis_started` |
| `split` | `confirmed/analyzing` 内生成修复卡 | 至少生成 1 张 bugfix 卡；输入 fix scope / verify commands / AC；生成卡片产物并通过 C001–C015 校验 | 在项目卡片目录写卡（`type: bugfix`, `bug: bug-0001`），`bug_cards_created` |
| `start` | `analyzing` → `fixing`（hotfix：`confirmed` → `fixing`） | 分支有效且存在（复用 git `branchExists`）；至少 1 张关联 bugfix 卡且 card check 0 error；标准路径 `repro_verified=true`、`root_cause` 非空、`repro_command` 非空；hotfix 卡必须有失败复现/回归测试说明；若存在缺陷 DAG 则校验通过；不能存在全部卡已 done 的历史卡场景（重开后必须新增修复卡） | 关联 `backlog` 卡提升为 `ready`，`bug_fix_started` |
| `submit-verify` | `fixing` → `verifying` | 至少 1 张关联卡；全部关联卡 `status === 'done'` 且人工验证通过（复用现有 `humanVerified` 判定）；最新 verify 证据全部 passed；C015 校验通过 | `bug_verify_submitted` |
| `reject-verification` | `verifying` → `fixing` | `reason` 必填（回归失败/验收不通过） | 记录原因，`bug_verification_failed` |
| `merge-branch` | `verifying` 内执行 | 所有关联卡 done + 人工验证通过；分支存在；git merge 成功 | 写 `branch_merged_at`、`merge_commit`，`bug_branch_merged` |
| `close` | `verifying` → `closed` | 全部关联卡 done + 人工验证；`verify` 证据通过；回归测试要求满足；`branch_merged_at` 非空；`root_cause_category`、`fixed_version`、`accepted_by` 必填；`close` 时记录验收 | 写 `accepted_by/accepted_at/closed_at/fixed_version/root_cause_category`，`bug_closed` |
| `reopen` | `closed/rejected/wontfix` → `confirmed` | `reason` 必填；记录 `reopened_count++`；清空 `branch_merged_at`、`merge_commit`、`closed_at`、`accepted_by/accepted_at`（保留历史分支名以便重开新分支或复用）；`duplicate` 不允许直接重开 | 提示补新回归卡或修复卡，`bug_reopened` |

### 2.3 分支动作（复用需求分支能力）

- `PUT /api/bugs/:id/branch` 选择分支、`POST .../branch/create` 新建分支（命名建议 `fix/bug-0001-<slug>`）、`POST .../branch/merge` 合并；
- 逻辑复用 [branches.ts](file:///c:/Users/stuart/gatelane/src/adapters/git/branches.ts) 与 [branchService.ts](file:///c:/Users/stuart/gatelane/src/adapters/requirement/branchService.ts)，把实体分支操作抽成共享适配器（入参实体类型、分支字段读写回调），避免复制一套 git 逻辑；
- 分支存在性校验、非 git 项目提示、冲突处理与需求分支保持一致；缺陷合并成功额外写 `branch_merged_at/merge_commit`。

### 2.4 状态一致性输出

`svcGetBug` 返回与需求详情一致的决策字段：

```ts
{
  ...bug,
  linkedCards,        // 每张卡的 status / humanVerified / verifyPassed / gate 状态
  progress: { total, done, verified, percent },
  allowed: { save, confirm, reject, duplicate, wontfix, analyze, split, start, submitVerify, mergeBranch, close, reopen },
  allowedReasons: Record<Action, string[]>,
  blockers: RuleFinding[],
  nextHint: string
}
```

CLI 与 Board 都调用同一份 `core/bug/status.ts` 判定，禁止前端或路由重复写状态规则。

---



## 校验规则与门禁设计


### 3.1 新增缺陷域规则 B（core 纯逻辑，接入规则注册表）

| ID | 级别 | 检查 | 提示 |
| --- | --- | --- | --- |
| B001 | error | 标题、项目、环境、严重级别、复现步骤、期望与实际齐全 | 缺什么补什么 |
| B002 | error | `severity`、`fix_mode` 合法；`hotfix` 仅 S1/S2 | 调整严重级别或修复方式 |
| B003 | error | `confirm` 前必须有负责人、复现步骤、期望与实际 | 先补齐分诊信息 |
| B004 | error | `start` 前必须有有效分支、≥1 张 card check 通过且 C008/C015 通过的 bugfix 卡、复现记录与根因/回归方案；存在 DAG 时必须校验通过 | 逐项给出修复命令/入口 |
| B005 | error | `close` 前必须满足全部卡 done + 人工验证、verify 通过、`branch_merged_at`、`accepted_by`、`fixed_version`、`root_cause_category` | 列出未满足项 |
| B006 | error | `reject/duplicate/wontfix` 必须有原因；`duplicate_of` 必须是其他有效缺陷 | 补充原因或主缺陷 |

> 按 `AGENTS.md` 要求，新增 B 域需同步更新 `docs/GateLane-开发文档.md` 与 `AGENTS.md` 规则索引表。

### 3.2 卡片与门禁规则扩展

- **C008（保留并强化）**：`bugfix` 卡正文必须包含「复现步骤」与「回归测试」章节（现有逻辑保持；可增加对回归测试命令的提示）。
- **C015（新增）**：`bugfix` 卡必须通过 frontmatter `bug` 关联存在的缺陷单，不能同时关联 `requirement`；且正文必须包含「根因」与「回归测试」相关说明。卡片检查与 start 门禁共用。
- **G012（新增，门禁）**：`card.type === 'bugfix'` 时，diff 必须命中测试文件（`tests/**`、`**/*.test.*`、`**/*.spec.*`、`__tests__/**`，可配置）或 `verify_commands` 显式运行回归测试且 `verify.json` 通过；未满足为 error，可经配置降级/阈值化（遵循「阈值读配置，不硬编码」）。
- **G013（可选，二期）**：bugfix 改动范围过大/未触碰复现相关模块时的 warn，仅提示不阻断。
- 规则判定全部放入 `src/core/rules/bug/`、`card/rules.ts`、`gate/rules.ts`，CLI/Board/AgentFlow 共用；不要在前端重写。

---



## 执行层复用与集成设计


### 4.1 修复卡生成

- 复用现有拆卡/导入卡的写入逻辑（[service.ts](file:///c:/Users/stuart/gatelane/src/adapters/requirement/service.ts) 中 `svcImportRequirementCards` 使用的卡片写入与校验工具），新增缺陷专用生成器：
  - 默认生成 1 张卡；跨模块缺陷可在 `split` 表单/参数中拆 2～N 张卡；
  - 卡片字段：`type: bugfix`、`bug: bug-0001`、`size`、`risk`、`write_scope`、`verify_commands`、`depends_on`、`acceptance_criteria`；正文自动带入复现步骤、期望/实际、根因、修复与回归方案；
  - 卡片 ID 由项目现有卡片集合分配（如 `B1`，冲突时顺延），文件名 `<id>-<slug>.md`；
  - 生成的卡若未通过 C001/C008/C005 等，保留在项目卡片目录并在缺陷详情中展示校验错误，允许用户就地编辑后重新 `card check`；`start` 时才强制全部通过；
  - 卡片编辑复用 `CardEditor` / `CardDrawer`。

### 4.2 DAG、AgentFlow 与 Token

- **缺陷 DAG**（可在二期完整实现，一期先支持默认链和卡片 `depends_on`）：
  - 复用 requirement DAG 的 schema 与纯校验引擎，存储到 `.gatelane/bugs/<id>/dag.yaml`；
  - 前端复用 DAG 编辑器画布组件（将 `RequirementDagView` 中与实体无关的节点/边/布局/校验逻辑抽为共享组件或传入实体适配器）；
  - 缺陷 DAG 可选 `startMode: manual`、`tokenQuota` 复用现有整条 DAG Token 限额机制；校验不通过阻止 `start`。
- **AgentFlow**：
  - 现有 [bugfix-standard.yaml](file:///c:/Users/stuart/gatelane/templates/flows/bugfix-standard.yaml) 已是「复现计划 → 修复 → 自检 → AI 评审 → 门禁 → 人工评审 → 合并」；
  - 更新模板提示词，新增 `templates/prompts/bugfix-plan.md`（先写失败回归用例/最小修复/影响面）、`bugfix-review.md`（重点检查根因、回归测试、范围扩散），更新 `bugfix-standard.yaml` 引用；`gatelane init` / prompts sync 释放；
  - 核对 `when.cardType: [bugfix]` 与触发条件 `on_dispatch`，确保 bugfix 卡被派发时自动匹配该流程。
- **Agent 角色/模型/Token**：直接复用现有角色配置、卡片角色分配、`agent report` 与额度校验；`bugfix` 卡在任务卡列表里显示来源缺陷并继承角色分配；缺陷事件进入现有 events 流，Token 消耗继续由运行时统计。

### 4.3 verify / gate / 人工验证

- 直接复用卡片验证（`verify`）、门禁（`gate pr/staged`）、人工验证（`card_human_verified`）与卡片状态链；
- `submit-verify` 检查卡片最新的 `verify.json` 通过；`merge-branch` 检查全部关联卡 done + 人工验证；
- 关闭阶段不再重新执行 git 操作，只校验证据与合并记录，保证「只信证据」。

---



## API、CLI、事件与导出契约


### 5.1 CLI（`gatelane bug ...`，均支持 `--json` / `--no-color` / 退出码 0/1/2/3）

```text
gatelane bug list [--project <id>] [--status <s>] [--severity <s>] [--q <kw>]
gatelane bug show <id>
gatelane bug new --title ... --project ... --severity ... [--fix-mode ...] [--env ...] [--repro-file <file>] [--ddl ...]
gatelane bug save <id> [--file <md>] [--title ...] [--severity ...] [--owner ...] [--repro-verified] [--root-cause ...] [--repro-command ...]
gatelane bug confirm <id> [--owner <name>] [--severity S1..S4] [--fix-mode standard|hotfix]
gatelane bug reject <id> --reason "..."
gatelane bug duplicate <id> --of <bug-id> --reason "..."
gatelane bug wontfix <id> --reason "..."
gatelane bug analyze <id>                       # confirmed → analyzing
gatelane bug split <id> [--cards N] [--write-scope f1,f2] [--verify-cmd "..."] [--json]
gatelane bug start <id>
gatelane bug submit-verify <id>
gatelane bug reject-verification <id> --reason "..."
gatelane bug merge-branch <id>
gatelane bug close <id> --by <acceptor> --fixed-version <v> --root-cause <category> [--note ...]
gatelane bug reopen <id> --reason "..."
gatelane bug branch <id> [--set <branch> | --clear]
gatelane bug branch-create <id> --name "..."
gatelane bug ddl <id> [--set "..."] [--clear]
gatelane bug check <id>                         # 输出 blockers / 允许动作
```

卡片级操作继续走现有 `gatelane card ...`、`gatelane verify`、`gatelane gate ...`，不新增重复命令。

### 5.2 Board API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/bugs?project=&status=&severity=&q=` | 缺陷列表（含项目名、进度、DDL、负责人、分支） |
| POST | `/api/bugs` | 新建缺陷 |
| GET | `/api/bugs/:id` | 详情：字段、正文、关联卡、分支状态、allowed/allowedReasons/blockers/nextHint |
| PUT | `/api/bugs/:id` | 保存可编辑内容 |
| POST | `/api/bugs/:id/confirm` / `reject` / `duplicate` / `wontfix` | 分诊动作 |
| POST | `/api/bugs/:id/analyze` | confirmed → analyzing |
| POST | `/api/bugs/:id/split` | 生成 bugfix 卡（支持多张/范围/验证命令） |
| POST | `/api/bugs/:id/start` | 进入 fixing |
| POST | `/api/bugs/:id/submit-verify` / `reject-verification` | 验证流转 |
| PUT | `/api/bugs/:id/ddl` | 手动填写/清除 DDL |
| GET/PUT/POST | `/api/bugs/:id/branch`、`/branch/create`、`/branch/merge` | 分支管理（合并写 merged_at） |
| POST | `/api/bugs/:id/close` / `reopen` | 关闭/重开 |
| GET/PUT | `/api/bugs/:id/dag`（二期） | 缺陷 DAG 读取/保存/校验 |
| GET | `/api/cockpit` | 扩展 `bugs` 统计与每日 bug 事件 |

新增路由遵循现有安全头、统一 JSON 外壳、单队列写与写后 SSE 刷新；错误通过现有 `GatelaneError` / `dagError` 映射。

### 5.3 事件模型

在 [event.ts](file:///c:/Users/stuart/gatelane/src/core/model/event.ts) 增加事件名：

```text
bug_created, bug_updated, bug_confirmed, bug_rejected, bug_duplicated, bug_wontfix,
bug_analysis_started, bug_cards_created, bug_fix_started, bug_verify_submitted,
bug_verification_failed, bug_branch_merged, bug_closed, bug_reopened, bug_ddl_set
```

事件写入 `.gatelane/metrics/events.jsonl`，只追加不改写；[daily.ts](file:///c:/Users/stuart/gatelane/src/core/metrics/daily.ts) 增加每日 `bugsCreated / bugsClosed / bugsReopened / bugsVerified` 字段；驾驶舱与 retro 直接消费这些事件。

### 5.4 导出

复用 [export service](file:///c:/Users/stuart/gatelane/src/adapters/export/service.ts)：
- 单缺陷 Markdown 下载（`bug.md` + 关联卡清单）；
- 项目导出与工作台导出附带 `bugs/` 目录；导出 frontmatter 保持完整（含 DDL、分支、根因、修复版本）。

---



## 前端 UI/UX 设计


沿用现有设计系统（[styles.css](file:///c:/Users/stuart/gatelane/web/src/styles.css) 变量、夜晚/白天主题、固定顶栏 80px / 页签 35px、搜索与分页统一组件、卡片风格；表单输入不加示例占位文案，用标签与辅助说明）。

### 6.1 导航与项目页

- [TopBar.tsx](file:///c:/Users/stuart/gatelane/web/src/components/TopBar.tsx) 项目页签变为：**需求列表 ｜ 缺陷列表 ｜ DAG 列表 ｜ 任务卡列表**；
- 全局顶栏保持：驾驶舱 ｜ 项目管理 ｜ Agents ｜ Skills；
- 新增项目路由/视图 `BugListView`；`App.tsx` 路由增加缺陷新建/详情，驾驶舱条目支持跳转缺陷详情并可返回驾驶舱。

### 6.2 缺陷列表页（`BugListView`）

- 复用项目基础信息区域（抽取公共 `ProjectInfoBanner`，避免与需求列表重复实现）；
- 工具栏：状态筛选、严重级别筛选、搜索框（标题 / ID / 负责人 / 环境 / 根因 / DDL）、刷新、`＋ 新建缺陷`；
- 列表行卡片：`bug-0001`、严重级别徽章（S1 红 / S2 橙 / S3 黄 / S4 灰）、状态徽章、标题、所属项目、负责人、环境/版本、DDL 徽章（剩余天数/逾期）、修复进度 `bugfix 卡 done/total`、分支 chip；
- 统一分页组件（10/20/50），搜索/筛选变化回到第 1 页；
- 行点击进入缺陷详情；hover 预取详情（复用 `prefetchRequirement` 同款缓存策略）。

### 6.3 新建缺陷页（`BugNewView` 或详情新建模式）

- 表单：标题、项目（默认当前项目）、严重级别 S1–S4、修复方式（standard / hotfix，选 hotfix 时提示仅 S1/S2）、报告人、负责人（可选）、环境、影响版本、复现步骤、期望结果、实际结果、证据/日志、关联需求（可选下拉）、DDL（可留空，复用日期格式校验提示）；
- 操作：保存草稿（→ `new` 详情页）/ 保存并确认（字段齐全时直接调用 `confirm`）。字段校验错误就地展示服务端错误信息；
- 不提供默认示例占位值。

### 6.4 缺陷详情页（`BugDetailView`）

- 面包屑 + 顶部摘要卡（沿用 `.req-summary-card` 视觉）：标题、严重级别、状态、修复方式、负责人、环境/版本、DDL（行内手动填写/修改/清除，复用需求 DDL 交互）、分支 chip、关联需求 chip、关联卡进度条（`done/total`、人工验证进度）、根因分类/修复版本（关闭后展示）；
- 阻塞与下一步提示条：直接消费详情返回的 `blockers` / `nextHint` / `allowed`，不可用动作禁用并展示原因；
- 状态动作条按状态展示：
  - `new`：确认 / 拒绝 / 重复 / 暂不修复 / 编辑；
  - `confirmed`：开始复现定位（standard）或 生成修复卡并开始修复（hotfix）/ 编辑 / 分支管理；
  - `analyzing`：编辑复现与根因方案 / AI 辅助生成复现与定位建议 / 生成修复卡 / 选择或新建分支 / 开始修复；
  - `fixing`：查看关联卡 / 编辑关联卡 / 编排 DAG（二期）/ 提交验证；链接到任务卡列表筛选该缺陷；
  - `verifying`：显示关闭门禁清单（卡片完成、人工验证、回归 verify、分支合并、验收信息表单）；合并分支 / 验收通过并关闭 / 验证不通过（填原因退回修复中）；
  - `closed`：重新打开（必填原因）；
  - `rejected/wontfix`：重新打开；`duplicate`：查看主缺陷链接。
- 结构化区块：
  1. 复现信息卡：现象与影响、复现步骤、期望与实际、环境与证据（早期状态可编辑，用 Markdown 编辑器）；
  2. 根因与修复方案卡：根因分类、根因分析、修复与回归方案、`repro_command`、已复现勾选；
  3. 修复任务卡列表：复用需求详情的关联卡卡片样式/编辑抽屉，支持搜索 + 分页，展示 card check 错误与 C008/C015 提示；
  4. 分支管理卡：复用需求分支交互（选择/新建/合并），合并按钮在 `verifying` 可用；
  5. 变更时间线：按 bug 过滤事件（创建、确认、分析、开始修复、验证提交、合并、关闭、重开）。
- AI 辅助：调用现有 AI 命令接口，生成复现/根因/回归测试建议并插入对应区块草稿，需人工保存确认；失败时保持可用并展示错误。

### 6.5 任务卡列表与编辑器

- `TaskCardListView` 分组逻辑扩展：带 `bug` 字段的卡归入「缺陷 bug-0001 · 标题」分组，点击缺陷标记跳转缺陷详情；支持筛选「全部 / 需求卡 / 缺陷卡」；
- 卡片抽屉/编辑器展示缺陷来源徽章、C008/C015 规则提示；不改变原有 feature 卡编辑与状态流转。

### 6.6 响应式与状态

- 缺陷列表/详情沿用现有 `ws-main` 容器与搜索/分页组件；页面高度稳定，不新增顶栏高度变化；
- 白天/夜晚主题所有新徽章、进度条、按钮使用 CSS 变量；
- 空状态、加载骨架、错误提示与需求页风格一致。

---



## 驾驶舱与指标扩展


扩展 [cockpit service](file:///c:/Users/stuart/gatelane/src/adapters/cockpit/service.ts) 与前端 `CockpitView`：

- KPI/面板新增「缺陷修复」：
  - 未关闭缺陷总数，按严重级别分布（环形图/柱图）；
  - 状态分布（待分诊/已确认/复现定位/修复中/待验证）；
  - DDL 逾期与 3 天内到期数量（复用需求 DDL 计算展示）
  - 修复周期（关闭时间 − 创建时间）趋势/平均值、重开率；
  - 进行中缺陷列表（严重级别、状态、负责人、关联卡进度、DDL，点击进入缺陷详情）；
- 每日执行轨迹：`aggregateDailyExecution` 增加缺陷新建/确认/关闭/重开计数，堆叠柱与每日明细表新增缺陷列；
- `GET /api/workspace` 项目摘要与 `GET /api/cockpit` 增加缺陷统计字段，保持旧字段兼容。

---



## 模块清单与预计改动文件


| 层 | 新增 | 修改 |
| --- | --- | --- |
| core | `src/core/bug/model.ts`、`parse.ts`、`status.ts`；`src/core/rules/bug/rules.ts`（B001–B006）；`src/core/shared/deadline.ts`（DDL 纯函数提取） | `src/core/model/card.ts`（`bug` 字段）、`src/core/rules/card/rules.ts`（C015）、`src/core/rules/gate/rules.ts`（G012）、`src/core/model/event.ts`、`src/core/metrics/daily.ts`、`src/core/requirement/model.ts`（引用共享 DDL） |
| adapters | `src/adapters/bug/store.ts`、`service.ts`、`branch.ts`（或复用泛化分支）、`cardGen.ts` | `src/adapters/workspace.ts`（`bugsDir`）、`src/adapters/git/branches.ts` / `requirement/branchService.ts`（抽取共享逻辑）、`src/adapters/export/service.ts`、`src/adapters/cockpit/service.ts`、`src/adapters/card/*`（卡片 `bug` 字段解析/写入） |
| board | — | `src/board/server/routes.ts`、`server.ts`（缺陷路由与上下文）、`api/types.ts`（若需要） |
| cli | `src/cli/commands/bug.ts` | `src/cli/index.ts` 注册命令 |
| templates | `templates/bug/`（缺陷单模板）、`templates/prompts/bugfix-*.md` | `templates/flows/bugfix-standard.yaml`、init 相关模板释放 |
| web | `web/src/views/BugListView.tsx`、`BugDetailView.tsx`、`BugNewView.tsx`、`web/src/components/ProjectInfoBanner.tsx`、`web/src/components/BranchCard.tsx`（从需求页抽取共享） | `App.tsx`、`ProjectView.tsx`、`TopBar.tsx`、`TaskCardListView.tsx`、`CardDrawer.tsx` / `CardEditor.tsx`、`CockpitView.tsx`、`CockpitCharts.tsx`、`api/types.ts`、`api/client.ts`、`styles.css`、`RequirementDetail.tsx`（抽取共享组件） |
| docs | `docs/bug-workflow.md`（可选详细规范） | `docs/GateLane-开发文档.md`、`AGENTS.md`（规则表与模块表）、`CHANGELOG.md` |
| tests | `tests/unit/bug/*`、`tests/integration/bug.test.ts` | `tests/unit/card/*`（C015）、`tests/unit/gate/*`（G012）、`tests/unit/metrics/daily.test.ts`、`tests/integration/cockpit.test.ts`、`tests/unit/requirement/requirement.test.ts` |

> 规则 ID 与文档需同步：新增 B 域及 C015/G012 必须先更新基线文档和 `AGENTS.md` 规则索引，再写实现与测试。

---



## 测试与验收方案


### 9.1 单元测试（纯逻辑）

- `core/bug/model` + `parse`：frontmatter 往返、未知字段保留、正文逐字节保留、非法枚举/severity/fix_mode、DDL 规范化与共享函数复用；
- `core/bug/status` + B001–B006：每条规则正/反用例；`hotfix` 仅 S1/S2；`reopen` 清字段与计数；`duplicate` 校验；
- C015：bugfix 卡缺 `bug`、关联不存在、同时填 `requirement`、缺根因/回归测试；
- G012：bugfix diff 无测试文件 error、有测试文件/回归命令通过、非 bugfix 不受影响；
- `daily`：bug 事件按日聚合、零填充、跨月范围。

### 9.2 集成测试（临时 git 仓库 + 临时工作台，Board API + CLI 双路径）

1. 完整闭环：`new → confirm → analyze → split → branch create → start → 卡片流转/验证/人工验证 → submit-verify → merge-branch → close`；断言 frontmatter、事件流、`linked_cards`、分支 `merged_at`；
2. 拒绝 / 重复 / 暂不修复 / 重新打开（closed、rejected、wontfix、duplicate 不可重开）；
3. 门禁阻断：无分支、非 git 项目、无修复卡、card check 未过、未复现、未人工验证、未合并、缺验收人/根因/修复版本分别给出精确 error 与退出码；
4. `hotfix` 快速通道：confirmed 直达 fixing，断言跳过 analyzing 但同样校验分支/卡/门禁/人工验证/合并/验收；
5. 分支合并冲突/非 git 项目提示；DDL 设置与列表/详情/驾驶舱展示；
6. 与现有需求流程、卡片状态流、导出、Cockpit API 兼容回归。

### 9.3 前端验证

- `pnpm --dir web build`、`pnpm typecheck`、`pnpm build`；
- 浏览器验证：缺陷列表搜索/状态级别筛选/分页、新建表单、详情各状态动作按钮与禁用原因、DDL 编辑、分支管理、任务卡缺陷标记与跳转、驾驶舱缺陷面板、夜晚/白天主题、2560/1280/500 宽度无横向溢出、顶栏/页签高度恒定；
- 全量 `pnpm test` 保持通过（含既有 50 个测试文件）。

---



## 需要确认的默认项


以下默认已写入方案，如无异议我将按阶段 1 开始实现：

1. 缺陷采用独立对象（方案 A），严重级别 S1–S4 + `fix_mode: standard|hotfix`；
2. 关闭必须满足「全部卡 done+人工验证 + 回归 verify 通过 + 分支已合并 + 验收人/根因分类/修复版本齐全」；
3. 支持 S1/S2 的 hotfix 快速通道（跳过 analyzing，其余门禁不跳过）；
4. 缺陷可选关联已有需求。

如需调整其中任一项（例如关闭不强制要求分支已合并、或一期不做 DAG 编辑），告诉我后我再细化对应阶段并开始编码。

## 拆卡约束

# Prompt · 需求拆卡（requirement-split-cards）

你是 GateLane 的 Tech Lead。请把下方「需求文档（已确认）」拆解为可直接导入 GateLane 的多张任务卡（Markdown）。

## 输入与边界

- 输入就是本指令包中「需求文档（已确认）」的完整内容；不需要也不要去读取 `.gatelane/specs/`（需求拆卡不依赖 spec 文件）。
- 只输出拆卡结果，不修改代码、不修改需求文档、不修改规格；不要执行 git 或测试命令。
- 不要照抄本文件里的任何示例或占位 ID；必须使用与「项目已有任务卡 ID」不冲突的新 ID（例如 F1、F2… 或 R10…）。
- 不要用代码围栏包裹整份拆卡结果；每张卡的 frontmatter 必须以独立一行 `---` 开始。

## 卡片格式（每张卡 = frontmatter + Markdown 正文）

frontmatter 必须包含以下字段：

- `id`: 新卡 ID（字母开头，仅字母数字下划线连字符，不超过 32 字符）
- `title`: 卡片标题
- `type`: 只用 contract / feature / refactor / docs / integration（本需求是开发需求，不要用 bugfix）
- `status`: backlog
- `risk`: low / medium / high（risk=high 时必须填写 `reviewer`）
- `size`: S / M / L（size=S 时 AC ≤ 3 且 write_scope ≤ 3）
- `depends_on`: 依赖的卡 ID 数组（只能依赖本项目已有卡或本次拆出的卡；无依赖写 []）
- `write_scope`: 允许修改的文件/glob 数组（实现类卡必填，不能为空）
- `read_only`: []
- `contract_refs`: []
- `acceptance`: 验收标准数组（1–7 条），每条为 `{ id: AC1, text: 可判定的结果, verify: "cmd:<下标>" 或 "manual" }`；不要用 `acceptance_criteria` 字段名；text 不能含主观词（良好、流畅、合理、稳定、快速、友好、完善、清晰、灵活、美观等）
- `verify_commands`: 验证命令数组（实现类卡至少 1 条，必须真实可执行，例如 pnpm test / pnpm typecheck / pnpm --dir web build）；`cmd:<下标>` 必须指向该数组中的有效下标
- `out_of_scope`: 至少 1 条明确不做的事项
- `estimated_files`: 预估改动文件数（不超过 10，过大请拆卡）
- `requirement`: 可省略（提交时系统会自动写入当前需求 ID；若填写必须是当前需求 ID）
- 不要设置 `bug` 字段（`bug` 字段仅用于缺陷修复卡，需求拆卡不要使用 type: bugfix）

## 拆分约束

- 若需求涉及接口/共享类型/路由/错误码，第一张卡应为 `type: contract` 的契约卡（放第 1 波）。
- 垂直切片：每张卡是一个可独立合并、可独立验证的垂直切片，不要按「先库、再接口、再前端」横切。
- 同波（同层）并行卡的 `write_scope` 不得相交；共享文件（如路由总表、package.json、CHANGELOG.md）归契约卡或最后的集成卡。
- 每卡单一目的；AC 与正文中的验收标准一致；正文建议包含：目标与背景、实现要点、边界与失败路径、验证方式。
- 依赖关系必须无环；不要依赖不存在的卡 ID。

## 输出与提交方式（必须按此执行，否则需求页会一直等待）

- 把多卡 Markdown 直接写入 `.gatelane/requirements/<需求ID>/split-result.md`（推荐）；或先写入临时文件再执行 `gatelane requirement submit-split <需求ID> <file>`。
- **不要**直接执行 `gatelane card import ...` / `--requirement` 把卡片写进任务卡目录：那样不会出现在需求页的「拆卡结果」中，看板会一直显示等待。
- split-result.md 中只放多卡 Markdown（可带总标题与末尾依赖分层说明；每张卡之间用空行分隔）。
- 提交后看板需求页每 1.5 秒自动检查，也可点「刷新」立即读取。

## 项目已有任务卡 ID（新卡 ID 必须避开，不可复用）

- R1、R2、R3、T1、T10、T11、T12、T13、T14、T15、T16、T17、T18、T19、T2、T20、T21、T22、T3、T4、T5、T6、T7、T8、T9
- 本次拆出的所有卡片 ID 不得与上述 ID 重复，也不得照抄指令包中的任何示例 ID。

## 输出与导入方式

- 输出：多卡 Markdown，每张卡以 `---` frontmatter 开头；frontmatter 的 `requirement` 可省略（系统提交时会自动写入 `requirement: req-0003`），若填写必须等于 `req-0003`。
- **不要照抄本指令包里的示例骨架**；正式卡片必须使用与目标项目已有卡不冲突的 ID。
- 方式 A（推荐，无需复制粘贴）：把拆卡结果写入 `.gatelane/requirements/req-0003/split-result.md`（或执行 `gatelane requirement submit-split req-0003 <file.md>`），看板需求页会自动列出候选任务卡，直接勾选并审核后导入。
- 方式 B：`gatelane requirement import-cards req-0003 --select <卡ID,...>` 只导入拆卡结果中被选中的卡片。
- **不要直接执行 `gatelane card import` 导入卡片文件**（请只提交 split-result.md）；人工勾选导入后系统才会把卡片文件写入：gatelane/.gatelane/cards/<id>-<slug>.md。
- 导入后：在看板里审阅/编辑任务卡 → 编辑 DAG → 点击「开始执行」。
