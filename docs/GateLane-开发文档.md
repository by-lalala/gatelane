# GateLane（闸道）开发文档

> **GateLane（闸道）**：给多 Agent 开发修一条闸道——先对齐、再过闸、后合流。把「粗需求 → 规格 → 任务卡 → DAG → 派单 → 门禁 → 验收 → 归档复盘」变成一组可执行命令
>
> 文档版本：v1.5 ｜ 日期：2026-12-20 ｜ 状态：开发基线（v1.1 看板与 DAG 手动编排；v1.2 Agent 槽位与 dsh / TRAE 宿主适配；v1.3 AgentFlow 双层编排边界，见 15.9；v1.4 多 Agent 对齐保障与粒度一致性，见 6.10；v1.5 更名为 GateLane）
>
> 名称体系：产品名 **GateLane（闸道）** ｜ CLI / 包名 `gatelane`（原 `devflow`）｜ 数据目录 `.gatelane/` ｜ dsh 适配插件 `dsh-gatelane` ｜ Tagline：*Guardrails and lanes for multi-agent development.*
>
> 名称状态：`gatelane` 于 2026-12-20 初查 npm 未被占用；正式发布前仍需核对 GitHub、npm scope、商标与 dsh 插件命名规范。

---

## 目录

- [1. 项目概述](#1-项目概述)
- [2. 使用场景与流程总览](#2-使用场景与流程总览)
- [3. 总体设计](#3-总体设计)
- [4. 数据模型与文件规范](#4-数据模型与文件规范)
- [5. 功能规格与 CLI 命令](#5-功能规格与-cli-命令)
- [6. 核心算法与规则](#6-核心算法与规则)
- [7. CLI 规格与完整示例会话](#7-cli-规格与完整示例会话)
- [8. Prompt 模板与 Agent / Skill / CI 适配](#8-prompt-模板与-agent--skill--ci-适配)
- [9. 非功能性需求](#9-非功能性需求)
- [10. 技术架构与仓库结构](#10-技术架构与仓库结构)
- [11. 开发里程碑](#11-开发里程碑)
- [12. 测试与自用评估方案](#12-测试与自用评估方案)
- [13. 风险与应对](#13-风险与应对)
- [14. 作品化与面试展示](#14-作品化与面试展示)
- [15. 本地看板与 DAG 手动编排](#15-本地看板与-dag-手动编排)
- [附录 A–G](#附录)

---

## 1. 项目概述

### 1.1 背景与问题

用单个 AI 写代码时，问题主要是「写得对不对」；用多个 Agent 并行开发时，问题变成三类：

1. **输入不齐**：需求模糊、验收标准缺失，AI 只能靠猜，返工多。
2. **协作失控**：多张卡同时改同一批文件、共享契约对不齐、PR 积压、最后大批量合并。
3. **验收靠嘴**：Agent 说「已完成/测试通过」就合入，没有证据、没有范围约束、没有回归。

现有工具（Claude Code / Codex / Cursor / Kiro / TRAE / Spec Kit / Taskmaster / 看板类工具）分别解决了隔离、并行、看板、PR 审阅或「规格 → 任务」，但几乎没有工具把**任务卡质量、契约冻结、DAG 分层与文件冲突、WIP 拉动、验收证据对账、复盘回写规则**做成一条可执行的规则链。

### 1.2 定位

> **gatelane = 一个跑在仓库里的「流程与质量门禁层」CLI + 一块本地看板。**

```text
Agent 负责「写代码」        gatelane 负责「什么时候能开工、能不能合并、有没有证据、教训有没有留下来」
本地看板 负责「现在谁在干活、在干什么、依赖怎么排」（只观察 + 编排名，不替你做审批）
```

- 不造模型、不做 Agent 运行时、不做云端/多人看板、不做多租户。
- 复用现有 Agent（TRAE / Claude Code / Codex 等）作为执行层，用 worktree + 分支做隔离。
- 默认**本地运行、离线可用、零遥测**；只依赖系统 `git` 与 Node.js；看板只监听 `127.0.0.1`。
- 本地看板（第 15 章）：实时观察「几个 Agent 在工作、各自在做什么」，并可**手动拖拽任务卡 DAG 的依赖边**（即时环/冲突校验）。

### 1.3 目标与非目标

| 目标（本版本要做） | 非目标（明确不做） |
| --- | --- |
| 规格结构化与冻结（人审后用命令签字） | 自动替人拍板需求 |
| 任务卡模板 + DoR 校验 + AI 拆卡结果导入 | 内置大模型、自建 Agent 运行时 |
| 从任务卡构建 DAG：环检测、分层、关键路径、文件所有权冲突检测 | 通用图数据库/调度平台 |
| 生成派单包与 worktree/分支 | 云服务、账号体系、多人协作看板 |
| 验收证据采集 + PR 门禁（范围 / 测试 / 契约 / 证据 / 密钥 / 残留） | 替代人工 Code Review |
| 事件日志、指标、复盘草稿、归档 | 计费、多租户、企业权限系统 |
| **本地看板**：实时显示工作中 Agent 数量与各自任务/步骤；手动编辑 DAG 依赖并即时校验 | 在板上审批/合并/改状态；通用项目管理（甘特图、工时、权限） |
| **AgentFlow 模板**（卡内角色步骤：谁做、交付物、回退上限、人工确认，见 15.9） | 通用工作流平台、可视化流程编辑器、定时/云端调度 |
| 提供 Prompt 模板 + Skill 壳 + GitHub Action 模板 | 绑定某一个 Agent 或模型厂商 |

### 1.4 设计原则

1. **Repo-native**：所有状态都是仓库里的 Markdown / YAML / JSONL 文件，随代码版本管理，人可读、Git 可 diff、AI 可读写。
2. **单一事实来源**：规格、任务卡、证据各只有一份；其他位置只放引用。
3. **确定性优先，LLM 只做草稿**：拆卡、补规格、生成复盘建议由 Agent 按 Prompt 完成；**校验、判定、排期、门禁全部是确定性规则**，同输入同输出。
4. **只信证据**：口头声明无效；门禁只认命令退出码、带 HEAD 的记录、人工签字。
5. **渐进严格度**：每条规则可配 `advisory（只提示）/ warn（警告）/ block（阻断）`，默认从温和档位起步，防止门禁太严没人用。
6. **最小依赖**：核心只依赖 `git` 和 Node.js；不强制联网。
7. **可被绕过必先可审计**：任何 `--force` 覆盖都必须写入事件日志并注明原因，方便复盘。
8. **观察与门禁分离**：看板只做观察与 DAG 编排（依赖边与布局），不承接审批、状态流转与合并；看板对依赖的任何修改都复用 `core/dag` 同一套校验（环、冲突）并做并发保护，不能成为绕过门禁的入口。

### 1.5 成功标准

| 维度 | 判据 |
| --- | --- |
| 自用提效 | 自己连续使用 ≥ 4 周；一次通过率上升、返工次数下降、合并冲突次数下降（见 12.4 评估方案） |
| 可用性 | `init → spec → card → dag → dispatch → verify → gate → archive` 全流程在同一示例仓库中跑通 |
| 看得见 | 本地看板可实时看到「工作中 Agent 数量、各自卡与当前步骤」；在 DAG 视图拖拽增删依赖，环/冲突等非法操作被即时阻止或标注 |
| 面试作品 | 有架构图、可演示的失败拦截 + 看板编排 Demo、一条命令可复现的示例、真实前后数据对比 |

---

## 2. 使用场景与流程总览

### 2.1 目标用户

- 主要用户：**你自己**（个人开发者 / 小团队 Tech Lead），同时使用 1–3 个编码 Agent。
- 次要用户：想落地 AI 开发规范的同行（通过开源仓库获取）。

### 2.2 端到端流程（本工具支持的全部环节）

```text
① 粗需求                 gatelane spec new <id> --from rough.md
        ↓
② AI 补全 + 提问          [Prompt: spec-clarify.md]  → 人工回答
        ↓
③ 人审规格 + 冻结        gatelane spec check <id> → gatelane spec approve <id>
        ↓
④ AI 拆卡                 [Prompt: split-cards.md] → gatelane card import
        ↓
⑤ 人审任务卡 + 拍 DAG     gatelane card check → gatelane dag check / dag show
        ↓
⑥ 按波次派单（WIP 拉动）   gatelane next → gatelane dispatch <id>
        ↓
⑦ Agent 执行              [worker 在 worktree 中按派单包工作 + Prompt: plan/execute]
        ↓
⑧ 自证 + 门禁             gatelane verify <id> → gatelane gate pr --card <id>
        ↓
⑨ 评审 → 合并 → 回归      gatelane card move ... reviewed / merged（CI 跑 gate）
        ↓
⑩ 归档 + 复盘回写          gatelane archive --done → gatelane retro → gatelane metrics
```

> 全程可另开一个终端运行 `gatelane board`：看板实时显示几个 Agent 在工作、各自在做什么，并可手动拖拽编排任务依赖（见第 15 章）。Agent 的阶段上报由派单包中的 `gatelane agent report` 或 `gatelane agent watch` 包装完成。

### 2.3 贯穿示例：订单列表导出 CSV

文档全程用一个示例仓库 `order-service` 贯穿，共 6 张卡、4 个波次：

| 卡 | 类型 | 波次 | 依赖 | 内容 |
| --- | --- | --- | --- | --- |
| T1 | contract | L1 | — | 契约卡：规格补全、类型、CSV 列定义、错误码 |
| T2 | feature | L2 | T1 | 后端导出核心 + 单测 |
| T3 | feature | L2 | T1 | 前端导出按钮与状态 + 测试 |
| T4 | feature（risk=high） | L3 | T2 | 权限与审计（403、审计日志） |
| T5 | docs | L4 | T4 | 文档 / CHANGELOG |
| T6 | integration | L4 | T3, T4 | 挂载路由、E2E、全量回归 |

关键路径：`T1 → T2 → T4 → T6`。

---

## 3. 总体设计

### 3.1 架构

```text
┌──────────────────────────────────────────────────────────────────────┐
│ 入口层  cli/  ·  board/（本地 Web 看板，仅监听 127.0.0.1）              │
│  CLI：init · spec · card · plan · dag · dispatch · verify · gate      │
│       review · status · next · metrics · retro · archive · hooks     │
│       ci · agent · board · flow                                      │
│  Board：看板视图 · Agent 实时面板 · DAG 编辑器（拖拽增删依赖边）          │
├──────────────────────────────────────────────────────────────────────┤
│ 领域层  core/（CLI 与 Board 共用同一套逻辑）                             │
│  spec · card · dag · flow · dispatch · verify · gate · metrics · retro│
│  agents（心跳/存活判定）· board（快照聚合、DAG 编辑校验与保存编排）        │
│  ├─ rules/      规则注册表（每个规则 id + 级别 + 检查函数）               │
│  └─ parsers/    Markdown+frontmatter / YAML / JSONL / unified diff    │
├──────────────────────────────────────────────────────────────────────┤
│ 适配层  adapters/                                                     │
│  git（execa 调系统 git）· worktree · fs-watch · sse · github-action ·  │
│  prompts · agent launcher / watcher（可选）· llm（可选，默认关闭）       │
├──────────────────────────────────────────────────────────────────────┤
│ 存储层  仓库内 .gatelane/（cards/specs/events/runtime/generated）+ .git │
└──────────────────────────────────────────────────────────────────────┘
```

**一条铁律**：`core/` 不直接读写终端、git 或 HTTP，只接受纯数据输入、返回结果对象；`cli/`、`board/` 与 `adapters/` 负责 I/O。看板的校验与计算必须调用 `core/dag` 等同一套领域逻辑，不得在前端或服务端重写一套。这样核心规则可以用纯单元测试覆盖。

### 3.2 模块职责

| 模块 | 职责 | 主要输出 |
| --- | --- | --- |
| `core/spec` | 规格解析、lint、版本冻结 | `SpecCheckResult` |
| `core/card` | 任务卡解析、DoR 校验、状态机迁移 | `CardCheckResult`、状态事件 |
| `core/dag` | 建图、环检测、分层、关键路径、冲突检测 | `DagModel`（waves / criticalPath / conflicts） |
| `core/dispatch` | 就绪检查、WIP 检查、派单包渲染、worktree 指令 | `DispatchPacket` |
| `core/verify` | 执行验证命令、采集证据、AC 对账 | `evidence/<id>/verify.json` |
| `core/gate` | PR diff 分析 + 各门禁规则判定 | `GateReport`（Markdown + JSON） |
| `core/metrics` | 事件日志读写、指标聚合 | `MetricsSnapshot` |
| `core/retro` | 返工/失败汇总、复盘模板与回写建议 | `retro/<date>.md` |
| `core/agents` | Agent 运行态：读写心跳文件、存活判定（TTL）、状态聚合 | `runtime/agents/<id>.json`、`AgentRuntime[]` |
| `core/board` | 看板快照聚合；DAG 手动编辑的校验、差异计算与保存编排（复用 `core/dag`） | `BoardSnapshot`、`DagEditResult` |
| `core/flow` | AgentFlow 模板加载与校验（F001–F012）、步骤运行态与推进、`flow_step` 事件（见 15.9） | `.gatelane/flows/*.yaml`、`runtime/flows/<card>.json` |
| `board/server` | 本地 HTTP + SSE 服务、静态资源、文件监听（防抖）、并发保护、Host/Origin 校验 | REST / SSE API |
| `board/web`（源码在 `web/`） | 看板 / Agents 面板 / DAG 编辑器前端（Vite + React + React Flow） | 打包静态资源 `dist/board-web/` |
| `adapters/prompts` | 内置 Prompt 模板复制与变量替换 | `.gatelane/prompts/*.md` |
| `adapters/git` | branch / worktree / diff / HEAD 等 git 操作封装 | 结构化结果 |
| `cli/*` | 参数解析、退出码、终端输出、`--json` | 进程退出码 |

### 3.3 技术选型

| 项 | 选择 | 理由 |
| --- | --- | --- |
| 语言 | TypeScript 5.x（ESM） | 生态贴合 Markdown/YAML/GitHub/Action；迭代快；TS 类型即文档 |
| 运行时 | Node.js ≥ 20 | 跨 Windows/macOS/Linux；与前端/Agent 生态通用 |
| 包管理 | pnpm | 快、省空间；lockfile 稳定 |
| CLI 框架 | `commander` | 成熟、轻量、子命令清晰 |
| 数据校验 | `zod` | frontmatter / YAML / JSON 统一 schema 校验，错误信息可读 |
| YAML | `yaml` | 保留注释，round-trip 友好 |
| Markdown frontmatter | `gray-matter` | 标准解析 |
| 进程调用 | `execa` | 调 `git` 与验证命令，超时/流控制稳定 |
| Glob | `tinyglobby` + `picomatch` | 快、支持 Windows 路径归一化 |
| 终端着色 | `picocolors` | 极轻量 |
| 测试 | `vitest` | 快；适合 fixture 仓库与快照 |
| 构建 | `tsup` | 一行产出带 shebang 的 `dist/cli.js` |
| 分发 | `npx gatelane` / `npm i -g` / GitHub Action 复合调用 | 无需发布二进制 |
| 本地服务 | Node 内置 `http` + `fs.watch` + SSE | 零新增服务端依赖；单用户本地观察场景足够 |
| 看板前端 | Vite + React 18 + TypeScript + `@xyflow/react`（React Flow） | DAG 拖拽/连线开箱即用；静态构建产物随 CLI 分发，不进入核心运行时 |
| 实时推送 | SSE（Server-Sent Events） | 单向推送、实现比 WebSocket 简单、浏览器自动重连 |
| 外部依赖 | 仅系统 `git`（≥ 2.30） | Windows 用 Git for Windows 自带 bash 路径即可；看板不访问外网 |

> 备选：若后续希望单二进制分发，可将 `core/` 保持纯逻辑，替换 CLI 层为 Go，不影响本设计。

### 3.4 配置设计（`.gatelane/config.yaml`）

完整示例见 [附录 A](#附录-a-gatelaneconfigyaml-完整示例)。配置优先级：**命令行参数 > 环境变量（`GATELANE_*`）> `config.yaml` > 内置默认值**。配置解析失败返回退出码 2，并指出字段路径。

---

## 4. 数据模型与文件规范

### 4.1 仓库内目录布局

```text
<repo>/
├─ AGENTS.md                      # 给 AI 与人的项目规则（gatelane init 追加一段规范摘要）
├─ .gatelane/
│  ├─ config.yaml                 # 项目配置
│  ├─ specs/
│  │  └─ order-export.md          # 规格（frontmatter + 正文），冻结后只读
│  ├─ cards/
│  │  ├─ T1-order-export-contract.md
│  │  ├─ T2-order-export-backend.md
│  │  └─ ...
│  ├─ plans/
│  │  └─ T2.md                    # 计划文件（frontmatter: approved_by 等 + 正文）
│  ├─ evidence/
│  │  └─ T2/
│  │     ├─ verify.json           # 验证命令执行结果（gitignore，不提交）
│  │     └─ manual.yaml           # 人工确认的 AC（提交，供 CI 校验）
│  ├─ runtime/                    # 运行态（gitignore，不提交）
│  │  ├─ agents/T2.json           # 工作中 Agent 的状态/步骤/心跳（看板数据源）
│  │  └─ flows/T2.json            # 当前卡 AgentFlow 运行态（步骤/尝试次数）
│  ├─ flows/                      # AgentFlow 模板（提交；见 15.9）
│  │  └─ feature-standard.yaml
│  ├─ prompts/                    # init 释放的 Prompt 模板（可改）
│  │  └─ spec-clarify.md / split-cards.md / plan.md / review.md / retro.md
│  ├─ generated/                  # 生成物（gitignore）
│  │  ├─ dag.md / dag.json
│  │  ├─ dispatch/T2.md
│  │  ├─ gate/T2-<sha>.md / .json
│  │  ├─ board/layout.yaml         # DAG 编辑器节点坐标/视口（仅视图）
│  │  └─ status.md
│  ├─ metrics/
│  │  ├─ events.jsonl             # 追加写事件日志（提交，用于复盘与作品数据）
│  │  └─ snapshot.md              # 最近一次 metrics 输出（gitignore）
│  ├─ retro/
│  │  └─ 2026-12-20.md
│  └─ archive/
│     └─ arch-0001/               # 归档的 done 卡 + dispatch 摘要
├─ .gitignore                     # init 追加 .gatelane/generated/、.gatelane/runtime/、**/verify.json
└─ .github/workflows/gatelane-gate.yml   # ci init 生成
```

**哪些提交、哪些忽略**：

| 文件 | 提交？ | 原因 |
| --- | --- | --- |
| `config.yaml` / `specs/` / `cards/` / `plans/` / `prompts/` / `manual.yaml` / `events.jsonl` / `retro/` / `archive/` | 提交 | 团队共享的事实与历史 |
| `generated/`、`runtime/`、`evidence/*/verify.json` | 忽略 | 中间产物与运行态；`verify.json` 带 HEAD，避免过期文件入库造成混淆；`runtime/` 是本机 Agent 心跳 |
| `node_modules/` 等 | 忽略 | 常规 |

### 4.2 规格 `specs/<id>.md`

```markdown
---
id: order-export
title: 订单列表导出 CSV
version: 1
status: frozen            # draft | reviewed | frozen | changed
owner: stuart
approved_by: stuart
approved_at: 2026-12-20T10:30:00+08:00
---

## 1. 背景与问题
...
## 2. 目标 / 非目标
### 目标
### 非目标
## 3. 用户场景与验收标准
- Given ... When ... Then ...
## 4. 接口与数据契约
## 5. 边界与错误处理
## 6. 非功能性要求
## 7. 影响范围与风险
## 8. 验证计划
## 9. 待确认问题
（无）
## 10. 变更记录
- v1 (2026-12-20): 初版冻结
```

**版本规则**：`draft → reviewed` 表示人已审；`approve` 冻结为 `version: 1`、`status: frozen`；之后若需求变更，必须执行 `gatelane spec revise <id>` 把状态改为 `changed` 并 `version+1`，此操作会使引用旧版本的卡触发契约漂移检查（见 G003），需重新确认后再次冻结。

### 4.3 任务卡 `cards/<id>-<slug>.md`

YAML frontmatter + 正文（人读部分）。完整示例见 [附录 B](#附录-b任务卡完整示例t2)。

```yaml
---
id: T2
title: 后端导出 CSV 核心逻辑
type: feature                 # contract | feature | bugfix | refactor | spike | docs | integration | hotfix
status: ready                 # 见 4.5 状态机
risk: medium                  # low | medium | high
size: M                       # S | M | L（用于关键路径权重）
depends_on: [T1]              # 依赖卡 ID 列表
write_scope:                  # 允许写入的文件（相对仓库根，支持 glob；冲突检测的输入）
  - src/features/order-export/exportCsv.ts
  - src/features/order-export/exportCsv.test.ts
  - src/server/routes/order-export.ts
read_only:                    # 只读参考（给派单包用）
  - src/features/order-export/columns.ts
  - src/types/orderExport.ts
contract_refs:                # 引用的规格/契约版本
  - spec: order-export
    version: 1
acceptance:                   # 验收标准：1–7 条，可判定
  - id: AC1
    text: 按当前筛选条件导出 CSV，表头与顺序来自 columns.ts
    verify: "cmd:0"           # cmd:<verify_commands 下标> | manual
  - id: AC2
    text: 10,000 条以上自动分批，不一次性加载全部数据
    verify: "cmd:0"
  - id: AC3
    text: 空结果导出仅含表头的文件
    verify: "cmd:0"
  - id: AC4
    text: 失败时返回规格约定的错误码，不暴露堆栈
    verify: "cmd:0"
  - id: AC5
    text: 无权限用户调用导出返回 403
    verify: "manual"          # 由 gatelane ac confirm 人工签字
verify_commands:
  - npm test -- order-export
  - npm run typecheck
  - npm run lint
estimated_files: 3            # 可选，用于 C012 规模预警
out_of_scope:                 # 明确不做（DoR 必填）
  - 不改前端页面
  - 不新增依赖
  - 不改路由总表（由 T6 集成卡负责）
reviewer: null                # risk=high 时必填（专人评审）
plan:
  required: false             # 由 gatelane card check 计算并回写
  approved_by: null
  approved_at: null
---

## 目标与背景
...

## 边界与失败路径
...
```

### 4.4 计划文件 `plans/<id>.md`

```markdown
---
id: T2
card: T2
status: approved          # draft | approved
approved_by: stuart
approved_at: 2026-12-20T11:00:00+08:00
---
## 实施计划
1. 修改文件：src/features/order-export/exportCsv.ts ...
2. 先写失败测试 ...
3. 验证命令：npm test -- order-export
## 风险与应对
...
```

规则：卡进入 `planned` 前必须存在计划文件；`card check` 会校验「计划中列出的文件必须在 `write_scope` 内」（warning 级，防止派单前范围对不上）。

### 4.5 卡片状态机

```text
backlog ──(card check 全过)──→ ready ──(计划文件就绪 + 必审卡已签字)──→ planned
                                                                         │ dispatch（依赖完成 + WIP 有余量）
                                                                         ▼
                                                                   in_progress
                                                                         │ verify 通过（HEAD 一致）
                                                                         ▼
                                                                      verified
                                                                         │ 人工评审签字（reviewer）
                                                                         ▼
                                                                      reviewed
                                                                         │ gate 通过 + 人批准合并（合并动作可用 git/平台完成）
                                                                         ▼
                                                                       merged
                                                                         │ 文档同步确认
                                                                         ▼
                                                                        done ── archive ──→ 归档
任意状态 ──(说明原因)──→ blocked
in_progress / verified / reviewed ──(说明原因)──→ rejected
```

| 目标状态 | 必须满足（由 `card move` 强制校验） |
| --- | --- |
| `ready` | `card check` 无 error |
| `planned` | 存在 `plans/<id>.md`；若该卡需要人审计划（`plan.required`），必须有 `approved_by` |
| `in_progress` | 所有 `depends_on` 处于 `merged`/`done`；WIP 未超限；计划门满足（通常由 `dispatch` 自动完成迁移） |
| `verified` | 存在 `evidence/<id>/verify.json` 且 `passed=true` 且 `head_sha` 等于当前 HEAD；所有 AC 已覆盖 |
| `reviewed` | 已通过 `review record --by <name>` 记录评审人 |
| `merged` | 状态为 reviewed；存在针对当前 HEAD 的 `gate pr` 通过记录；记录合并人 |
| `done` | 状态为 merged（文档同步项由 gate G008 在合并前校验） |
| `blocked` / `rejected` | 必须提供 `--reason`，写入事件日志 |

**哪些卡需要人审计划**（`--by` 由人执行）：

- `type == contract` 的卡；
- `risk == high` 的卡；
- 配置 `plan.mode: first-and-risk` 时，**每个仓库/波次第一张被派单的卡**（由 `dispatch` 自动把 `plan.required` 置为 true）。

### 4.6 验证证据

**`evidence/<id>/verify.json`**（每次 `gatelane verify <id>` 覆盖写入，不提交）：

```json
{
  "card": "T2",
  "head_sha": "a1b2c3d4e5f6...",
  "branch": "feat/t2-order-export-backend",
  "started_at": "2026-12-20T11:20:00+08:00",
  "finished_at": "2026-12-20T11:21:05+08:00",
  "passed": true,
  "commands": [
    {
      "index": 0,
      "cmd": "npm test -- order-export",
      "exit_code": 0,
      "duration_ms": 3120,
      "output_tail": "Test Files  1 passed (1)\n     Tests  5 passed (5)"
    }
  ]
}
```

**`evidence/<id>/manual.yaml`**（提交，供 CI 校验）：

```yaml
card: T2
confirmations:
  - ac: AC5
    confirmed_by: stuart
    confirmed_at: 2026-12-20T11:30:00+08:00
    note: "手工以无权限账号点击导出/直接调接口，均返回 403"
```

**AC 覆盖规则**（G004 判定依据）：

- `verify: "cmd:<i>"` → `verify.json.commands[i].exit_code === 0` 且 `passed === true` 且 `head_sha === HEAD`；
- `verify: "manual"` → `manual.yaml` 中存在该 AC 的确认记录；
- 任何 AC 两者都没有 → 证据缺失（block）。

### 4.7 事件日志 `metrics/events.jsonl`

每行一个 JSON 对象，**只追加、不改写**，由 CLI 自动写入；它是所有指标和复盘的数据源。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `ts` | string（ISO 8601） | 事件时间 |
| `event` | string | 事件名，见下表 |
| `card` | string? | 关联卡 ID（规格事件可为空） |
| `data` | object | 事件附加数据（见下） |

**事件名与关键数据**：

| 事件 | 触发命令 | data 关键字段 |
| --- | --- | --- |
| `spec_approved` | `spec approve` | `spec`, `version`, `by` |
| `spec_revised` | `spec revise` | `spec`, `from_version`, `to_version` |
| `card_imported` | `card import` | `count`, `cards[]` |
| `card_status` | `card move` / `dispatch` | `from`, `to`, `by?`, `reason?`, `force?` |
| `plan_approved` | `plan approve` | `by`, `file` |
| `dispatched` | `dispatch` | `wave`, `worktree`, `branch` |
| `verified` | `verify` | `passed`, `head_sha`, `commands[] {cmd, exit_code, duration_ms}` |
| `gate_run` | `gate pr` | `passed`, `head_sha`, `block`, `warn`, `violations[]` |
| `review_recorded` | `review record` | `by`, `decision`, `note` |
| `archived` | `archive` | `count`, `archive_id` |
| `retro_created` | `retro` | `file`, `cards[]` |
| `agent_activity` | `agent report` / `agent watch` | `agent`, `state`, `step?`, `note?`, `exit_code?` |
| `dag_edited` | 看板 `PUT /api/dag` | `by: "board"`, `added[]`, `removed[]` |
| `flow_step` | `flow start/advance/abort`、`run_command` 结束、`wait_for` 事件到达 | `flowId`, `step`, `status`（started/passed/failed/waiting/escalated/completed/aborted）, `attempt`, `by?` |

### 4.8 运行态：Agent 心跳与看板布局

**`.gatelane/runtime/agents/<cardId>.json`**（gitignore，不提交；本机运行态，由 `agent report` / `agent watch` 写入）：

```json
{
  "card": "T2",
  "agent": "claude",
  "state": "working",
  "step": "实现 AC1–AC4 并运行单测",
  "note": "第 2 个增量",
  "branch": "feat/t2-order-export-backend",
  "worktree": "../order-service-wt-T2",
  "pid": 48213,
  "started_at": "2026-12-20T11:02:11+08:00",
  "heartbeat_at": "2026-12-20T11:14:30+08:00"
}
```

| `state` | 含义 | 计入「工作中」 | 写入方 |
| --- | --- | --- | --- |
| `claimed` | 已接单，尚未开始 | ✅ | `agent report` / `agent watch` |
| `planning` | 复述需求、写计划 | ✅ | `agent report` |
| `waiting_approval` | 等人工确认计划 | ❌（显示「待确认」） | `agent report` |
| `working` | 编码实现 | ✅ | `agent report` |
| `testing` | 写/跑测试 | ✅ | `agent report` |
| `verifying` | 跑 `gatelane verify` | ✅ | `agent report` |
| `blocked` | 阻塞/熔断，等人工 | ❌（显示「阻塞」） | `agent report` |
| `exited` | 已退出（附 `exit_code`） | ❌ | `agent watch` / `agent report` |

**存活判定**：`state ∈ {claimed, planning, working, testing, verifying}` 且 `now − heartbeat_at ≤ board.heartbeat_ttl_seconds` → **工作中**；超过 TTL 仍处于活跃态 → **失联（stale）**，不计入工作中但高亮提示；`exited` / `blocked` 不计数。看板在每个 TTL 周期重新判定一次。

**Agent 槽位（一共启动多少个 Agent）**：`agents.max_total` 定义全局并行 Agent 上限（默认 3；建议起步 2–4，匹配审查带宽），`agents.max_per_card` 默认 1。槽位占用判定：`occupied ⇔ runtime 文件存在 && alive && state ≠ exited`（`waiting_approval`、`blocked` 也占槽位，直到退出或心跳过期被回收）；`stale` 超过 TTL 自动释放槽位。看板顶栏同时显示「Agent 槽位 n/max（工作中 k）」；`dispatch` 在槽位已满时拒绝派单（`--force` 可越过并记入事件）。实际可并行数 = `min(agents.max_total, wip.in_progress, 审查带宽)`。

**`.gatelane/generated/board/layout.yaml`**（gitignore，仅视图状态，不是事实来源）：

```yaml
version: 1
viewport: { x: 0, y: 0, zoom: 1 }
positions:
  T1: { x: 80, y: 80 }
  T2: { x: 340, y: 80 }
```

**卡片哈希**：看板快照为每张卡附带 `cardHash`（卡片文件内容的 SHA-256），用于 DAG 保存时的乐观并发控制（见 6.9、15.4）。

---

## 5. 功能规格与 CLI 命令

### 5.1 命令总览

| 命令 | 对应流程环节 | 一句话说明 |
| --- | --- | --- |
| `gatelane init` | 准备 | 初始化 `.gatelane/`、模板、Prompt、AGENTS.md 片段、gitignore |
| `gatelane spec new/check/approve/revise/show` | ①–③ 规格 | 建规格、lint、人工签字冻结、需求变更 |
| `gatelane card new/check/import/list/show` | ④–⑤ 任务卡 | 建卡、DoR 校验、批量导入 AI 拆卡结果 |
| `gatelane plan show/approve` | ⑥ 计划门 | 查看/批准人审计划 |
| `gatelane dag build/show/check` | ⑤ 排期 | 建 DAG、输出波次与关键路径、检查冲突与环 |
| `gatelane next` | ⑥ 派单 | 按 WIP 与依赖推荐下一张可派单的卡 |
| `gatelane dispatch <id>` | ⑥ 派单 | 生成派单包、建 worktree/分支、迁移状态 |
| `gatelane verify <id>` | ⑧ 自证 | 跑验证命令、写证据、输出 AC 对账表 |
| `gatelane ac confirm <id> <ac>` | ⑧ 自证 | 人工确认 manual AC |
| `gatelane gate pr` | ⑧ 门禁 | 分析 diff 并按规则出报告（本地/CI 通用） |
| `gatelane review record <id>` | ⑨ 评审 | 记录评审结论（通过/打回） |
| `gatelane card move <id> <status>` | ⑨ 流转 | 带门禁校验的状态迁移 |
| `gatelane status` | 全局 | 终端看板：卡状态、WIP、阻塞、下一步 |
| `gatelane archive --done` | ⑩ 归档 | 归档已完成卡与派单摘要、清理临时文件 |
| `gatelane metrics` | ⑩ 度量 | 从事件日志聚合指标表 |
| `gatelane retro` | ⑩ 复盘 | 生成复盘草稿与规则/测试回写建议 |
| `gatelane board` | 全局观察 / 编排 | 启动本地看板：看板 + Agent 实时面板 + DAG 编辑器（仅 127.0.0.1） |
| `gatelane agent report/list/watch` | 执行观察 | 上报 Agent 当前步骤、查看谁在工作、包装命令自动上报起止 |
| `gatelane flow list/check/start/status/advance/abort` | 卡内编排 | 校验并运行 AgentFlow 模板（卡内角色步骤流水线；详见 15.9、5.17） |
| `gatelane hooks install` | 自动化 | 安装 pre-commit / pre-push 钩子 |
| `gatelane ci init` | 自动化 | 生成 GitHub Actions 门禁工作流 |

通用参数：`--json`（机器可读输出）、`--no-color`、`-v/--verbose`。所有命令退出码约定见 7.3。

### 5.2 `gatelane init`

- 创建 `.gatelane/{specs,cards,plans,evidence,generated,metrics,retro,archive,prompts}`；
- 写入 `config.yaml`（按 3.4 默认值）与 `prompts/*.md`；
- 若不存在 `AGENTS.md` 则创建，存在则**在末尾追加** `<!-- gatelane:begin --> ... <!-- gatelane:end -->` 摘要块（命令、目录、约定、门禁说明），重复执行不重复追加；
- 向 `.gitignore` 追加：`.gatelane/generated/`、`.gatelane/evidence/*/verify.json`、`.gatelane/metrics/snapshot.md`；
- 可选参数：`--with-action`（同时执行 `ci init`）、`--with-hooks`（执行 `hooks install`）。

### 5.3 规格命令

| 命令 | 行为 |
| --- | --- |
| `gatelane spec new <id> [--from <file>]` | 按模板创建 `specs/<id>.md`，`status: draft`；`--from` 时把粗需求原文放入第 1 节并保留「待补充」占位 |
| `gatelane spec check <id>` | 执行规格 lint（规则 S001–S005），输出问题列表；有 error 时退出码 1 |
| `gatelane spec approve <id> --by <name>` | 仅当 `spec check` 通过时允许：写入 `approved_by/approved_at`、`version = 1`、`status = frozen`，记录 `spec_approved` 事件 |
| `gatelane spec revise <id> --note <text>` | `status = changed`、`version += 1`，追加变更记录；用于需求变更，触发下游卡契约漂移提示 |
| `gatelane spec show <id> [--section N]` | 打印规格或指定章节（便于派单包引用） |

> 规格的「AI 补全」不由 CLI 调模型完成：`gatelane init` 释放的 `prompts/spec-clarify.md` 指导 Agent **先提问、再补全**，产出改写后的规格；人修改后跑 `spec check` + `spec approve`。

### 5.4 任务卡命令

| 命令 | 行为 |
| --- | --- |
| `gatelane card new <id> --title <title> --type <type>` | 按模板创建卡片文件，`status: backlog` |
| `gatelane card import <file> [--dry-run]` | 解析文件中的一张或多张卡片（以 `---` 分隔的 frontmatter 块，或目录），逐张按 schema + DoR 校验；`--dry-run` 只输出校验报告；有 error 时默认不写入（`--force-write` 可写入为 `backlog` 供人工修） |
| `gatelane card check [id...]` | 不传 ID 检查全部卡；执行 C001–C012 与依赖引用校验；输出表格；有 error 退出码 1；同时计算并回写 `plan.required`（人审计划必填标记） |
| `gatelane card list [--status s] [--wave n]` | 列表：ID、类型、状态、波次、风险、标题 |
| `gatelane card show <id> [--json]` | 打印卡片内容与校验结果 |
| `gatelane card move <id> <status> [--by <name>] [--reason <text>]` | 按 4.5 状态机校验后迁移并记录事件；`--reason` 用于 blocked/rejected；不满足条件时列出缺失项并退出 1 |

### 5.5 计划命令

| 命令 | 行为 |
| --- | --- |
| `gatelane plan show <id>` | 打印 `plans/<id>.md`（不存在则提示先让 Agent 按 `prompts/plan.md` 产出计划） |
| `gatelane plan approve <id> --by <name>` | 校验计划文件存在、必要章节存在；写入 `status: approved`、`approved_by/approved_at`；记录 `plan_approved` 事件 |

### 5.6 DAG 命令

| 命令 | 行为 |
| --- | --- |
| `gatelane dag build` | 依据所有非 rejected/archived 的卡构建图；写入 `generated/dag.json`；打印每张卡的层（wave）、冲突与环 |
| `gatelane dag show [--format md\|mermaid\|dot\|text]` | 输出波次表 + 关键路径 + 并行分组（默认 text；`md` 写 `generated/dag.md`） |
| `gatelane dag check` | 规则 D001–D005：环（输出环路径）、同层 write_scope 冲突、共享文件冲突、被阻塞依赖、同层并行数 > WIP；有阻断项退出 1 |

**`dag show` 文本输出示例：**

```text
DAG · order-service (6 cards)

Wave 1  T1  contract     契约：导出类型与列定义          ★ critical
Wave 2  T2  feature      后端导出核心                    ★ critical
        T3  feature      前端导出按钮与状态
Wave 3  T4  feature      权限与审计（high）              ★ critical
Wave 4  T5  docs         文档 / CHANGELOG
        T6  integration  集成回归（shared: routes/index.ts）★ critical

Critical path: T1 → T2 → T4 → T6  (weight 8)
Parallel groups: [{T2, T3}, {T5, T6}]   → 最大并行度 2

Warnings:
  - D005 Wave 4 parallelism 2 within WIP limit 3
```

### 5.7 派单命令

| 命令 | 行为 |
| --- | --- |
| `gatelane next [--n 3]` | 选出所有「依赖已 merged/done、状态 ready/planned、文件不冲突」的卡，按波次 → 关键路径 → ID 排序，输出推荐派单列表；若在制卡数达到 WIP 上限则只提示「等待合并」 |
| `gatelane dispatch <id> [--no-worktree] [--force] [--json]` | 见下方步骤；`--force` 可越过 WIP 上限并写入 `force: true` 事件 |

`dispatch` 执行步骤：

1. **就绪校验**：`card check` 无 error；`depends_on` 全部 `merged`/`done`；状态为 `ready` 或 `planned`；规格/契约引用版本仍为当前 frozen 版本；否则列出原因并退出 1。
2. **WIP 校验**：统计 `in_progress` 与 `verified` 的卡数（`in_review` 取 `reviewed` 但未 `merged`）；超过 `wip.in_progress` / `wip.in_review` 时限流，除非 `--force`。
   **Agent 槽位校验**：统计当前占用槽位数（`runtime/agents/*.json` 中 `alive && state ≠ exited` 的数量）；若 ≥ `agents.max_total` → 拒绝派单，提示等待某个 Agent 退出（或心跳过期回收）或提高上限；`--force` 可越过并写入事件。实际可并行数 = `min(agents.max_total, wip.in_progress, 审查带宽)`。
3. **计划门**：若 `plan.required` 为 true 且计划未批准 → 报错提示 `gatelane plan approve <id> --by <you>`。
4. **文件冲突二次确认**：对将要并行的同波卡再查一次 `write_scope` 交集（防止两次 DAG 检查之间卡被改）。
5. **分支与 worktree**：按 `git.branch_pattern` 生成分支（默认 `feat/{id}-{slug}`）；若配置 `agents.worktree: true` 且未传 `--no-worktree`，执行 `git worktree add <worktree_root>/<repo>-wt-<id> -b <branch>`；若目录已存在且干净则复用，脏则报错。
6. **生成派单包**：`generated/dispatch/<id>.md`，包含：卡片全文、引用的契约章节（从 spec/contract 卡抽取）、允许写文件清单、只读参考、验证命令、流程六步、熔断规则、交付物格式、PR 模板。详见 8.2 示例结构。
7. **状态迁移**：`planned/ready → in_progress`（写入事件 `dispatched`、`card_status`）；记录 `plan.required` 对「首个派单卡」的自动置位。
8. **输出**：派单包路径、worktree 路径、启动命令提示（如 `cd ../wt-t2 && <agents.default_launch>`，空则只打印路径）。

### 5.8 验证与验收命令

| 命令 | 行为 |
| --- | --- |
| `gatelane verify <id> [--timeout <sec>] [--json]` | 在仓库根（或 worktree 根）依次运行 `verify_commands`，逐条记录退出码、耗时、输出末尾 N 行；写入 `evidence/<id>/verify.json`（带当前 HEAD）；打印 AC 对账表；任一命令失败则 `passed=false` 并退出 1 |
| `gatelane ac confirm <id> <AC-ID> --by <name> [--note <text>]` | 仅对 `verify: manual` 的 AC 有效；写入/更新 `evidence/<id>/manual.yaml`；记录事件 |

`verify` 的 AC 对账输出示例：

```text
Verify · T2 (HEAD a1b2c3d)
[0] npm test -- order-export      PASS  (3.1s)  Tests 5 passed (5)
[1] npm run typecheck             PASS  (4.4s)
[2] npm run lint                  PASS  (2.0s)

AC  coverage:
  AC1 cmd:0  PASS
  AC2 cmd:0  PASS
  AC3 cmd:0  PASS
  AC4 cmd:0  PASS
  AC5 manual — 待人工确认 → gatelane ac confirm T2 AC5 --by <you>
```

### 5.9 门禁命令 `gatelane gate pr`

```bash
gatelane gate pr [--card <id>] [--base <ref>] [--head <ref>] [--strict]
                [--json] [--skip-verify-check] [--override <rule> --reason <text> --by <name>]
```

**行为**：

1. **确定卡片**：`--card` 优先；否则用当前分支名匹配 `branch_pattern` 或 `Card: T#` 提取；找不到则报错退出 2。
2. **收集 diff**：`git diff --name-status <base>...<head>` 与 unified diff 内容；默认 `base = origin/main` 或配置 `git.base_branch`，`head = HEAD`。在 worktree 中同样可用。
3. **执行规则** G001–G011（见 6.5），生成违规列表与结论。
4. **输出报告**：写入 `generated/gate/<id>-<shortsha>.md` 与 `.json`；终端打印摘要表。
5. **写入事件** `gate_run`。
6. **退出码**：存在 block 级违反（或 `--strict` 下存在 warn）→ 1；否则 0；用法/环境错误 → 2。
7. `--override <rule>`：把某条 block 规则降级为「已人工豁免」，必须同时给 `--reason` 与 `--by`，写入报告的「豁免记录」并记入事件；同一规则有有效豁免时该违规不阻断。

**报告示例：**

```markdown
# Gate Report · T2 · feat/t2-order-export-backend
HEAD: a1b2c3d   Base: main@9f8e7d6   生成时间: 2026-12-20 11:35

## 结论：❌ BLOCK （2 阻断 / 1 警告）

| 规则 | 级别 | 结果 | 说明 |
| --- | --- | --- | --- |
| G001 scope | block | ❌ | 超出 write_scope：src/pages/order-list/OrderListPage.tsx |
| G002 test_integrity | block | ✅ | 未发现删除/跳过测试 |
| G003 contract_integrity | block | ✅ | 契约引用 order-export@v1 一致 |
| G004 evidence | block | ❌ | AC5 为 manual，尚未确认；verify.json head 不匹配 |
| G006 debug_residue | warn | ⚠️ | exportCsv.ts:42 存在 console.log |
| G009 pr_size | warn | ✅ | 3 files / 128 lines |

## 修复建议
1. 还原 src/pages/order-list/OrderListPage.tsx 的改动（不在本卡范围）；如确需改动，请移到 T3 或 T6。
2. 运行 `gatelane verify T2` 后重新提交，再执行 `gatelane ac confirm T2 AC5 --by <you>`。
```

### 5.10 评审与流转

| 命令 | 行为 |
| --- | --- |
| `gatelane review record <id> --by <name> --approve [--note <text>]` | 记录评审通过与评审人；`--reject --reason <text>` 记录打回并写入事件；AI 初审结论可由 `--ai-summary <file>` 附在事件中 |
| `gatelane card move <id> reviewed` | 需先有 `review record --approve`；否则报错 |
| `gatelane card move <id> merged --by <name>` | 需状态为 reviewed + 当前 HEAD 有通过的 gate 记录（`generated/gate` 或事件中 `gate_run.passed=true` 且 `head_sha===HEAD`；CI 中通过的记录可通过 `gate pr --json` 工件放到 `generated/gate/` 后本地记录）；记录合并人；**CLI 不执行实际合并**，合并由人或平台完成 |
| `gatelane card move <id> done` | 需状态为 merged |

### 5.11 全局看板 `gatelane status`

```text
gatelane status · order-service

Ready (1)      : T4
In Progress (2): T2 (critical) · T3            ← WIP 2/3
Verified (0)   :
In Review (1)  : T1*（假设示例中在审）
Blocked (0)    :
Merged (1)     : T1
Next dispatch  : T4（等待 T2 合并）

Gate (最近 7 天): 首次通过率 67% (2/3) · 通过 5 · 阻断 1 · 警告 1
提示: 运行 `gatelane next` 查看可派单列表；`gatelane metrics` 查看完整指标。
```

### 5.12 归档 `gatelane archive --done`

- 找出状态为 `done` 且尚未归档的卡，移动到 `.gatelane/archive/<archive-id>/cards/`；
- 复制对应 `generated/dispatch/<id>.md`（若存在）与 `plans/<id>.md` 到归档目录，删除原 `plans/<id>.md` 与 `generated/dispatch/<id>.md`；
- 生成 `archive/<archive-id>/SUMMARY.md`：卡列表、关键路径、验证/门禁摘要、事件时间线；
- `archive-id` 按顺序 `arch-0001`；写入 `archived` 事件。

### 5.13 指标 `gatelane metrics`

从 `events.jsonl` 聚合，输出 Markdown 表（`--json` 可导出）：

| 指标 | 计算公式（事件口径） |
| --- | --- |
| 完成任务数 | `card_status.to in (merged, done)` 的卡数（按卡去重） |
| 一次通过率 | 首次 `gate_run` 即 `passed=true` 的卡数 ÷ 至少有一次 `gate_run` 的卡数 |
| 返工率 | 出现「`gate_run` 失败后再次修改」或「`merged` 后回到 `in_progress`/`blocked`」的卡数 ÷ 已合并卡数 |
| 卡周期（中位数） | 每张卡首次 `dispatched` → `card_status.to=merged` 的时长中位数 |
| 人工介入次数 | `blocked` + `rejected` + `force` 标记 + `manual.yaml` 确认条目数 |
| 首次计划通过率 | 首轮 `gate_run` 中 G004 未失败的占比（可选） |
| 契约变更次数 | `spec_revised` 事件数 |
| 波次并行度 | 每个 wave 的卡数（来自 dag.json + 历史归档） |

> 样本为个人使用数据，指标只用于自比（前后对比），不追求统计显著性；输出时同时标注 `N`。

### 5.14 复盘 `gatelane retro [--since <date>]`

- 收集失败 gate、被打回/阻塞的卡、返工卡及其 `reason`/`note`；
- 输出 `.gatelane/retro/<YYYY-MM-DD>.md`：数据摘要（来自 metrics）+ 返工清单 + 生成好的 `prompts/retro.md` 填好的追问清单（「哪些卡返工？归因属于 需求 / 规格 / 卡 / 契约 / 规则 / 测试 哪一类？需要新增哪条规则/测试/清单？」）；
- 可选 `--draft-rules`：生成追加到 `AGENTS.md` 的建议草稿（写入 `retro/<date>-rules-draft.md`，**不自动修改** `AGENTS.md`，由人审后合并）。

### 5.15 自动化适配命令

| 命令 | 行为 |
| --- | --- |
| `gatelane hooks install` | 安装 `.git/hooks/pre-commit` 与 `pre-push`：pre-commit 运行 `gatelane gate staged`（G002 测试完整性、G005 密钥、G006 调试残留、G007 受保护路径、G010 冲突标记，作用于暂存区）；pre-push 运行 `gatelane gate pr --card <从分支解析>`（可从配置 `hooks.pre_push=false` 关闭） |
| `gatelane ci init` | 生成 `.github/workflows/gatelane-gate.yml`：checkout（fetch-depth 0）→ setup-node 20 → `npm ci`（若存在 lockfile）→ 解析卡片 ID（PR 分支名或 `Card: T#`）→ `npx gatelane verify <id> --ci`（可作为独立 step）→ `npx gatelane gate pr --card <id> --base origin/${{ github.base_ref }}` → 上传 gate 报告 artifact |
| `gatelane prompts sync` | 把更新后的内置 Prompt 模板复制到 `.gatelane/prompts/`（已存在则跳过，`--force` 覆盖） |

### 5.16 看板与 Agent 上报命令

| 命令 | 行为 |
| --- | --- |
| `gatelane board [--port 4173] [--host 127.0.0.1] [--no-open]` | 启动本地看板并打印 URL（默认 `http://127.0.0.1:4173`）；启动 HTTP 服务、文件监听与 SSE；端口被占用时自动尝试后续端口（最多 +10）或按 `--port` 指定；`--no-open` 不自动打开浏览器；仅允许绑定回环地址 |
| `gatelane agent report --card <id> --state <state> [--step <text>] [--note <text>] [--agent <name>]` | upsert `runtime/agents/<id>.json` 并刷新 `heartbeat_at`；状态切换/首次上报时追加 `agent_activity` 事件（高频心跳只更新文件、不写事件，避免刷日志） |
| `gatelane agent list [--json]` | 列出当前 Agent 与槽位：`slots: {used, total}`（`agents.max_total`）、每卡 agent、state、step、心跳距今、是否存活（working / stale / blocked / exited） |
| `gatelane agent watch <id> [--agent <name>] -- <command...>` | 包装器：记录开始（`claimed`）→ 子进程运行期间每 `agents.heartbeat_interval_seconds`（默认 15s）刷新心跳 → 退出时写 `exited` + `exit_code` 并记事件；子进程退出码原样返回 |

详细交互与接口见第 15 章。

### 5.17 AgentFlow 命令

| 命令 | 行为 |
| --- | --- |
| `gatelane flow list [--json]` | 列出 `.gatelane/flows/*.yaml`：id、适用 `when`、trigger、校验状态 |
| `gatelane flow check [<id>] [--json]` | 对单个或全部模板执行 F001–F012（15.9.3）；有 error → 退出码 1 |
| `gatelane flow start <card> [--flow <id>] [--force]` | 为卡绑定并启动一次 Flow 运行：写 `runtime/flows/<card>.json`，进入入口步骤，写 `flow_step` 事件；卡须处于 `planned`/`in_progress` 且无活跃 flow |
| `gatelane flow status [<card>] [--json]` | 查看 flow id、当前步骤、attempt、状态（waiting_agent / waiting_human / running / escalated / completed / aborted）与历史 |
| `gatelane flow advance <card> --pass\|--fail [--note <text>] [--by <name>]` | 结束当前 `run_agent` 步骤：`--pass` 进入下一步；`--fail` 按 `on_fail` 回退并累计 attempt，超限按 `else` 升级或中止；`escalated` 状态下人工处理后用 `--pass` 继续 |
| `gatelane flow abort <card> --reason <text>` | 中止 flow 运行（不改卡片状态与依赖），写 `flow_step`（status=aborted） |

**边界**：`flow` 不能建卡、不能改 `depends_on`、不能直接改卡片状态/`write_scope`、不能调度其他卡；这些仍只属于任务 DAG 与门禁命令（详见 15.9）。

---

## 6. 核心算法与规则

### 6.1 DAG 构建、分层与关键路径

**输入**：所有未归档、未 `rejected` 的任务卡。
**边**：对每张卡 `T`，对每个 `D ∈ T.depends_on` 添加边 `D → T`。
**前置校验**：`D` 必须存在；`D ≠ T`。

**步骤 1：环检测（Kahn 拓扑排序）**

1. 计算每张卡的入度 = 依赖数量；维护队列（按 id 排序保证确定性）。
2. 出队并删边；若最终输出节点数 < 总节点数，说明存在环。
3. 对剩余节点做一次带栈的 DFS，输出一条具体环路径，例如：`D001 循环依赖: T2 → T3 → T2`。

**步骤 2：分层**

```text
level(T) = 1                                   （无依赖）
level(T) = 1 + max(level(D) for D in deps(T))  （有依赖，按拓扑序计算）
```

同层 = 同一个波次（wave）。

**步骤 3：关键路径**（节点权重 `cfg.dag.weights[size]`，默认 S=1 / M=2 / L=3）

```text
dist(T) = weight(T) + max(dist(D) for D in deps(T))   （无依赖时 max 取 0）
critical path = 终点取 dist 最大的卡；回溯时取 dist 最大的依赖，若相同取 id 较小者
输出：卡序列 + 总权重
```

**步骤 4：冲突检测（同层两两比较）**

`write_scope` 归一步骤：统一为 POSIX 分隔符 → 去掉前导 `./` → 去掉尾部 `/` 后追加 `/**`（目录写法视为目录下全部文件）。

| 条目 A | 条目 B | 是否冲突 |
| --- | --- | --- |
| 字面路径 | 字面路径 | 相等才冲突 |
| 字面路径 `p` | Glob `g` | `picomatch(g)(p)` 为真则冲突 |
| Glob `g1` | Glob `g2` | 取各自第一个通配符之前的「静态前缀目录」`pre1`、`pre2`：两者为路径前缀关系（相等或一方是另一方的目录前缀）→ **视为冲突**；否则不冲突 |
| Glob 以通配符开头（无静态前缀） | 任何 | **视为冲突**（保守） |

> 判冲突采用**保守策略**：宁可多报一次冲突让人确认，也不能漏掉一次并行覆盖。误报时的解法：收窄 `write_scope`、给两卡加 `depends_on` 串行，或把共享部分抽到契约卡 / 集成卡。

**步骤 5：共享文件检测**

对 `cfg.gate.shared_files` 中每个模式 `s`：若同层有两张及以上卡的 `write_scope` 都匹配 `s` → `D003`（block 级 error）。每张卡若其 `write_scope` 命中共享文件，`dag show` 会标注 `shared: <file>`。

**步骤 6：输出模型（`DagModel`）**

```ts
interface DagModel {
  waves: { level: number; cards: string[] }[];
  levels: Record<string, number>;
  criticalPath: string[];
  criticalWeight: number;
  parallelGroups: string[][];     // 每层中可并行的卡（即该层全部卡，已按 id 排序）
  conflicts: { a: string; b: string; reason: string; entries: [string, string] }[];
  issues: RuleIssue[];            // D001–D008
}
```

**渲染**：`nl` 排序固定（先 level 再 id）；`--format md` 生成表格 + Mermaid `graph LR`（可选）；`--format dot` 生成 Graphviz。

### 6.2 规则注册表机制

所有校验由统一的规则注册表驱动：

```ts
interface Rule {
  id: string;                      // 例：C002
  scope: 'spec' | 'card' | 'dag' | 'gate';
  level: 'error' | 'warn';         // 规则固有级别（gate 规则的级别可由配置覆盖）
  title: string;
  check(ctx: RuleContext): RuleFinding[] | RuleFinding | null;
}
interface RuleFinding {
  rule: string; level: string; message: string;
  target?: string;                 // 文件 / 卡 / 行号
  hint?: string;                   // 修复建议
}
```

- 每个规则只做检查，不做 I/O；结果由调用方渲染。
- `--json` 输出 `{ ok, command, data, issues: RuleFinding[] }`。
- 规则列表与阈值集中在 `core/rules/registry.ts`，便于测试逐条覆盖。

### 6.3 规则一览：规格（S）与任务卡 / DoR（C）

**规格 lint（`gatelane spec check`）**

| ID | 级别 | 检查 | 失败提示（示例） |
| --- | --- | --- | --- |
| S001 | error | 必需章节存在：背景与问题、目标/非目标、用户场景与验收标准、边界与错误处理、验证计划 | 缺少章节「边界与错误处理」 |
| S002 | error | 第 9 节「待确认问题」为空（或写「无」） | 仍有 2 个待确认问题未解决，先确认再冻结 |
| S003 | warn | 任一必需章节正文过短（< 20 字或仅占位符） | 章节「边界与错误处理」疑似占位，请补充 |
| S004 | error | 验收标准至少 1 条，且不含主观不可判定词 | 验收标准含「体验流畅」，无法判定，请改为可观察结果 |
| S005 | error | 目标与非目标均非空 | 未填写非目标（明确不做什么） |

**主观词表（内置，可配置 `spec.vague_words`）**：良好、较好、快速、较快、合理、友好、流畅、稳定、可靠、完善、方便、差不多、尽量、高效、清晰、灵活、美观。

**任务卡 / DoR（`gatelane card check`）**

| ID | 级别 | 检查 | 适用卡型 | 提示示例 |
| --- | --- | --- | --- | --- |
| C001 | error | 必填 frontmatter 字段齐全且类型正确：`id/title/type/status/risk/size/acceptance/verify_commands/out_of_scope` | 全部 | 缺少必填字段 `verify_commands` |
| C002 | error | AC 数量 1–7 条（上限取 `cards.max_ac`） | 全部 | 验收标准 9 条，超过上限 7，请拆分任务卡 |
| C003 | error | 每条 AC 的 `text` 非空，且不含主观词；`verify` 必须是 `cmd:<i>` 或 `manual` | 全部 | AC3 的 verify 值为 `cmd:9`，超出 verify_commands 下标 |
| C004 | error | `out_of_scope` 至少 1 条 | 全部 | 未写「不做」清单 |
| C005 | error | `write_scope` 非空 且 `verify_commands` 非空 | feature / bugfix / refactor / integration | 缺少 write_scope（无法做范围门禁） |
| C006 | error | `depends_on` 中的卡存在、非自身 | 全部 | 依赖 T9 不存在 |
| C007 | error | 每个 `contract_refs` 指向的 spec/contract 存在、`status == frozen`、`version` 等于当前版本 | 全部 | 引用 order-export@v1，但当前冻结版本为 v2 |
| C008 | error | 正文包含「复现步骤」与「回归测试」说明 | bugfix | bugfix 卡缺少复现步骤 |
| C009 | error | 正文包含「行为不变」声明与「测试保护」说明 | refactor | 重构卡未声明行为不变与保护测试 |
| C010 | error | `reviewer` 非空 | risk == high | 高风险卡必须指定 reviewer |
| C011 | error | `write_scope` 为空 / `verify_commands` 不含部署类命令 | spike | 探索卡不应声明业务写入范围 |
| C012 | warn | 预估规模超阈值：`estimated_files > cards.max_changed_files` 或 `size == L` | 实现类 | 预计改动超过 10 个文件，建议继续拆分 |
| C013 | warn | 若 `plans/<id>.md` 存在：计划中列出的文件路径都应落在 `write_scope` 内 | 全部 | 计划提到 `src/pages/order-list/OrderListPage.tsx`，不在 write_scope |
| C014 | warn | 粒度自洽：`size` 与验收条数、`estimated_files`、`write_scope` 文件数在同一量级（`size=S` 时 AC ≤ 3 且 write_scope 命中文件 ≤ 3；实现类 `estimated_files` 不超 `cards.max_changed_files`） | 全部 | `size: S` 却写了 6 条 AC、write_scope 命中 5 个文件——建议拆卡或调整 size |
| C015 | error | `bugfix` 卡必须通过 frontmatter `bug` 关联存在的缺陷单，且不得同时设置 `requirement`；正文包含「根因」与「回归测试」说明 | bugfix / 含 bug 字段的卡 | 缺少 bug 关联 / 同时关联需求 / 缺少根因或回归测试说明 |

**`card check` 附带回写**：根据 4.5 计算 `plan.required` 并写回 frontmatter（只改这一个字段，正文保持不变）。

### 6.4 规则一览：DAG（D）

| ID | 级别 | 检查 | 说明 / 提示 |
| --- | --- | --- | --- |
| D001 | error | 无循环依赖 | 输出环路径：`T2 → T3 → T2` |
| D002 | error | 同层任意两卡 `write_scope` 不冲突 | `T2 与 T3 在 Wave 2 冲突：src/features/order-export/** ↔ src/features/order-export/exportCsv.ts`；建议加 `depends_on` 或把共享部分移到集成卡 |
| D003 | error | 共享文件不被同层多张卡触碰 | `routes/index.ts` 同时出现在 T3、T6；请集中到集成卡 |
| D004 | warn | 依赖卡不处于 `blocked` / `rejected` | T2 依赖 T1，而 T1 处于 blocked，本层不可调度 |
| D005 | warn | 同层卡数 ≤ `wip.in_progress` | Wave 2 并行 4 张超过 WIP 上限 3，建议分两批派单 |
| D006 | warn | `write_scope` 未命中 `gate.protected_paths` | T2 的 write_scope 覆盖 `src/legacy/**`（受保护路径），需人工确认 |
| D007 | warn | 同波粒度均衡：同层并行卡 `size` 档位差 ≤ `align.max_size_gap`（默认 1），最大/最小 `estimated_files` 比值 ≤ `align.max_file_ratio`（默认 3；两张及以上且最小值 ≥ 2 时生效） | Wave 2 中 T2（L，12 文件）与 T3（S，2 文件）同层：建议拆 T2、加依赖错峰或分批 |
| D008 | warn | 符号唯一：契约注册表（Contract 章节的 Export/Route/ErrorCode/Event 清单）中每个路由、导出符号、错误码、事件名只归属一张卡，不得重复登记或同名 | T2 与 T3 都登记路由 `GET /orders/export`：归一到唯一 owner 或合并卡 |

### 6.5 规则一览：PR 门禁（G）

**diff 来源**：`git diff --name-status <base>...<head>` + 逐文件 unified diff（只解析新增/删除行，用于 G002/G005/G006/G010）。

| ID | 默认级别 | 判定逻辑 | 修复建议 |
| --- | --- | --- | --- |
| G001 scope | block | 变更文件集合 ⊆ `card.write_scope` 的匹配结果 ∪ 隐式允许清单（`.gatelane/evidence/<id>/manual.yaml`、`.gatelane/plans/<id>.md`） | 还原范围外文件；确需改动则移到对应卡或集成卡 |
| G002 test_integrity | block | 在匹配 `gate.test_patterns` 的文件上：① 测试文件被删除/改名；② 新增行出现 `skip_markers`（`.skip(`、`.only(`、`xit(`、`xdescribe(`、`@pytest.mark.skip` 等）；③ 新增测试用例数（按语言正则统计 `it(`/`test(`/`def test_`）少于删除数；④ 测试配置/CI 文件被修改（按 `gate.test_config_files`，warn） | 恢复测试；确需调整，说明理由并走人工审查；任务卡层面申请变更 |
| G003 contract_integrity | block | ① 变更触及 `gate.contract_paths`（默认 `.gatelane/specs/**`、`src/types/**`、契约卡 `write_scope`）而本卡 `type != contract`；② 卡片的 `contract_refs` 版本 ≠ 规格当前版本；③ 规格状态为 `changed` | 契约变更需单开契约卡并重新冻结；确认版本后重新 `card check` |
| G004 evidence | block | 存在 `evidence/<id>/verify.json` 且 `passed=true` 且 `head_sha === HEAD`（`--skip-verify-check` 可跳过头 sha 比对，不推荐）；每条 AC 有 `cmd:<i>` 通过或 `manual.yaml` 确认 | 运行 `gatelane verify <id>` 与 `gatelane ac confirm ...` |
| G005 secrets | block | 新增行命中内置密钥模式（`AKIA[0-9A-Z]{16}`、`ghp_…`、`sk-…`、`-----BEGIN .*PRIVATE KEY-----`、`password/secret/token = "<字面量>"` 等）且不在 `gate.secret_allowlist` | 移除并轮换密钥；报告中只显示掩码片段 |
| G006 debug_residue | warn | 非测试源码的新增行命中 `gate.debug_patterns`（`console.log(`、`debugger`、`print("DEBUG"`） | 删除调试输出 |
| G007 protected_paths | block | 变更触及 `gate.protected_paths`（且不在隐式允许清单） | 需 `--override G007 --reason ... --by ...` 或走独立变更 |
| G008 docs_sync | warn | 卡型为 feature/bugfix/refactor 且变更未触及 `gate.docs_paths`（`docs/**`、`README.md`、`CHANGELOG.md`） | 补充文档/CHANGELOG（若确实无需文档，可用 override 说明） |
| G009 pr_size | warn | 变更文件数 > `gate.pr_size.max_files` 或 增删行合计 > `max_lines` | 拆分 PR |
| G010 conflict_markers | block | 新增行包含 `<<<<<<<`、`=======`、`>>>>>>>` | 解决冲突后再提交 |
| G011 contract_consistency | warn（稳定后可升 block） | 新增行以 `type/interface/class/enum` 或路由注册等方式**重新定义**契约已声明的同名类型/错误码/路由/导出/事件，且变更文件不在 `gate.contract_paths` / 契约卡 `write_scope` 内（启发式符号扫描，报告给出符号名与契约位置） | 改为 import/复用契约；确需变更走契约卡与 CCR |
| G012 bugfix_regression | block（可按 `gate.rules.bugfix_regression` 配置降级） | `card.type == bugfix` 时，diff 必须命中测试文件（`gate.test_patterns`）或 `verify_commands` 显式运行回归测试且 `verify.json` 通过 | 补充回归测试并在 verify 中运行通过 |

### 6.5b 缺陷修复工作流与规则（B）

缺陷采用独立对象（方案 A）：工作台级 `.gatelane/bugs/bug-0001/bug.md`，`project` 字段归属项目；可选关联来源需求 `requirement`。状态链：`new → confirmed → analyzing → fixing → verifying → closed`，以及 `rejected / duplicate / wontfix` 与 `reopen`（`duplicate` 不可直接重开）；`fix_mode: hotfix` 仅允许 `S1/S2`，跳过 `analyzing` 但分支、回归测试、verify、gate、人工验证与验收均不可跳过。关联修复卡写入项目卡片目录（`type: bugfix`、`bug: bug-0001`），由 `bug` 字段反查汇总 `linked_cards`。

| ID | 级别 | 检查 | 提示 |
| --- | --- | --- | --- |
| B001 | error | 标题、项目、环境、严重级别、复现步骤、期望与实际齐全 | 缺什么补什么 |
| B002 | error | `severity`、`fix_mode` 合法；`hotfix` 仅 S1/S2 | 调整严重级别或修复方式 |
| B003 | error | `confirm` 前必须有复现步骤、期望与实际（单用户工作台不要求负责人） | 先补齐复现信息 |
| B004 | error | `start` 前必须有有效分支、≥1 张 card check 通过且 C008/C015 通过的 bugfix 卡、复现记录与根因/回归方案；存在 DAG 时必须校验通过 | 逐项给出修复命令/入口 |
| B005 | error | `close` 前必须满足全部卡 done + 人工验证、verify 通过、`branch_merged_at`、`fixed_version`、`root_cause_category`（单用户工作台自动记录 `accepted_by`） | 列出未满足项 |
| B006 | error | `reject/duplicate/wontfix` 必须有原因；`duplicate_of` 必须是其他有效缺陷 | 补充原因或主缺陷 |

**缺陷事件**：`bug_created`、`bug_updated`、`bug_confirmed`、`bug_rejected`、`bug_duplicated`、`bug_wontfix`、`bug_analysis_started`、`bug_cards_created`、`bug_fix_started`、`bug_verify_submitted`、`bug_verification_failed`、`bug_branch_merged`、`bug_closed`、`bug_reopened`、`bug_ddl_set`；每日执行聚合新增 `bugsCreated / bugsClosed / bugsReopened / bugsVerified`。

**严格度计算**：

```text
effectiveLevel(rule) = config.gate.rules[key] ?? rule.defaultLevel ?? config.gate.strictness
```

- `advisory`：只进报告，不影响退出码；
- `warn`：进报告，退出码仍为 0；加 `--strict` 时视为 block；
- `block`：存在即退出码 1。

**豁免（override）**：`gatelane gate pr --override G008 --reason "纯内部重构无需文档" --by stuart`。豁免写入报告与 `gate_run` 事件；`G001/G002/G004` 不建议豁免级别之外滥用——报告中会高亮「已豁免」项。

### 6.6 证据判定细节（G004）

```text
for each AC in card.acceptance:
  if AC.verify startsWith "cmd:":
      i = parse int(AC.verify[4:])
      ok = verify.passed && i < verify.commands.length && verify.commands[i].exit_code == 0
  else if AC.verify == "manual":
      ok = manual.yaml 中存在 ac == AC.id 的确认记录
  else: ok = false
fresh = verify.head_sha == git HEAD           # --skip-verify-check 时跳过
evidenceOk = verify.passed && fresh && all AC ok
```

`verify` 失败时仍写入 `verify.json`（`passed=false`），便于复盘；`gate` 只认 `passed=true`。

### 6.7 状态回写与幂等

- 修改卡片 frontmatter 时用 `yaml` 解析 → 只改目标字段 → 重新序列化，**正文原样保留**；写入采用「临时文件 + 原子 rename」。
- `dag build`、`gate pr` 可重复执行不破坏状态（`gate` 只追加报告与事件，不修改卡片）。
- 事件日志只追加；若写事件失败（磁盘满/权限），命令以退出码 2 失败并保持业务文件已写入的幂等性（重跑不重复扣数据；指标按卡去重）。

### 6.8 ID 与路径规范

| 对象 | 规则 |
| --- | --- |
| 规格 id | `^[a-z][a-z0-9-]{0,47}$`（kebab-case） |
| 卡片 id | `^[A-Za-z][A-Za-z0-9_-]{0,31}$`（示例 `T1`、`AUTH-3`） |
| 卡片文件名 | `<id>-<slug>.md`；状态变更不改文件名（归档时移动） |
| 仓库内路径 | 一律相对仓库根的 POSIX 风格，禁止绝对路径与 `..` 越界；Windows 下由适配层转换 |
| 分支名 | `git.branch_pattern`，占位符 `{id}`、`{slug}`（slug 由 title 生成：小写、非字母数字转 `-`、截断 40 字符） |
| 归档 id | `arch-0001` 递增，取归档目录下最大序号 +1 |

### 6.9 看板手动编辑 DAG 的一致性规则

看板对 DAG 的编辑是**唯一从 UI 修改仓库事实的入口**，必须与 CLI 共用同一套判定并保证不把图改坏：

1. **可编辑范围**：只允许修改 `depends_on`（依赖边）。边 `A → B` 表示 `B.depends_on` 含 `A`，因此**只有当 B 的状态 ∈ {`backlog`, `ready`, `planned`} 时才允许改这条边**；`in_progress` 及之后的状态（以及归档卡）锁定、不可改其依赖，但可以作为其他卡的依赖目标。`status`、`write_scope`、`acceptance`、规格、文件内容都不能在看板修改（保持「观察 + 编排」边界）。
2. **校验同源**：每次保存前把「当前全部边 + 草稿修改」构造成候选 DAG，调用与 `dag check` 相同的 `core/dag` 函数（`C006` 自依赖/缺失、`D001` 环、`D002` 同层冲突、`D003` 共享文件冲突为 error；`D004–D006` 为 warn）。
3. **保存门槛**：候选图存在任意 **error 级**问题 → 拒绝保存（HTTP 422，返回规则 ID、环路径、冲突条目与修复建议）；仅 warn 级 → 允许保存并在报告/界面提示。**不在看板里提供强制绕过**。
4. **波次不可手改**：`wave = f(depends_on)`，是依赖图的推导结果；看板不提供「手动指定 wave」，避免两套事实来源互相矛盾。要让某卡更晚执行，就给它添加对更晚卡片的依赖；要更早执行，就删除依赖。节点拖动只改布局。
5. **乐观并发控制**：快照为每张卡记录 `cardHash`（文件 SHA-256）。`PUT /api/dag` 必须携带 `baseHashes`（至少包含本批涉及的卡）；服务端重算哈希，与基线不一致 → HTTP 409，**不落盘任何卡**，提示刷新后重试。
6. **串行写入与原子性**：服务端所有写操作进入单条队列（Promise 互斥）。保存分两阶段：先全部校验 → 再逐个写受影响卡（只改 frontmatter 的 `depends_on` 字段，保留注释与正文，临时文件 + rename）；任一写失败则用内存原文回写已修改的卡（尽力回滚）并返回 500。
7. **留痕**：保存成功追加 `dag_edited` 事件：`{ by: "board", added: ["A→B"], removed: ["C→D"] }`；不写 `card_status` 事件、不改状态。
8. **布局独立**：`PUT /api/dag/layout` 只写 `generated/board/layout.yaml`，不参与门禁、不写事件、不要求 `baseHashes`。

### 6.10 多 Agent 并行的对齐保障与粒度一致性

> 多 Agent 彼此看不到对方上下文；凡是依赖「默契」的对齐点必然漂移。本节把对齐落实为**仓库里可检查的产物**（契约、文件所有权、粒度标准、测试与证据），对应新增规则 C014 / D007 / D008 / G011。

#### 6.10.1 「对不齐」的五类问题

| 症状 | 根因 | 主要防线 |
| --- | --- | --- |
| 字段、错误码、接口语义不一致 | 契约未定/未冻结，各自定义 | 契约先行 + 冻结 + G011 + 契约测试 |
| 重复实现或遗漏 | 卡片边界与代码边界错位、无覆盖矩阵 | 覆盖矩阵 + 契约注册表 + D008 |
| 一张卡干很久、一张卡几分钟换卡；接口拆分粒度不同 | 拆卡不按契约接口切、卡片大小悬殊 | 粒度标准 + C014 + D007 + 对齐审查 |
| 各自测试都绿，合起来跑不通 | 验收/测试粒度不一致（单测 vs 人工、AC 粗细不同） | AC 绑定验证命令 + G004 证据 + 每波全量回归 + 契约测试/E2E |
| 依赖未合并就开工、契约中途漂移 | 节奏/依赖没对齐 | 任务 DAG + AgentFlow 门禁 + 心跳/TTL + CCR |

#### 6.10.2 事前三对齐（审卡与 DAG 定稿前完成）

**① 契约先行 + 冻结**

- 契约卡（`type: contract`）先于业务卡合并，写清共享的：类型/接口签名、字段口径与枚举、错误码、路由、导出符号清单、事件名；冻结为 `contract vN`。
- 所有卡通过 `contract_refs` 引用契约（C007 校验版本）；**只能引用契约，不得自行重定义同名结构**（由 G011 检查）。
- **契约注册表**（Export / Route / ErrorCode / Event Registry，放 `docs/specs/<feature>.md` 的 Contract 章节或独立 `contracts/`）登记「每个符号/路由/错误码 → 唯一归属卡」，D008 据此查重。

**② 代码地图 + 文件所有权**

- 派单前确定目录 → 归属卡映射；共享文件（路由表、类型入口、配置文件、`package.json`、`CHANGELOG.md`）归契约卡或最后的集成卡。
- 同波并行卡 `write_scope` 两两不相交（D002/D003）；跨卡共享部分先抽到契约卡或集成卡。

**③ 同一把尺子（粒度标准）**

| 维度 | 统一标准 |
| --- | --- |
| 卡大小 | 一卡一垂直切片（接口 + 实现 + 测试）；diff 约 300–500 行、≤ `cards.max_changed_files`（默认 10）个文件；超过就拆 |
| AC | 3–7 条可判定，每条绑定验证方式（命令/测试/人工步骤） |
| 切分维度 | 按契约定义的接口/数据模型/路由切，**不按「数据库 / 接口 / 前端」横切** |
| PR | 一卡一 PR；`feat`、`refactor`、格式化不混 |
| 同波搭配 | 同层卡的 `size` 档位差 ≤ 1；最大/最小 `estimated_files` 比值 ≤ 3 |
| 交接物 | 每卡产出 `plan / code / tests / evidence`（对应 AgentFlow `outputs`） |

**④ 对齐审查（人工门，约十分钟）**

审卡并确认 DAG 时逐项核对，把结论写进 `docs/specs/<feature>.md` 的「对齐基线（Alignment Baseline）」小节，作为 DoR 的一部分：

- [ ] 术语、字段、枚举、错误码：全部引用契约，无别名、无重定义
- [ ] 接口与导出清单：每个路由、导出符号、事件名已登记到契约注册表且唯一归属一张卡
- [ ] 目录与分层：文件放置与命名规则一致
- [ ] 测试粒度：每条 AC 已写明对应测试层级（单测/契约/E2E）或验证命令，风格一致
- [ ] 共享文件归属与集成卡已定
- [ ] 卡片粒度分布：同波 `size` 相差 ≤ 1 档、文件数比值 ≤ 3，无明显悬殊
- [ ] 覆盖矩阵：需求每条 → 有且仅有一张卡承接，无遗漏、无重复

> 任一项未通过：卡不得进入 `ready`，不进入 DAG 可执行队列（与 DoR 其他条件并列）。

#### 6.10.3 事中硬约束（不靠 Agent 自觉）

| 机制 | 落地 | 防什么 |
| --- | --- | --- |
| 写范围硬约束 | `write_scope` + worktree 隔离 + G001 越界检测 + pre-commit hooks | 改到别人的文件、范围蔓延 |
| 契约冻结 + 变更流程（CCR） | Agent 发现需改契约 → 停 → 提交变更请求 → Tech Lead 评审 → `contract vN+1` → 广播受影响卡 → rebase 并重跑受影响验证；事件留痕 | 静默改契约、接口中途漂移 |
| 派单包最小上下文 + 计划门 | 派单包只给本卡 + 契约 + 规则 + 只读参考；强制「先复述并出计划」，计划必须列出将新增/修改的导出、文件、测试、依赖，并与契约逐项比对；契约卡/首卡/高风险卡计划必须人审 | 开工前理解就偏 |
| 交接只走产物 | plan/code/tests/evidence 落文件（AgentFlow `outputs`），下一步只读产物，不读上一棒 Agent 的聊天记录 | 信息在上下文传递中丢失或被曲解 |
| 流程内置门禁 | AgentFlow 的 `verify`/`gate`/`human` 节点由 F010/F011 强制；循环有界 | 跳过门禁、自治跑偏 |
| 可视化与心跳 | 看板 + 心跳/TTL + 槽位 + `flow_step`：谁在工作、在做什么、谁失联一目了然 | 以为在干其实卡死、失联后重复开 Agent |
| 小步快合 | 小步提交；每 PR 独立 CI；按拓扑序合并；每波合并后全量回归 + 契约测试 + E2E | 单 PR 绿、合起来红 |
| 契约一致性评审 | AI 初审 + 人审都按契约看：是否重定义契约类型、是否绕开契约文件、命名/错误码是否偏离 | 约定写在文档、实现各搞一套 |

#### 6.10.4 事后验证与回写

- **覆盖矩阵对账**：需求条目 → 卡 → AC → 测试 → PR；集成卡负责跨卡拼装与端到端验证。
- **度量**：一次通过率、返工率、**契约变更次数**、合并冲突次数、AC 漏项数、同波粒度偏差（D007 命中数）；每波收口复盘。
- **回写**：粒度问题 → 更新拆卡标准与 DoR；语义问题 → 补契约模板/注册表；测试问题 → 把契约测试/E2E 固化为默认；每次回写改模板/规则/测试，而不是只写在复盘文档里。
- **唯一仲裁人**：出现分歧时，暂停受影响卡，以契约为准由 Tech Lead 裁决，结论写回契约/卡/事件；**禁止两个 Agent 靠对话私下达成的结论继续推进**。

#### 6.10.5 新增对齐规则

以下规则接入既有 `card check` / `dag check` / `gate pr`，同样支持渐进严格度与 `--override` 留痕。

| ID | 默认级别 | 检查 | 示例 / 说明 | 修复 |
| --- | --- | --- | --- | --- |
| **C014** 粒度自洽 | warn | `card check`：单卡 `size`、验收条数、`estimated_files`、`write_scope` 文件数处于同一量级（`size: S` 时 AC ≤ 3 且 write_scope 命中文件 ≤ 3；实现类 `estimated_files` 不超过 `cards.max_changed_files`） | `size: S` 却写了 6 条 AC、write_scope 命中 5 个文件 | 拆卡或更新 `size`/预估 |
| **D007** 同波粒度均衡 | warn | `dag check`：同层并行卡 `size` 档位差 ≤ `align.max_size_gap`（默认 1），最大/最小 `estimated_files` 比值 ≤ `align.max_file_ratio`（默认 3；两张及以上且最小值 ≥ 2 时生效） | Wave 2 中 T2（L，12 文件）与 T3（S，2 文件）同层 | 拆大卡、错峰（加 `depends_on`）或分批派单 |
| **D008** 符号唯一 | warn | `dag check`：契约注册表中每个路由/导出符号/错误码/事件名只归属一张卡，不得重复登记或同名 | T2 与 T3 都登记 `GET /orders/export` | 归一到唯一 owner 或合并卡 |
| **G011** 契约一致性 | warn（稳定后可升 block） | `gate pr`：新增行以 `type/interface/class/enum` 或路由注册等方式重新定义契约已声明的同名类型/错误码/路由/导出/事件，且变更文件不在 `gate.contract_paths` / 契约卡 `write_scope` 内（启发式符号扫描，报告中给出符号名与契约位置） | T2 在 `src/features/order-export/types.ts` 重新定义 `interface OrderExportRow` | 改为 import/复用契约；确需变更走契约卡 + CCR |

阈值在 `config.yaml` 的 `align` 段覆盖（默认：`max_size_gap: 1`、`max_file_ratio: 3`）。

#### 6.10.6 落地优先级

- **MVP 必做**：契约先行与冻结、对齐审查清单写进 spec、C014、D007、每波全量回归 + 契约测试、覆盖矩阵对账。
- **增强（契约注册表就绪后）**：D008；**G011** 先以 `warn` 收集误报，稳定后再升 `block`。
- **不做**：Agent 之间自动协商/互审替代契约与测试、自动修改契约、由 LLM 裁决接口语义。

---

## 7. CLI 规格与完整示例会话

### 7.1 通用约定

- 所有命令支持 `--json`：stdout 仅输出一个 JSON 对象：
  ```json
  { "ok": true, "command": "dag check", "data": { }, "issues": [ { "rule": "D002", "level": "error", "message": "...", "hint": "..." } ] }
  ```
  人类可读信息走 stderr 或仅在非 `--json` 时输出；`--json` 下报告写入仍是副作用（`generated/*.md`）。
- 非 TTY 或 `--no-color` 时不输出 ANSI 颜色。
- 所有交互默认非交互（不阻塞等待输入）；需要人确认的动作都是显式命令（`spec approve`、`plan approve`、`ac confirm`、`review record`）。
- 环境变量：`GATELANE_CONFIG`（自定义配置路径，默认 `.gatelane/config.yaml`）、`GATELANE_NO_COLOR`、`CI`（存在时自动 `--no-color`）。

### 7.2 退出码

| 退出码 | 含义 | 典型场景 |
| --- | --- | --- |
| 0 | 成功 / 通过 / 仅有未升级的警告 | 任意命令正常完成；`gate pr` 仅有 warn 且未 `--strict` |
| 1 | 校验失败 / 门禁阻断 / 验证命令失败 | `spec check` 有 error、`card check` 有 error、`dag check` 有 D001–D003、`gate pr` 有 block、`verify` 命令非零 |
| 2 | 用法、配置或环境错误 | 参数错误、`config.yaml` 非法、未找到卡片、git 仓库异常、`gate pr` 解析不出卡片 |
| 3 | 内部错误 | 未捕获异常（输出堆栈到 stderr，提示提 issue） |

### 7.3 完整示例会话（订单导出仓库）

> 约定：`<you>` 表示你本人；worktree 根为 `../order-service-wt-T2`（由 `worktree_root` + repo 名 + 卡 id 生成）。

```bash
# ── 0. 一次性初始化 ──────────────────────────────────────────────
cd order-service
npx gatelane init --with-hooks --with-action
# 产出 .gatelane/ 全套目录、config.yaml、prompts/、AGENTS.md 摘要块、gitignore 追加、hook、CI 工作流

# ── 1. 粗需求 → 规格 ─────────────────────────────────────────────
npx gatelane spec new order-export --from docs/rough-export.md
# 让 Agent 使用 .gatelane/prompts/spec-clarify.md 先列问题与假设 → 你回答 → 补全 specs/order-export.md
npx gatelane spec check order-export          # 有问题按提示修
npx gatelane spec approve order-export --by <you>
# → status: frozen, version: 1, 记录 spec_approved 事件

# ── 2. AI 拆卡 → 人审 → 拍 DAG ───────────────────────────────────
# 让 Agent 使用 .gatelane/prompts/split-cards.md，输入：冻结后的规格
# 产出 .gatelane/generated/split-draft.md（T1–T6 + 依赖 + write_scope + 覆盖矩阵）
npx gatelane card import .gatelane/generated/split-draft.md --dry-run
npx gatelane card import .gatelane/generated/split-draft.md
npx gatelane card check                        # 逐卡 DoR 校验，回写 plan.required（T1、T4 为 true）
npx gatelane dag check                         # 检查环 / 同层冲突 / 共享文件
npx gatelane dag show --format md              # → generated/dag.md（4 波、关键路径、并行组）

# ── 3. Wave 1：契约卡 T1（必审计划） ───────────────────────────────
# 让 Agent 按 prompts/plan.md 产出 plans/T1.md
npx gatelane plan approve T1 --by <you>
npx gatelane dispatch T1                       # 建 worktree + 分支 feat/t1-order-export-contract，生成派单包
cd ../order-service-wt-T1
#   Agent 按派单包实现……（先写失败测试 → 实现 → 自证）
npx gatelane verify T1
npx gatelane gate pr --card T1                 # 全绿后提交 PR
npx gatelane review record T1 --by <you> --approve --note "契约可冻结"
npx gatelane card move T1 reviewed
git push -u origin feat/t1-order-export-contract   # 平台合并 PR（CI 中同样跑 gate）
npx gatelane card move T1 merged --by <you>
cd ../order-service

# ── 4. Wave 2：T2 与 T3 并行 ────────────────────────────────────
npx gatelane next --n 3                        # 推荐：T2、T3（同层、文件不冲突）
npx gatelane dispatch T2                       # → ../order-service-wt-T2（feat/t2-order-export-backend）
npx gatelane dispatch T3                       # → ../order-service-wt-T3（feat/t3-order-list-export）
# 两个 Worker 各自只拿到自己的派单包（见 8.2），并行工作

# T2 完成后（T3 同理）：
cd ../order-service-wt-T2
npx gatelane verify T2                         # 写 evidence/T2/verify.json（带 HEAD）
npx gatelane ac confirm T2 AC5 --by <you> --note "无权限账号实测 403"
npx gatelane gate pr --card T2                 # 首次可能被 G006/G008 警告，按报告修复
#   若 G001 报告改动越界 → 还原越界文件；若 G004 报 head 不匹配 → 先提交再 verify 再 gate
npx gatelane verify T2 && npx gatelane gate pr --card T2 --strict
npx gatelane review record T2 --by <you> --approve
npx gatelane card move T2 reviewed
#   推送 → 合并 PR（人工批准）→
npx gatelane card move T2 merged --by <you>
cd ../order-service

# ── 5. Wave 3：T4 权限与审计（高风险，人审计划与代码） ───────────────
npx gatelane next                              # → T4（依赖 T2 已合并）
npx gatelane plan approve T4 --by <you>        # 安全用例：403、审计字段、越权
npx gatelane dispatch T4
#   …… verify / gate / review / move reviewed / merge → merged

# ── 6. Wave 4：T5 文档 ∥ T6 集成回归 ─────────────────────────────
npx gatelane next                              # → T5、T6
npx gatelane dispatch T5 && npx gatelane dispatch T6
#   T6 负责挂载 src/server/routes/index.ts、E2E 与全量回归
#   均完成后：verify → gate → review → merged → done

# ── 7. 归档、指标、复盘 ─────────────────────────────────────────
npx gatelane card move T2 done
npx gatelane archive --done                    # → .gatelane/archive/arch-0001/（cards/ + SUMMARY.md）
npx gatelane status                            # 终端看板
npx gatelane metrics                           # 一次通过率 / 返工率 / 周期 / 人工介入...
npx gatelane retro                             # → .gatelane/retro/2026-12-20.md（含归因追问与规则草稿）
```

### 7.4 输出物清单（一次完整流程后应存在）

| 路径 | 产出命令 | 说明 |
| --- | --- | --- |
| `.gatelane/specs/order-export.md` | spec new/approve | 冻结规格 |
| `.gatelane/cards/T1..T6*.md` | card import / archive | 任务卡（完成后移入 archive） |
| `.gatelane/plans/T4.md` | plan approve | 人审计划（归档时移走） |
| `.gatelane/generated/dag.md` | dag show | 波次、关键路径、并行组 |
| `.gatelane/generated/dispatch/T2.md` | dispatch | 派单包 |
| `.gatelane/evidence/T2/verify.json` | verify | 证据（不提交） |
| `.gatelane/evidence/T2/manual.yaml` | ac confirm | 人工确认（提交） |
| `.gatelane/generated/gate/T2-<sha>.md` | gate pr | 门禁报告 |
| `.gatelane/metrics/events.jsonl` | 各命令 | 事件流（提交） |
| `.gatelane/archive/arch-0001/SUMMARY.md` | archive | 归档摘要 |
| `.gatelane/retro/2026-12-20.md` | retro | 复盘草稿 |

---

## 8. Prompt 模板与 Agent / Skill / CI 适配

### 8.1 内置 Prompt 模板

`gatelane init` 把下列模板写入 `.gatelane/prompts/`（用户可改，`prompts sync` 更新）：

| 文件 | 使用阶段 | 输入 | 输出 | 硬性约束（写进 Prompt） |
| --- | --- | --- | --- | --- |
| `spec-clarify.md` | ①→③ | 粗需求 / 现有规格 | ① 问题清单 + 默认假设（≤ 8 条，按重要性排序）；② 补全后的规格草案 | **先提问、不要直接改代码**；不确定的标「待确认」；不编造未给出的业务规则 |
| `split-cards.md` | ④ | 冻结规格 | `gatelane card import` 兼容的多卡 Markdown（T1–Tn） | 契约卡先行；垂直切片；每卡单一目的、可独立合并；AC 1–7 条可判定；必须给 `write_scope`、`depends_on`、`out_of_scope`；同时输出依赖分层与**覆盖矩阵**（规格条目 → 卡 ID）；无依据内容标「待确认」 |
| `plan.md` | ⑥ 计划门 | 任务卡 + 契约 + 相关路径 | `plans/<id>.md`（frontmatter + 正文） | 改动文件必须都在 `write_scope` 内；每步可验证；给出风险与备选；不写代码 |
| `review.md` | ⑨ AI 初审 | diff + 卡 + 契约 | 分级问题列表（阻断/重要/建议/疑问） | 每条含位置、原因、建议改法；无问题的类别写「未发现」；不确定要标注；不凑数 |
| `retro.md` | ⑩ 复盘 | 事件/失败 gate/返工清单 | 归因结论 + 规则/测试改进建议 | 只依据数据，不臆测；每条建议要落到「规则/测试/模板/清单」之一 |

**`split-cards.md` 核心输出格式（Prompt 中给出的骨架，节选）：**

````markdown
按以下格式输出每张卡（多张卡重复此块，`gatelane card import` 直接解析）：

---
id: T1
title: 契约：导出接口、列定义与错误码
type: contract
status: backlog
risk: medium
size: S
depends_on: []
write_scope:
  - docs/specs/order-export.md
  - src/types/orderExport.ts
  - src/features/order-export/columns.ts
read_only: []
contract_refs:
  - spec: order-export
    version: 1
acceptance:
  - id: AC1
    text: <可判定的验收标准>
    verify: "manual"
verify_commands: []
out_of_scope:
  - 不实现导出逻辑
  - 不改前端
---

## 目标与背景
<...>
## 边界与失败路径
<...>

---
输出末尾必须附：
## 依赖分层
## 并行分组建议
## 需求覆盖矩阵（规格条目 → 卡 ID）
````

### 8.2 派单包结构（`dispatch` 渲染）

```markdown
# 派单包 · T2 · 后端导出 CSV 核心逻辑

> 只做这一张卡。遇到范围外问题：停下、汇报，不要顺手改。

## 1. 任务卡
（嵌入 cards/T2-*.md 全文）

## 2. 冻结契约（禁止修改）
- 规格：order-export @ v1（docs/specs/order-export.md）
（摘录规格中与导出接口/列定义/错误码相关的章节）

## 3. 文件所有权
- ✅ 允许修改（write_scope）：
  - src/features/order-export/exportCsv.ts
  - src/features/order-export/exportCsv.test.ts
  - src/server/routes/order-export.ts
- 📖 只读参考：
  - src/features/order-export/columns.ts
  - src/types/orderExport.ts
- ⛔ 禁止修改：其他一切文件（尤其 routes/index.ts、package.json、.gatelane/specs/）

## 4. 验证与验收
- 命令：`npm test -- order-export`、`npm run typecheck`、`npm run lint`
- AC：AC1–AC5（见卡）；manual AC 完成后提醒人工执行
  `gatelane ac confirm T2 AC5 --by <you>`

## 5. 工作流程（必须按顺序）
0. 开工上报：`gatelane agent report --card T2 --state working --step "阅读卡片与契约"`
   （若由 `gatelane agent watch T2 -- <启动命令>` 包装启动，起止与心跳自动上报，仅需阶段切换时 report）
1. 复述理解 + 输出计划（≤ 10 行）→ 等待确认（本卡 plan.required=false，可自检后开始）
2. 先写失败测试（`--state testing --step "编写/运行失败测试"`），确认因预期原因失败
3. 最小实现使其通过；不做范围外改动；不新增依赖（`--state working --step "实现 AC1–AC4"`）
4. 运行验证命令，贴出输出摘要（`--state verifying --step "gatelane verify T2"`）
5. 提交 → 运行 `gatelane verify T2` → `gatelane gate pr --card T2`
6. 修复门禁问题直至通过；开 PR，附 AC 对账表（AC → 命令/测试 → 实际输出）
7. 收尾上报：`--state exited --note "PR #12 已开"` 或 `--state blocked --note "<阻塞原因>"`

## 6. 熔断（触发任一立即停止并汇报）
同一问题失败 2 次；需要改契约；需要改范围外文件；需要新增依赖；验证命令超时。

## 7. 交付物
PR 链接 + AC 对账表 + 偏离说明 + 遗留问题。

## 8. 上下文索引
- 项目规则：AGENTS.md
- 分支 / worktree：feat/t2-order-export-backend / ../order-service-wt-T2
```

### 8.3 Agent 适配

- **MVP 不直接调用任何 Agent API**：`dispatch` 生成派单包与 worktree，并打印启动命令提示；配置 `agents.default_launch`（如 `trae`、`claude`）后可用 `gatelane dispatch T2 --launch` 在新 worktree 目录中启动它（`spawn` 继承终端）。
- **Worker 的最小上下文**就是派单包 + 工作区文件；不把其他卡、整份需求、其他会话塞给它。
- **启动并观察**：`dispatch --launch` 在 worktree 内以 `gatelane agent watch T2 --agent <name> -- <launch command>` 包装执行，自动写开始/退出与周期心跳；宿主无法进程包装时（如在 IDE 里手工对话），由 Agent 在阶段切换时调用 `gatelane agent report` 更新 `state/step`。看板只读取 `runtime/agents/*.json` 与事件流，不接触 Agent 内部。
- 可选 `agents.launch_commands` 映射（如 `{ light: "codex", heavy: "claude" }`），后续迭代。

### 8.4 Skill 壳

仓库 `examples/skills/gatelane/SKILL.md` 提供可复制的宿主 Skill 说明（按 TRAE / Claude Code 等宿主的技能格式微调），核心内容：

```markdown
# gatelane 开发流程技能
当用户要求按 gatelane 流程开发时：
1. 规格阶段：用 .gatelane/prompts/spec-clarify.md 先提问补全，再提示用户执行
   `gatelane spec check <id>` 与 `gatelane spec approve <id> --by <name>`；不要绕过人工确认。
2. 拆卡阶段：用 split-cards.md 输出卡片 → `gatelane card import --dry-run` → 人审后 import → `gatelane dag check`。
3. 执行阶段：只按 `gatelane dispatch <id>` 生成的派单包工作；不得修改 write_scope 之外的文件；
   每个阶段切换调用 `gatelane agent report --card <id> --state <state> --step "<当前动作>"`，让看板看得到在做什么。
4. 收尾：`gatelane verify <id>` → `gatelane gate pr --card <id>`；门禁未通过不得声称完成。
禁止：跳过 gate、修改 .gatelane/specs、伪造证据、删除/跳过测试、在看板改状态或审批。
```

### 8.5 CI 适配（GitHub Actions 模板）

`gatelane ci init` 生成：

```yaml
name: gatelane-gate
on:
  pull_request:
    types: [opened, synchronize, reopened]

jobs:
  gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Install deps
        run: |
          if [ -f package-lock.json ]; then npm ci || true; fi
      - name: Resolve card id
        id: card
        run: |
          BR="${GITHUB_HEAD_REF:-$GITHUB_REF_NAME}"
          ID=$(echo "$BR" | npx gatelane card id-from-branch "$BR" || true)
          if [ -z "$ID" ]; then
            BODY=$(echo "${{ github.event.pull_request.body }}" | grep -oE 'Card:[[:space:]]*[A-Za-z0-9_-]+' | head -1 | sed 's/Card:[[:space:]]*//')
            ID="$BODY"
          fi
          echo "id=$ID" >> "$GITHUB_OUTPUT"
      - name: Verify
        env:
          GATELANE_NO_COLOR: "1"
        run: npx gatelane verify "${{ steps.card.outputs.id }}"
      - name: Gate
        env:
          GATELANE_NO_COLOR: "1"
        run: npx gatelane gate pr --card "${{ steps.card.outputs.id }}" --base "origin/${{ github.base_ref }}" --json > gate.json
      - name: Upload gate report
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: gate-report
          path: gate.json
```

说明：`npx gatelane` 在 MVP 阶段通过 git 依赖或本地打包使用（例如仓库 devDependency 指向本地 tarball）；正式发布后改为固定版本。其他 CI（GitLab / Jenkins）只需复制「install → resolve id → verify → gate pr」四步并依赖退出码。

---

## 9. 非功能性需求

| 类别 | 要求 |
| --- | --- |
| 确定性 | 相同输入与 git 状态产生相同结果（不含时间戳的部分）；`dag` 输出排序固定（layer → id）；`gate` 规则判定不依赖机器本地环境 |
| 幂等 | `init` / `hooks install` / `ci init` 重复执行不重复追加；`dag build` / `gate pr` / `verify` 可重复运行；`archive` 重复执行不会二次归档同一张卡 |
| 性能 | `dag check`：500 张卡 ≤ 300ms；`gate pr`：200 个变更文件 ≤ 2s（不含 verify 命令执行）；`status` ≤ 500ms；`/api/snapshot`（200 卡 + 50 Agent）≤ 100ms；`board` 冷启动 ≤ 1s |
| 跨平台 | Windows / macOS / Linux；仓库内路径用 POSIX 语义，文件系统操作经适配层转换；命令执行在 Windows 用 `cmd /d /s /c`，其余用 `sh -c`；换行统一 LF 比较 |
| 数据安全 | 默认不联网、零遥测；`verify.json` 默认不提交、仅保留输出末尾 N 行（默认 80）；`gate` 密钥命中只展示掩码（前 4 + 后 2 字符）；绝不把完整密钥写入报告或事件 |
| 看板安全 | 仅监听回环地址（默认 `127.0.0.1`，拒绝非回环 `--host`）；校验 `Host` 为 localhost/127.0.0.1/::1；写请求要求 `X-Gatelane-Board: 1` 头 + JSON Content-Type + 同源 Origin；不设 CORS；不提供远程访问与鉴权（明确不做多人） |
| 看板实时性 | 文件变更防抖 ≤ 200ms 经 SSE 推送新快照；每个心跳周期复判存活；SSE 断线浏览器自动重连并全量刷新；写失败不产生半更新（先校验后原子写，见 6.9） |
| 文件安全 | 修改任何文件均「临时文件 + 原子 rename」；写入前校验 schema；frontmatter 修改保留注释（`yaml` 文档 API）；不改正文 |
| 依赖与环境 | Node.js ≥ 20（建议 20/22 LTS）；`git` ≥ 2.30（worktree 支持）；无全局安装要求（`npx` 可运行） |
| 可观测性 | 每个规则输出 `rule id`；`-v` 打印执行的 git 命令与规则判定依据；错误信息包含「发生了什么 + 怎么修」 |
| 可访问性 | 非 TTY / `CI=true` 自动禁用颜色；所有命令 `--json` 可被机器解析 |
| 可维护性 | `core/` 纯逻辑、无 I/O；规则逐条单测；fixture 仓库做端到端；核心规则行覆盖率 ≥ 80% |
| 兼容性 | 卡片/规格 schema 带 `schema_version`（可在 config `version` 体现）；不兼容变更需提供迁移命令 `gatelane migrate` |

---

## 10. 技术架构与仓库结构

### 10.1 源码目录

```text
gatelane/
├─ package.json                 # bin: { "gatelane": "dist/cli.js" }
├─ tsconfig.json  tsup.config.ts  vitest.config.ts
├─ src/
│  ├─ cli/
│  │  ├─ index.ts               # 注册子命令、统一错误处理与退出码
│  │  └─ commands/              # init.ts spec.ts card.ts plan.ts dag.ts dispatch.ts
│  │                            # verify.ts ac.ts gate.ts review.ts status.ts next.ts
│  │                            # metrics.ts retro.ts archive.ts hooks.ts ci.ts
│  │                            # agent.ts board.ts flow.ts
│  ├─ core/
│  │  ├─ config/                # schema.ts（zod） load.ts
│  │  ├─ model/                 # card.ts spec.ts plan.ts dag.ts evidence.ts gate.ts event.ts
│  │  ├─ spec/                  # check.ts approve.ts revise.ts
│  │  ├─ card/                  # check.ts state.ts import.ts
│  │  ├─ dag/                   # build.ts layers.ts criticalPath.ts conflict.ts render.ts
│  │  ├─ dispatch/              # ready.ts packet.ts
│  │  ├─ verify/                # run.ts evidence.ts ac.ts
│  │  ├─ gate/                  # diff.ts rules/{scope,testIntegrity,contract,evidence,secrets,debug,protected,docs,size,conflictMarkers}.ts report.ts
│  │  ├─ metrics/               # events.ts aggregate.ts
│  │  ├─ retro/                 # collect.ts render.ts
│  │  ├─ agents/                # runtime.ts heartbeat.ts status.ts
│  │  ├─ board/                 # snapshot.ts dagEdit.ts layout.ts
│  │  ├─ flow/                  # templates.ts check.ts run.ts
│  │  └─ rules/                 # registry.ts vagueWords.ts text.ts
│  ├─ board/
│  │  ├─ server/                # server.ts routes.ts sse.ts watcher.ts security.ts static.ts
│  │  └─ api/                   # snapshot.ts dag-edit.ts layout.ts types.ts
│  ├─ adapters/
│  │  ├─ git/                   # git.ts diff.ts worktree.ts hooks.ts
│  │  ├─ fs/                    # atomic.ts frontmatter.ts glob.ts
│  │  ├─ prompts/               # templates.ts sync.ts
│  │  └─ ci/                    # githubAction.ts
│  └─ shared/                   # errors.ts exitCodes.ts logger.ts ids.ts slug.ts
├─ web/                         # 看板前端（Vite + React + React Flow）
│  ├─ index.html  vite.config.ts
│  └─ src/                      # App.tsx views/{KanbanView,AgentsView,DagEditor}.tsx api/client.ts
├─ templates/                   # spec.md card.md plan.md config.yaml prompt/*.md pr.md
├─ examples/
│  ├─ order-service/            # 迷你 fixture 仓库（6 卡全流程）
│  └─ skills/gatelane/SKILL.md
└─ tests/
   ├─ unit/                     # dag / rules / gate / state / frontmatter
   ├─ integration/              # CLI 命令 + 临时 git 仓库
   └─ e2e/                      # 完整示例会话脚本
```

### 10.2 核心类型（节选）

```ts
export type CardType = 'contract' | 'feature' | 'bugfix' | 'refactor' | 'spike' | 'docs' | 'integration' | 'hotfix';
export type CardStatus = 'backlog' | 'ready' | 'planned' | 'in_progress' | 'verified'
  | 'reviewed' | 'merged' | 'done' | 'blocked' | 'rejected';

export interface Acceptance { id: string; text: string; verify: string; } // "cmd:0" | "manual"
export interface ContractRef { spec: string; version: number; }

export interface Card {
  id: string; title: string; type: CardType; status: CardStatus;
  risk: 'low' | 'medium' | 'high'; size: 'S' | 'M' | 'L';
  dependsOn: string[]; writeScope: string[]; readOnly: string[];
  contractRefs: ContractRef[]; acceptance: Acceptance[];
  verifyCommands: string[]; outOfScope: string[];
  estimatedFiles?: number; reviewer?: string | null;
  plan?: { required: boolean; approvedBy?: string | null; approvedAt?: string | null };
  body: string;                       // 正文原样保留
  filePath: string;
}

export interface GateViolation {
  rule: string;                 // "G001"
  key: string;                  // "scope"
  effectiveLevel: 'block' | 'warn' | 'advisory';
  message: string; target?: string; hint?: string; waived?: boolean;
}
export interface GateReport {
  card: string; head: string; base: string; passed: boolean;
  violations: GateViolation[]; evidence: { verifyPassed: boolean; fresh: boolean; acCovered: string[]; acMissing: string[] };
  generatedAt: string;
}

export type AgentState = 'claimed' | 'planning' | 'waiting_approval' | 'working'
  | 'testing' | 'verifying' | 'blocked' | 'exited';

export interface AgentRuntime {
  card: string; agent: string; state: AgentState;
  step?: string; note?: string; branch?: string; worktree?: string;
  pid?: number; exitCode?: number;
  startedAt: string; heartbeatAt: string;
  alive: boolean;                       // 派生：活跃态且心跳未超 TTL
}

export interface DagEditRequest {
  baseHashes: Record<string, string>;   // cardId -> 快照中的 cardHash（乐观锁）
  deps: Record<string, string[]>;       // 仅被修改的卡：cardId -> 新 depends_on（边 A→B 存为 B: [..., A]）
}
export interface DagEditResult {
  ok: boolean; added: [string, string][]; removed: [string, string][];
  issues: RuleFinding[];                // 复用 core/dag 校验结果
}
```

### 10.3 错误模型

```ts
export class GatelaneError extends Error {
  constructor(
    public code: 'USAGE' | 'CONFIG' | 'NOT_FOUND' | 'GIT' | 'VALIDATION' | 'INTERNAL',
    message: string,
    public hint?: string,
    public details?: unknown,
  ) { super(message); }
}
```

CLI 统一捕获：`USAGE/CONFIG/NOT_FOUND/GIT → 2`；`VALIDATION → 1`；其他 → 3（打印堆栈并提示提 issue）。业务校验不走异常，而是返回 `RuleFinding[]`，由命令决定退出码。

### 10.4 关键流程（`gate pr` 时序）

```text
cli/gate
  → adapters/git.diff(base, head)        // name-status + unified diff
  → core/card.load(cardId)               // 解析卡片 + config
  → core/gate 逐规则执行 G001..G010       // 每条规则只读 diff 与上下文，返回 GateViolation[]
  → 应用 override → 计算 effectiveLevel 与 passed
  → adapters/fs 写入 generated/gate/*.md & .json
  → core/metrics.append(gate_run)
  → 退出码：block ? 1 : 0
```

### 10.5 测试夹具策略

- `examples/order-service/`：最小可运行的 Node 项目（含 6 张示例卡、1 个冻结规格、测试脚本），用于 e2e 演示与测试。
- 测试中用临时目录 `fs.mkdtemp` + `git init` 构造隔离仓库；每个用例结束后清理。
- 快照测试只用于终端文本与 Markdown 报告（不含时间戳：渲染时把时间注入为可固定参数）。

---

## 11. 开发里程碑

> 原则：每个里程碑都以「能在示例仓库中演示 + 自动化测试通过」为完成标准；所有里程碑共同守住 1.3 的非目标清单。阶段之间可调整，但每个阶段必须可用。

### M0 · 脚手架与基线

| 项 | 内容 |
| --- | --- |
| 范围 | 仓库初始化、`tsup`/`vitest`/`tsconfig`、`config` schema（zod）与加载、frontmatter/原子写/git 适配层、`shared`（错误、退出码、日志、slug）、`init` 命令、内置模板与 Prompt 文件 |
| 验收 | `gatelane init` 生成 4.1 全部目录与文件；重复执行不重复追加 AGENTS.md / .gitignore；`--help` 列出全部命令；`npm test` 与 `npm run build` 通过 |
| 产出 | `dist/cli.js` 可 `node dist/cli.js init` 运行 |

### M1 · 规格 / 任务卡 / DAG

| 项 | 内容 |
| --- | --- |
| 范围 | `spec new/check/approve/revise/show`；`card new/check/import/list/show`；`dag build/show/check`；规则 S001–S005、C001–C014、D001–D008；冲突检测与关键路径；`--json` 输出 |
| 验收 | `examples/order-service` 中 6 张示例卡解析通过；`dag show` 输出 4 个波次、关键路径 `T1 → T2 → T4 → T6`、最大并行度 2；夹具用例证明：环 → D001、同层文件冲突 → D002、共享文件冲突 → D003、主观 AC → C003 均能命中；`card import --dry-run` 不落盘 |
| 产出 | `generated/dag.md` / `dag.json`、`card check` 报告 |

### M2 · 自证与门禁

| 项 | 内容 |
| --- | --- |
| 范围 | `verify`、`ac confirm`、`gate pr`（G001–G011）、`gate staged`、报告（Markdown + JSON）、override、事件写入、`status`、`next` |
| 验收 | 每条 G 规则至少有 1 个命中用例与 1 个通过用例；`verify` 写入带 HEAD 的 `verify.json`；amend 后旧证据被判过期；`gate pr` 的 block/warn/advisory 退出码符合 7.2；override 写入报告与事件；`--json` 输出可被 jq 解析 |
| 产出 | `generated/gate/*.md`、`events.jsonl` |

### M3 · 计划门 / 派单 / 状态机 / 归档

| 项 | 内容 |
| --- | --- |
| 范围 | `plan show/approve`、`dispatch`（就绪校验、WIP、计划门、worktree、派单包）、`card move` 全状态机、`review record`、`archive --done` |
| 验收 | `dispatch T2`、`dispatch T3` 在示例仓库生成两个 worktree 与两份最小上下文派单包；WIP 超限被拦截（`--force` 记录事件）；`plan.required` 对契约卡/高风险卡/首卡自动置 true；非法状态迁移（如未评审直接 merged）被拒绝；`archive --done` 移动卡片并生成 `SUMMARY.md` 且不重复归档 |
| 产出 | worktree、`generated/dispatch/*.md`、归档目录 |

### M4 · 本地看板与 DAG 手动编排

| 项 | 内容 |
| --- | --- |
| 范围 | `agent report/list/watch` 与 `runtime/agents/*.json` 心跳；`board` 服务（静态资源 + `/api/snapshot` + `/api/stream` SSE + 文件监听防抖 + Host/Origin/自定义头校验 + 写锁）；看板视图（按状态分列 + 顶部汇总：工作中 Agent 数 / WIP / 阻塞）；Agents 面板（谁在工作、各自任务卡与当前 step、心跳/失联/阻塞高亮、最近活动）；DAG 编辑器（React Flow：拖拽加/删依赖、草稿预览、环/冲突即时校验并禁用保存、`PUT /api/dag` 写回 `depends_on` + 乐观锁 409、布局保存 `layout.yaml`） |
| 验收 | 示例仓库运行 `gatelane board` 能打开三个视图；用 `agent report` / `agent watch` 模拟两个 Worker，看板顶部显示「工作中 Agent：2」，Agents 面板显示各自卡与当前 step；停止上报超过 TTL 后判为「失联」且不再计入工作中；在 DAG 视图拖出新边使 T2 与 T3 同层冲突或形成环 → 保存按钮禁用且提示规则 ID 与路径；拖出合法边 → 保存成功、`depends_on` 回写且 `dag_edited` 事件入库、波次与关键路径刷新；并发修改（baseHashes 不符）返回 409 且不落盘；非回环 Host / 缺 `X-Gatelane-Board` 头的写请求返回 403；`agent watch -- node -e "process.exit(3)"` 退出码为 3 且 runtime 记录 `exited`/`exit_code=3`；`agents.max_total: 2` 时第 3 个 `dispatch` 被槽位校验拒绝（`--force` 留痕），Agent 退出或心跳过期后槽位释放可再派 |
| 产出 | `gatelane board` 页面（`dist/board-web/`）、`runtime/agents/*.json`、`generated/board/layout.yaml`、`agent_activity` / `dag_edited` 事件 |

### M5 · 自动化与闭环

| 项 | 内容 |
| --- | --- |
| 范围 | `hooks install`、`ci init`、`metrics`、`retro`（含 `--draft-rules`）、`prompts sync`、AgentFlow MVP（`flow list/check/start/status/advance/abort` + `feature-standard` / `bugfix-standard` 模板，见 15.9）、Skill 示例、示例演练脚本 |
| 验收 | pre-commit 能拦截暂存区中的密钥/调试残留/受保护路径；生成的 GitHub Actions 工作流语法有效并在示例仓库跑通；`metrics` 输出与 `events.jsonl` 手算一致；`retro` 生成复盘草稿；`gatelane flow check` 对内置模板通过、对缺门禁/无界循环模板报 error；`gatelane flow start T2` 可按 `feature-standard` 推进并写 `flow_step`；`examples/order-service/demo.sh` 一条命令演示「看板显示 2 个工作中 Agent → 派单 → 违规被门禁拦截 → 修复 → 通过 → 归档」 |
| 产出 | hooks、CI 模板、`retro/*.md`、`snapshot.md`、`flows/*.yaml`、可复现 Demo |

### M6 · 作品化与发布

| 项 | 内容 |
| --- | --- |
| 范围 | README（含架构图、对比表、看板与门禁 Demo GIF、Quickstart）、文档、CHANGELOG、LICENSE（MIT）、自用前后数据表、1–2 篇技术文章 |
| 验收 | 陌生人按 README 能从零跑通示例，无需口头补充；`gatelane` 在 npm 名称可用或已改名；自用评估报告完成（见 12.4）并附在 README「Effect」一节 |
| 产出 | 可展示的开源仓库 + 数据 + 演示 |

---

## 12. 测试与自用评估方案

### 12.1 测试分层

| 层级 | 范围 | 工具 | 要求 |
| --- | --- | --- | --- |
| 单元测试 | `core/**` 纯逻辑：DAG 算法、冲突检测、各规则函数、状态机、frontmatter、报告渲染 | vitest | 核心规则行覆盖率 ≥ 80%；每条规则有正/反用例 |
| 集成测试 | CLI 命令 + 临时 git 仓库（`fs.mkdtemp` + `git init`） | vitest + execa | 覆盖退出码、生成的报告文件、`events.jsonl` 追加 |
| 看板测试 | 启动临时 board 实例，调用 `/api/snapshot`、`/api/stream`（SSE 首包）、`PUT /api/dag`（合法 / 环 / 冲突 / 409 / 锁定卡 / 403）、`PUT /api/dag/layout`；可选 Playwright 冒烟（拖出一条依赖并保存） | vitest + fetch / Playwright | 保存路径、并发保护、安全校验必须有自动化用例；不依赖真实浏览器完成核心断言 |
| 端到端 | `examples/order-service` 全流程脚本（模拟 Worker 改动） | shell 脚本 + CI | M5 起必须全绿；Demo 即 e2e |
| 手工验收 | 在真实个人项目里按 7.3 会话走一遍 | 自查清单 | M6 前完成 |

### 12.2 核心用例矩阵（节选，开发时逐条落实）

| 模块 | 用例 | 期望 |
| --- | --- | --- |
| dag | 链式 T1→T2→T3 | 3 层；关键路径 T1→T2→T3 |
| dag | 菱形 T1→{T2,T3}→T4 | 3 层；Wave 2 并行 `{T2,T3}` |
| dag | T2↔T3 互相依赖 | D001，输出环路径，退出码 1 |
| dag | 自依赖 | C006 |
| dag | 同层两卡 `write_scope` 分别为 `src/features/order-export/**` 与 `src/features/order-export/exportCsv.ts` | D002 冲突 |
| dag | 同层两卡为 `src/features/order-export/**` 与 `src/pages/order-list/**` | 不冲突 |
| dag | 同层两卡都含 `src/server/routes/index.ts`（shared_files） | D003 |
| dag | 关键路径权重相同并列 | 取 id 较小者，输出稳定 |
| card | 每条 C 规则各构造 1 个违例夹具 | 命中对应规则 ID、消息含修复提示 |
| card | `risk: high` 且 `reviewer` 为空 | C010 |
| card | bugfix 卡正文无「复现」 | C008 |
| card | `contract_refs` 指向 draft 规格 | C007 |
| spec | 验收标准写「体验良好」 | S004 |
| spec | 「待确认问题」非空即 approve | `spec approve` 拒绝执行，退出码 1 |
| state | verified → merged（无 review） | `card move` 拒绝，列出缺失项 |
| state | reviewed → merged（HEAD 无通过 gate 记录） | 拒绝 |
| verify | 命令退出非零 | `verify.json.passed=false`；退出码 1 |
| verify | 提交后未重跑 verify 直接 gate | G004 报 `head mismatch` |
| verify | manual AC 未确认 | G004 报缺失 AC |
| gate | 改 `src/pages/order-list/OrderListPage.tsx`（不在 T2 write_scope） | G001 |
| gate | 只改 `.gatelane/evidence/T2/manual.yaml` | G001 放行（隐式允许清单） |
| gate | 删除一个 `it(...)` 或用例数净减少 | G002 |
| gate | 新增 `it.skip(` | G002 |
| gate | 非 contract 卡修改 `src/types/orderExport.ts` | G003 |
| gate | 规格升到 v2 后仍用旧版卡运行 gate | G003 |
| gate | 新增行含 `sk-...` 测试密钥 | G005；报告只显示掩码 |
| gate | 新增 `console.log` | G006（warn，不改退出码；`--strict` 时退出 1） |
| gate | 修改 `.github/workflows/ci.yml` | G007 |
| gate | feature 卡未改任何 docs/CHANGELOG | G008（warn） |
| gate | 改动 12 个文件 | G009（warn） |
| gate | 新增 `<<<<<<< HEAD` | G010 |
| gate | `--override G008 --reason ... --by ...` | 报告标记已豁免，退出码 0（若无其他 block） |
| board | 已有 T1→T2，草稿提案加 `T1.depends_on=[T2]`（成环） | 422 / 校验 `ok=false`，返回环路径，不落盘 |
| board | 草稿提案让同层两卡 `write_scope` 冲突 | 被 D002 拦截，不落盘 |
| board | 草稿加合法边 `T4.depends_on=[T3]` | 校验通过；`PUT /api/dag` 返回 200，仅对应卡 `depends_on` 变化，正文与注释保留，写入 `dag_edited` 事件，后续波次/关键路径正确 |
| board | 快照后卡片被外部修改（hash 变化）再保存 | 409，不落盘，提示刷新 |
| board | 尝试修改 `in_progress` 卡的 `depends_on` | 拒绝（锁定），不落盘 |
| board | 保存布局 `{positions}` | 只写 `generated/board/layout.yaml`，不改卡片、不写事件 |
| board | 非 localhost 的 `Host` / 写请求缺 `X-Gatelane-Board: 1` | 403 |
| agent | `agent report --card T2 --state working --step "..."` | runtime 文件写入；看板统计 working=1 并展示 step；SSE 推送新快照；`agent_activity` 事件记录 |
| agent | 停止上报超过 `heartbeat_ttl_seconds` | 判为 stale（失联），不再计入工作中，界面高亮 |
| agent | `agent watch T2 -- node -e "process.exit(3)"` | runtime 写 `exited` / `exit_code=3`；包装命令退出码 3；事件记录 |
| agent | `agents.max_total: 2` 且已有 2 个 Agent 占用槽位时再 `dispatch T3` | 拒绝并提示槽位已满；`--force` 可越过且事件记 `force:true`；T2 退出或心跳超 TTL 后槽位释放、可正常派单 |
| flow | 模板缺 `gatelane verify` / `gatelane gate` / human 步骤 | `flow check` 报 F010 error，退出码 1；`dispatch` 匹配到该模板时阻断 |
| flow | `on_fail.goto` 无 `max_attempts`；或仅用 `next/on_pass` 形成环；或存在死路步骤 | 分别报 F006 / F005 / F004 error |
| flow | `prompt` 指向 `.gatelane/prompts/` 之外或含 `..`；`command` 非白名单（如 `rm -rf` / `gatelane init`）；`wait_for.event` 非法 | 报 F008 / F009 / F007 error |
| flow | `flow start T2` 后连续 `flow advance T2 --fail` 达到 `max_attempts`（2） | attempt 累计到上限后 `status=escalated`（不自动再循环）；人工处理后 `--pass` 继续或 `flow abort` 结束 |
| flow | flow 运行中模板被修改；或同一张卡已有活跃 flow 时再次 `flow start` | 运行实例按启动时 `flowHash` 继续，不受新模板影响；重复 start 被拒绝（退出码 1） |
| fs | 修改 frontmatter 后正文逐字节一致 | 通过 |
| fs | 手动在卡片中插入注释后再执行 `card check` 回写 | 注释保留 |
| init | 连续执行两次 `init` | 不产生重复段落、不覆盖已有 prompts |

### 12.3 MVP 发布验收清单

- [ ] 7.3 示例会话在 `examples/order-service` 中可复现（`demo.sh` 通过）
- [ ] 所有 S/C/D/G 规则有测试；CI（GitHub Actions）绿
- [ ] Windows 与 Linux 各跑通一次 e2e
- [ ] `--json` 输出稳定，错误信息都包含修复建议
- [ ] README 中「非目标」与本文件 1.3 一致
- [ ] 不联网、无遥测；`verify.json`、`runtime/` 与 `generated/` 不入库
- [ ] `gatelane board` 在示例仓库可实时看到「工作中 Agent 数量 + 各自任务/步骤」，DAG 编辑器可拖拽改依赖并即时校验；非回环 `Host` 或缺自定义头的写请求返回 403；`PUT /api/dag` 的 409/422 路径有自动化测试

### 12.4 自用评估方案（同时是面试数据的来源）

**目标**：用自己真实的任务，对比「不用 gatelane」与「用 gatelane」的差异；小样本、自比、诚实呈现。

**基线阶段（使用前）**：正常用 Agent 开发，累计 N ≥ 10–20 个任务（可用过去的真实记录回填），每个任务记一行：

| 字段 | 口径 |
| --- | --- |
| 首次 PR 通过率 | 首次提交 PR 后未被打回（无需修改）直接合并的比例 |
| 返工次数 | 审查打回次数 + 合并后被修改/回退次数 |
| 合并冲突次数 | 与主干或并行分支的冲突次数 |
| 人工介入次数 | 需要人纠正/收拾的次数（估算即可，口径保持一致） |
| 派单到合并时长 | 从开始让 AI 做到合并的时间 |
| 验收有证据的比例 | 改动有可复现验证记录（测试/命令/截图）的任务占比 |

**使用阶段**：按 7.3 流程做 N 个任务；前 5 项从 `events.jsonl` + `git` 统计，最后一项从 `verify.json` / `manual.yaml` 统计。**口径必须与基线一致**，否则不比较。

**报告模板（写入 README「Effect」一节）：**

```markdown
| 指标 | 基线（N=xx） | 使用 gatelane（N=xx） | 变化 |
| --- | --- | --- | --- |
| 首次 PR 通过率 |  |  |  |
| 平均返工次数/卡 |  |  |  |
| 合并冲突次数/卡 |  |  |  |
| 平均人工介入次数/卡 |  |  |  |
| 派单到合并（中位数） |  |  |  |
| 验收有证据比例 |  |  |  |

说明：个人使用数据，样本量小，仅作自比；未控制任务难度差异。
```

### 12.5 可复现 Demo 脚本（面试现场演示）

`examples/order-service/demo.sh` 固定演一遍以下剧本（不依赖真实 Agent，使用脚手架模拟 Worker）：

1. `init` → 展示目录与 `AGENTS.md` 摘要；
2. 导入 6 张示例卡 → `card check` → `dag show`（4 波、关键路径、并行组）；
3. `dispatch T2`、`dispatch T3` → 展示两份派单包与两个 worktree；后台启动 `gatelane board` 并用 `agent report` / `agent watch` 模拟两个 Worker 上报状态 → 看板顶部显示「工作中 Agent：2」，Agents 面板显示 T2/T3 的 state 与当前 step；
4. 看板 DAG 编辑器：拖出一条成环或同层冲突的边 → 保存禁用并提示规则与路径；改为合法边并保存 → 波次/关键路径刷新；保存一次布局；
5. 在 T2 worktree 中模拟 Worker 出错：**改了范围外文件 + 删了一条测试 + 留了 `console.log`**；
6. `gate pr --card T2` → 展示报告：`G001 ❌ / G002 ❌ / G006 ⚠️`，退出码 1；
7. 还原越界文件、恢复测试、删除日志 → `verify T2` → `gate pr --card T2` → 全绿；
8. `review record` → `move reviewed` → 模拟合并 → `move merged` → `move done`；
9. `archive --done`、`metrics`、`retro` → 展示归档摘要与指标表。

---

## 13. 风险与应对

| 风险 | 表现 | 应对 |
| --- | --- | --- |
| 规则误报造成摩擦 | 自己都嫌麻烦而绕过门禁 | 渐进严格度（先 `warn`，稳定后再 `block`）；所有阈值可配；`--override` 留痕而非硬卡死；每条规则可单独关闭 |
| Glob 冲突检测误报/漏报 | 并行卡被误判冲突或漏判 | 保守冲突策略 + 报告给出具体冲突条目与收窄建议；允许用 `depends_on` 显式串行；文档写清语义 |
| Agent 不按派单包工作 | 改范围外文件、删测试、扩范围 | 派单包明确列文件所有权与熔断；gate G001/G002/G007 + pre-commit 拦截；worktree 隔离保证不污染其他卡 |
| 证据过期 / 伪造 | verify 后 amend、手填 verify.json | G004 校验 `head_sha === HEAD`；`verify.json` 不提交（CI 中重跑验证）；本地文件被手改无法完全防，但事件日志 + CI 复核可发现 |
| 流程太重、自己不用 | 写完就吃灰 | 每条命令都必须解决自己最近真实遇到的痛点；自用优先；「最近没用到就不做」；示例仓库保证一条命令可跑 |
| 范围蔓延成「平台」 | 开始做通用看板/账号/模型接入 | 对照 1.3 非目标；看板只做「观察 + DAG 依赖编排」，不接审批/合并/权限；新需求先问「属于哪个流程环节、哪条规则」；里程碑外功能进 backlog 不阻塞发布 |
| 看板安全 | 本地服务被恶意网页（DNS rebinding/CSRF）或局域网设备访问 | 仅监听 `127.0.0.1` 并拒绝非回环 `--host`；校验 `Host` 为回环域名；写请求要求 `X-Gatelane-Board: 1` 头 + JSON Content-Type + 同源 Origin；不设 CORS；卡片内容默认按文本渲染，不启用 raw HTML |
| 看板与 CLI 并发写同一张卡 | 一边看板保存依赖、一边 `card check/move` 改 frontmatter | 文件 hash 乐观锁（409，不落盘）+ 服务端单队列串行写 + 临时文件原子写；冲突时提示刷新重试 |
| 看板前端复杂度拖慢主线 | 把时间花在 UI 细节而不是核心闭环 | 单页三视图；不在前端重写 DAG 算法（全部取自 `/api/snapshot` 与校验接口）；先用最简布局与默认样式，M4 之后再考虑体验优化 |
| 双层编排互相打架（DAG vs AgentFlow） | 两套东西都在调度或改状态，出现双写、绕过门禁 | 边界固定（15.9）：DAG 只管卡与调度（槽位/WIP），Flow 只管卡内步骤；Flow 无建卡/改依赖/改状态权；每卡同一时刻只跑一条 flow 且只占 1 个槽位；门禁/人工节点由 `flow check` 强制 |
| Windows 兼容 | 路径分隔符、CRLF、shell 差异 | 仓库内一律 POSIX；适配层归一化；Windows/Linux 双平台跑 e2e |
| 隐私与数据泄漏 | `verify` 输出含内部信息；事件含敏感内容 | `verify.json` 不提交、只存尾部 N 行；`gate` 密钥只显示掩码；事件只记元数据（命令、退出码、耗时），不记完整输出 |
| 命名冲突 / 发布阻碍 | npm 上已有同名包 | 发布前检索；准备备选名；仓库内命令名可统一替换（集中常量） |
| 个人视角局限 | 设计只对自己习惯有效 | 文档写明「单用户起步」；用 Prompt/Skill 让流程可移植；观察开源后外部 issue 再泛化 |

---

## 14. 作品化与面试展示

### 14.1 README 结构（仓库首页）

1. 一句话 + 两张 Demo GIF：① 本地看板显示 2 个 Agent 在工作及各自步骤、在 DAG 编辑器拖拽改依赖被校验；② 门禁拦截违规改动；
2. 问题：多 Agent 并行时的三类失控（输入不齐 / 协作失控 / 验收靠嘴）；
3. 它做什么：一张总流程图 + 一张命令表；
4. 为什么不用现成工具（见 14.2）；
5. Quickstart：`init → 示例仓库 → demo.sh`；
6. 核心设计：DAG 分层与文件所有权冲突、证据链、渐进严格度、本地看板的实时快照与 DAG 编辑一致性（各 1 段 + 架构图）；
7. Effect：12.4 的前后数据表（标注 N 与局限）；
8. 局限与非目标；
9. License。

### 14.2 「为什么不用现成工具」对比要点

| 现成方案 | 它解决了什么 | gatelane 的差异 |
| --- | --- | --- |
| Claude Code / Codex / Cursor / TRAE 内置并行与 subagents | 执行层并行、隔离、看板或会话 | 不管任务卡质量、契约冻结、文件所有权、证据对账、复盘回写 |
| Kiro / Replit Agent 4（规格驱动 + 自动拆解执行） | 平台内一体化 | 绑定平台；无 vendor-neutral 门禁与人工证据链 |
| Spec Kit（+ schedule 扩展）/ Taskmaster | 规格 → 任务 → 依赖/并行轮次 | 不管 PR 门禁、验收证据、状态机、归档复盘；需要人肉串流程 |
| Conductor / Nimbalyst / VibeCrew 等 | worktree 工作区、看板、PR 审阅 | 面向「跑起来」，不约束「按什么标准算完成」；gatelane board 不启动 Agent、不管理终端/工作区，只读仓库状态与 Agent 心跳，用于观察与编排依赖图，并与门禁共享同一套 `core/dag` |

一句话定位：**别人管「怎么并行写」，gatelane 管「凭什么开工、凭什么能合、教训有没有留下」。**

### 14.3 面试讲述模板（STAR 变体）

- **S（背景）**：我用多个 Agent 并行开发时，遇到三类问题——需求靠猜、并行改同一批文件、AI 说完成了但没证据。
- **T（目标）**：在不换掉现有 Agent 的前提下，做一个本地、可版本管理、能拦住自己的流程门禁。
- **A（行动）**：设计 `.gatelane/` 文件模型；实现 DAG 分层 / 关键路径 / 文件所有权冲突检测；做证据链（verify → 绑定 HEAD）；做渐进严格度门禁与豁免留痕；接 hook 与 CI；做本地看板（SSE 快照 + Agent 心跳 + React Flow DAG 编辑器与并发保护）。
- **R（结果）**：给出 12.4 的真实数据与前后的返工/首次通过率对比；演示看板观察两个 Agent 与拖拽编排 DAG、演示一次违规拦截。
- **L（反思）**：哪些设计被推翻（如为什么证据不提交、为什么冲突检测选保守策略、为什么看板只做观察与依赖边编辑而不做审批/状态流转、为什么波次不能手改）；哪些没做好（样本小、未在团队验证）。

**必须能接住追问的四个点：**

1. **DAG 与冲突检测**：为什么 DAG 不够，还要 `write_scope`？glob 与 glob 怎么判重叠？误报怎么办？（答：保守策略 + 串行或收窄，详见 6.1）
2. **证据链与防绕过**：`verify` 在 commit 后运行绑定 HEAD；`verify.json` 不入库，CI 重跑验证；为什么「只信命令退出码」。（详见 6.6、8.5）
3. **渐进严格度与权衡**：advisory / warn / block 怎么选？override 为什么必须留痕？门禁太严会怎样？（详见 6.5、13）
4. **看板的实时性与安全性**：为什么用 SSE + `fs.watch` 而不是 WebSocket？手动改 DAG 怎么防止把图改坏（同源校验 / 状态锁 / `baseHashes` 乐观锁 409 / 单队列原子写）？为什么只监听 `127.0.0.1` 并校验 `Host`/`Origin`/自定义头？（详见 6.9、第 15 章）

### 14.4 诚实边界

- 明确说明：这是**个人自用工具**、单用户视角、样本量小、未验证团队规模。
- 不声称「替代 Code Review」或「生产级平台」；讲清 gatelane 只覆盖「流程与门禁」这一层。
- 展示数据必须来自真实使用记录，能在仓库事件日志中查到。

### 14.5 可写的文章选题

1. 《为什么多 Agent 并行开发需要 DAG，而不只是任务队列》——讲分层、关键路径、文件所有权冲突；
2. 《把「AI 说完成了」变成证据：一个 repo-native 的 AI 开发门禁》——讲 verify/HEAD/AC 对账/防绕过；
3. 《门禁太严没人用：AI 流程规则的渐进严格度设计》——讲 advisory/warn/block 与豁免留痕；
4. 《本地看板如何不成为第二个事实来源：心跳、SSE 与可编辑 DAG 的一致性设计》——讲 heartbeat/TTL、快照、乐观锁与「波次由依赖推导」。

---

## 15. 本地看板与 DAG 手动编排

> 回答三个问题：**现在有几个 Agent 在工作？各自在做什么？任务依赖怎么排？** 对应命令：`gatelane board`（界面）、`gatelane agent *`（数据来源）。一致性规则见 6.9，数据结构见 4.8。

### 15.1 目标与边界

| 要做 | 不做 |
| --- | --- |
| 看板视图：各状态列、卡片字段（类型/风险/波次/依赖/当前 Agent）、顶部汇总（工作中 Agent 数、WIP、阻塞、SSE 连接状态） | 在板上改卡状态、审批计划/评审/合并（仍走 CLI 门禁与人工命令） |
| Agents 面板：谁在工作、在哪个卡、state/step、心跳距今、分支/worktree、最近活动时间线 | 启动/杀死 Agent、管理终端、内嵌聊天 |
| DAG 编辑器：拖拽增删依赖边；实时显示新的波次、关键路径、环/冲突；保存写回 `depends_on` | 手动指定 wave（波次只能由依赖推导）；改 `write_scope` / 规格 / 状态；新建或删除卡 |
| 本地单用户、`127.0.0.1`、无账号 | 远程访问、多人协作、权限系统、云端托管 |
| 布局单独保存（`layout.yaml`） | 把布局当作门禁或排期的输入 |

**为什么看板能改依赖、不能改状态？** 依赖图是「编排」——人在看全局时最想调整；状态流转意味着验收/评审/合并已经发生，必须由 CLI 在门禁检查下完成。把两者分开，看板就不会变成绕过门禁的后门。

### 15.2 页面与信息架构

```text
┌ 顶栏：order-service · Agent 槽位 2/3（工作中 2） · WIP 2/3 · 阻塞 0 · ● 实时连接 ───┐
│ Tabs: [ 看板 Kanban ]  [ Agents ]  [ DAG 编辑器 ]                                 │
├───────────────────────────────────────────────────────────────────────────────┤
│ 看板： Backlog | Ready | Planned | In Progress | Verified | Reviewed | Blocked | Done │
│   每列显示数量与 WIP 上限（In Progress 2/3）；                                   │
│   卡片：T2 · feature · M · wave 2 · 风险中 · 依赖 T1 · Agent claude ●             │
├───────────────────────────────────────────────────────────────────────────────┤
│ Agents： 工作中 2 ｜ 待确认 0 ｜ 阻塞 0 ｜ 失联 0                                 │
│   T2  claude   working  "实现 AC1–AC4"      心跳 4s 前   feat/t2-…  ../wt-T2     │
│   T3  codex    testing  "运行 ExportButton 测试" 心跳 11s 前 feat/t3-…            │
│   最近活动（events 时间线）：verified T2 ✓ / gate_run T2 ✗ G001 / agent_activity …  │
├───────────────────────────────────────────────────────────────────────────────┤
│ DAG： [预览变更 +1/-0] [校验 ✓无阻断 / ⚠1警告] [自动布局] [保存] [放弃]            │
│   按 wave 分列： L1[T1] → L2[T2][T3] → L3[T4] → L4[T5][T6]                      │
│   实线=已保存依赖；虚线=草稿新增；红色=冲突/成环；节点角标=锁(不可改依赖)/工作中/失联   │
└───────────────────────────────────────────────────────────────────────────────┘
```

- **卡片点击**打开右侧抽屉：任务卡正文、AC 列表、`write_scope`、所属 Agent 状态、最近 gate 报告摘要（只读）。
- **高亮规则**：`risk=high` 红标；心跳过期 → 灰/红「失联 Ns」；`blocked` → 橙标；草稿改动未保存 → 顶栏「未保存」提示（离开页面前确认）。
- 移动端不做适配（单机桌面浏览器）。

### 15.3 Agent 观察模型

**数据来源一：事件日志 `metrics/events.jsonl`（已发生的事实）**——`dispatched`、`verified`、`gate_run`、`card_status`、`agent_activity` 等，构成「最近活动时间线」和卡片事件流。

**数据来源二：运行态 `runtime/agents/<id>.json`（正在做什么）**——由 `agent report` / `agent watch` 写入（4.8 定义）。

**「工作中」判定**（服务端每次生成快照时计算）：

```text
ACTIVE = { claimed, planning, working, testing, verifying }
working  ⇔ state ∈ ACTIVE 且 (now − heartbeat_at) ≤ board.heartbeat_ttl_seconds
stale    ⇔ state ∈ ACTIVE 且 超过 TTL
不计入    ⇔ state ∈ { waiting_approval, blocked, exited }
```

- 顶部「Agent 槽位 n/max」：`n = occupied slots`（`alive && state ≠ exited`），`max = agents.max_total`（默认 3，可配置——即「一共启动多少个 Agent」）；括号内「工作中 k」为 `ACTIVE` 且心跳未过期的数量。WIP 是卡的限制，槽位是 Agent 并发的限制，两者同时生效：`可并行 = min(agents.max_total, wip.in_progress)`。看板只展示槽位，不提供改上限按钮（改 `config.yaml` 的 `agents.max_total` 后热生效）。
- 同一张卡理论上只有一个 Worker；如出现多个 runtime 文件同卡（异常），取心跳最新的一并标记 warning。
- **上报职责在 Worker 侧**：派单包的「工作流程」已内置 0–7 步上报指令（8.2）；`agent watch` 只能覆盖「进程活着」，具体 `step` 仍需 Worker 在阶段切换时 `agent report`。即使 Worker 从不 report，看板仍能通过事件 + 进程心跳显示「有 Agent 在运行」，只是看不到细粒度步骤。

**实时推送（SSE）**：

1. 服务端用 `fs.watch` 监听 `.gatelane/{cards,specs,plans,evidence,runtime,metrics}`（递归，若平台不支持递归则逐目录 watch），变更后防抖 `board.snapshot_debounce_ms`（默认 150ms）再重建并广播。
2. 另有一个 5s 定时器只做「TTL 存活复判」：若某 Agent 的 `alive` 发生变化才广播（避免无变化刷屏）。
3. 事件格式：

```text
event: snapshot
data: { ...BoardSnapshot JSON... }
```

4. 浏览器连接 `/api/stream`；断线自动重连（`EventSource` 原生），重连后先拉一次 `/api/snapshot` 兜底；每个快照带 `generatedAt` 与 `seq`（自增）便于排查。

**`BoardSnapshot` 结构（`GET /api/snapshot` 与 SSE `snapshot` 事件共用）**：

```json
{
  "seq": 42,
  "generatedAt": "2026-12-20T11:14:31+08:00",
  "project": "order-service",
  "counts": {
    "workingAgents": 2,
    "wip": { "inProgress": 2, "inReview": 1, "limitInProgress": 3, "limitInReview": 3 },
    "blocked": 0,
    "byStatus": { "backlog": 0, "ready": 1, "planned": 0, "in_progress": 2, "verified": 0, "reviewed": 1, "merged": 1, "done": 1, "blocked": 0 }
  },
  "cards": [
    {
      "id": "T2", "title": "后端导出 CSV 核心逻辑", "type": "feature", "status": "in_progress",
      "risk": "medium", "size": "M", "wave": 2, "critical": true,
      "dependsOn": ["T1"], "writeScope": ["src/features/order-export/exportCsv.ts"],
      "locked": true, "cardHash": "sha256:9f2c…"
    }
  ],
  "agents": [
    { "card": "T2", "agent": "claude", "state": "working", "step": "实现 AC1–AC4",
      "branch": "feat/t2-order-export-backend", "worktree": "../order-service-wt-T2",
      "alive": true, "stale": false, "heartbeatAgeMs": 4200 }
  ],
  "dag": {
    "waves": [{ "level": 1, "cards": ["T1"] }, { "level": 2, "cards": ["T2", "T3"] }],
    "criticalPath": ["T1", "T2", "T4", "T6"],
    "conflicts": [], "issues": []
  },
  "events": [{ "ts": "2026-12-20T11:05:00+08:00", "event": "agent_activity", "card": "T2", "data": { "state": "working" } }]
}
```

（`locked`：`depends_on` 不可编辑（状态在 `in_progress` 及之后）；`cardHash` 为原始卡片文件内容 SHA-256。）

### 15.4 DAG 手动编排

**交互**

| 操作 | 行为 |
| --- | --- |
| 从节点 A 右侧连接点拖到节点 B | 草稿新增依赖边 `A → B`（= `B.depends_on` 加入 A）；两端节点即时更新 |
| 点击/选中一条边按 Delete 或点「×」 | 草稿删除该依赖；若 B 被锁定（`locked`）则拒绝并提示原因 |
| 拖动节点 | 仅更新本地布局坐标（不触发校验/保存依赖） |
| 连线/删边 | 防抖 120ms 调用 `POST /api/dag/validate`，返回新的层、关键路径、问题列表；顶部显示「变更 +1 / -1」与校验结果 |
| [保存] | `PUT /api/dag` 提交 `{ baseHashes, deps }`（`baseHashes` 取自快照中所有被修改卡的 `cardHash`） |
| [自动布局] | 按服务端返回的 wave 重新排布（x = (wave−1)×260，y = 层内序号×140），可继续手拖后保存布局 |
| [放弃] | 丢弃草稿，回到快照状态 |

**关键交互规则**

1. **草稿与事实分离**：所有边编辑先只存在前端草稿；只有 [保存] 成功才写回 `depends_on`。未保存离开界面需确认。
2. **错误阻断保存**：校验返回的 error 级问题（自依赖 C006、环 D001、同层文件冲突 D002、共享文件冲突 D003、依赖卡缺失 C006）会让 [保存] 禁用，并用红色标出相关节点/边与修复建议；warn 级（D004–D006）仅显示黄色提示，不阻断保存。
3. **锁定卡**：`in_progress → done` 的卡 `locked=true`，不能作为被改依赖的卡（即不能改它的 `depends_on`）；但可以被其他卡添加为依赖（比如「T5 依赖已完成的 T1」）。界面用锁图标 + tooltip 说明。
4. **波次实时推导**：改边后波次列立即重排（例如把 T4 的依赖从 T2 改成 T3 后，T4 的层级仍为 3，但关键路径可能变化）。界面永远展示服务端算出来的层与关键路径，**不在前端实现一套图算法**。
5. **并发冲突**：保存时若某卡 hash 与 `baseHashes` 不一致 → 409；前端提示「卡片 T2 已被其他操作修改，已刷新」并重新拉快照，草稿清空（v1 简单策略，后续可做三方合并）。
6. **保存成功**：服务端广播新快照；前端刷新波次/关键路径/依赖；追加 `dag_edited` 事件（不含敏感信息）。
7. **布局保存**：拖动结束防抖 500ms 或点击 [保存布局] → `PUT /api/dag/layout`；不影响依赖与门禁；新卡片在无布局坐标时按自动布局摆放。

**校验与保存 API 流程（服务端）**

```text
POST /api/dag/validate  { deps }
  → 从磁盘读全部卡（不读 runtime）→ 应用 deps 覆盖 → core/dag.build()
  → 返回 { ok, waves, criticalPath, conflicts, issues, added, removed }（不落盘；恒返回 200）

PUT /api/dag  { baseHashes, deps }
  → 互斥锁进入
  → 重新读全部卡并计算 hash：任一 baseHashes 不符 → 409（不写任何文件）
  → 锁定校验：diff 中任何被改的卡（deps 的 key）必须处于 backlog/ready/planned → 否则 403/422
  → 候选图 core/dag.build()：存在 error → 422（issues + 环路径/冲突明细）
  → 对变化卡逐个写入：仅更新 frontmatter.depends_on（保留注释/正文/其余字段），原子 rename
  → 追加事件 dag_edited { added, removed, by: "board" } → 广播新快照
  → 返回 200 { added, removed, snapshot }
  → 解锁
```

**接口一览**

| 方法与路径 | 作用 | 请求体 | 成功响应 | 错误 |
| --- | --- | --- | --- | --- |
| `GET /api/snapshot` | 全量快照 | — | 200 `BoardSnapshot` | 500 |
| `GET /api/stream` | SSE 快照推送 | — | 200 `text/event-stream`（`snapshot` 事件） | — |
| `GET /api/cards/:id` | 单卡详情（正文、校验问题、证据摘要） | — | 200 | 404 |
| `POST /api/dag/validate` | 校验草稿 DAG（不落盘） | `{ deps: Record<id, string[]> }` | 200 `{ ok, waves, criticalPath, conflicts, issues, added, removed }` | 400、403 |
| `PUT /api/dag` | 保存依赖边 | `{ baseHashes, deps }` | 200 `{ added, removed, snapshot }` | 409、422、403、400、500 |
| `PUT /api/dag/layout` | 保存布局 | `{ positions, viewport }` | 200/204 | 400、403 |

**状态码语义**

| 状态 | 含义 | 前端处理 |
| --- | --- | --- |
| 200 | 成功 / 校验完成（`ok` 可能为 false） | 更新预览 / 刷新快照 |
| 400 | 请求体不合法（schema 错误） | 提示错误并打日志到控制台，不提示用户「刷新」 |
| 403 | 非回环 Host、缺自定义头/Origin 不符、试图编辑锁定卡 | 提示拒绝原因；锁定卡提示先回到 CLI 流程 |
| 409 | 乐观锁失败（卡被并发修改） | 提示刷新并拉取最新快照、清空草稿 |
| 422 | 候选 DAG 校验有 error（环/冲突/缺失/自依赖） | 保持草稿，高亮问题边，[保存] 禁用 |
| 500 | 写入失败（已尽力回滚） | 提示重试；草稿保留 |

### 15.5 安全模型

- **仅本机**：默认 `host: 127.0.0.1`；若 `--host` 不是 `127.0.0.1` / `localhost` / `::1` 直接拒绝启动（退出码 2）。不做远程访问、不做鉴权（单用户本机）。
- **DNS rebinding / CSRF 防护**：服务端中间件校验：
  - `Host` 头必须是 `127.0.0.1[:port]`、`localhost[:port]` 或 `[::1][:port]`；
  - 所有 `POST/PUT/DELETE` 必须带 `X-Gatelane-Board: 1` 与 `Content-Type: application/json`；有 `Origin` 时必须是同源（`http://127.0.0.1:<port>` 或 `http://localhost:<port>`）；
  - 响应不设置 `Access-Control-Allow-Origin`（无 CORS）；
  - 不提供任何「任意路径读取」接口：只读 `.gatelane/` 与仓库卡片文件，静态资源仅来自 `dist/board-web/`。
- **XSS**：React 默认转义；卡片正文/标题以文本/安全 Markdown 渲染（不启用原始 HTML）；禁止把用户输入插入 `dangerouslySetInnerHTML`。
- **数据最小化**：快照不含 `verify.json` 输出全文、不含密钥、不含卡片正文全文（详情接口按需返回，仍不返回证据中的敏感日志；`manual.yaml` 只返回确认人/时间/备注）；事件流只返回最近 50 条摘要。
- **写操作边界**：只允许 6.9 规定的依赖边修改与布局保存；没有通用「写文件」接口。

### 15.6 前端实现要点

- 技术栈：Vite + React 18 + TypeScript + `@xyflow/react`；无重型 UI 库，原生 CSS（变量主题）。
- 目录：`web/src/{App.tsx, api/client.ts, views/KanbanView.tsx, views/AgentsView.tsx, views/DagEditor.tsx, components/*}`；`web/vite.config.ts` 设置 `base: './'`、`build.outDir: '../dist/board-web'`。
- 状态管理：`useSnapshot()` 用一个 hook 维护 `EventSource` 连接 + `snapshot` 状态 + `connectionState`（connecting/open/error）；所有视图纯展示 props。
- DAG 编辑器：React Flow 受控模式——`nodes` 由 `snapshot.cards` + 布局坐标生成；`edges` 由草稿依赖生成（区分已保存/草稿/冲突样式）；`onConnect` / `onEdgesDelete` 只改本地草稿并触发 validate；节点 `draggable` 仅更新本地坐标；`onNodeDragStop` 更新布局缓存。
- 校验结果渲染：顶部 banner（阻断/警告/通过）+ 问题列表（规则 ID、说明、修复建议）；点击问题定位到相关节点/边。
- 实时性：正常 SSE 推送 ≤ 200ms 级别刷新；断线顶部显示「重连中…」；重连成功后 `fetch('/api/snapshot')` 全量兜底。
- 构建：`pnpm --dir web build` 输出到 `dist/board-web/`，随 npm 包发布（`files` 包含 `dist/`）；CLI 启动时按相对位置定位静态目录（开发模式支持 `GATELANE_WEB_DEV=1` 代理到 Vite dev server，可选）。

### 15.7 使用示例

```bash
# 终端 A：日常命令行编排与门禁
cd order-service
npx gatelane dispatch T2
npx gatelane dispatch T3

# 终端 B：启动本地看板（自动打开 http://127.0.0.1:4173）
npx gatelane board

# Worker 侧（在各自 worktree 中）：自动上报起止与心跳
npx gatelane agent watch T2 --agent claude -- claude -p "按 .gatelane/generated/dispatch/T2.md 执行"
# 或 Host 无法包装时，由 Agent 在阶段切换时手动上报：
npx gatelane agent report --card T2 --state working --step "实现 AC1–AC4 并运行单测"

# 看板顶栏即可看到：工作中 Agent 2/3；Agents 页显示 T2/T3 的 state、step 与心跳
# DAG 页拖出一条新依赖 → 即时显示新波次/冲突 → 合法则保存；成环/同波冲突则 [保存] 禁用
```

**验收口径**：示例仓库中能看到 2 个「工作中」Agent 与各自步骤；停止 `agent watch` 且超过 TTL 后变为「失联」；环与同层文件冲突在保存前被拦截；合法边保存后 `cards/*.md` 的 `depends_on` 正确更新且 `events.jsonl` 出现 `dag_edited`。

### 15.8 宿主适配：dsh 插件优先，TRAE 兼容

**总体策略：内核与宿主解耦，宿主只做薄适配层。** `core/` + CLI + `.gatelane/` 是唯一事实来源与校验入口；任何宿主插件都只是「调用 CLI / 读写同一目录 / 展示快照 API」的包装，不重写规则，也不把宿主 SDK 引入核心包。

| 宿主动作 | 适配方式 |
| --- | --- |
| 执行 gatelane 命令（spec/card/dag/dispatch/verify/gate） | 插件工具直接 `spawn gatelane ... --json`；或暴露为 MCP tools 由 Agent 调用 |
| Agent 工作状态上报 | 统一：宿主 hook / 包装器调用 `gatelane agent report` 或 `gatelane agent watch`；dsh 可订阅 Agent 循环事件（开始/工具调用/结束）自动映射为 `claimed/working/verifying/exited`，Worker 无需手工上报步骤 |
| 看板 UI | 宿主内嵌 `http://127.0.0.1:<port>`（iframe / webview / 内置浏览器）或直接加载 `dist/board-web/`，数据全部来自 `/api/snapshot` 与 SSE；同一仓库同一时刻只运行一个 board 实例（`.gatelane/runtime/board.lock` 记录 pid/port，重复启动复用或报错） |
| 槽位总数控制（一共几个 Agent） | 读 `agents.max_total`；宿主调度器启动 Agent 前必须校验 `occupied < max_total`（调用 `gatelane dispatch` 的槽位校验，或读 `gatelane agent list --json` 的 `slots` 字段） |

**dsh 插件（优先目标）**：DeepSeek Harness（dsh）是「一切皆插件」的 Agent 运行时底座（Cordis 微内核；模型、工具、技能、会话、存储、循环、UI 均可插件化），适合把 gatelane 作为插件接入：

- **工具插件**：把 `spec / card / dag / dispatch / verify / gate / status / next / agent report` 封装为 dsh tools（统一输出 `--json`），让 Agent 在会话中调用。
- **生命周期 Hook**：监听 dsh 的 Agent / 工具 / 会话事件，自动同步 `runtime/agents/<card>.json` 与 `agent_activity` 事件，自动获得「在做什么」与心跳，不再依赖 Worker 自觉上报。
- **UI 插件**：利用 dsh 的 UI 插件位承载看板（嵌入 `gatelane board` 的 URL 或注册 `web/` 构建产物面板）：顶栏槽位 `n/max`、看板视图、Agents 面板、React Flow DAG 编辑器。
- **调度对接**：由 dsh 启动多个 Agent 时，调度前读 `gatelane agent list --json` 的 `slots` 字段（或在 dsh 内先调 `gatelane dispatch` 获取派单包与槽位许可），保证「一共启动多少个 Agent」遵循 `agents.max_total`。
- **交付形态**：`gatelane` 核心 npm 包 + 独立的 `dsh-gatelane` 适配插件目录/包，避免把 Cordis 依赖引入核心。

**TRAE 兼容（可行，但形态不同）**：

- **推荐（最稳）**：不依赖 TRAE 插件承载重 UI——在 TRAE 里让 Agent 执行 `gatelane board`，用 TRAE 内置浏览器/预览或系统浏览器打开 `http://127.0.0.1:4173`；插件本身做成 **Skill + MCP Server** 包：Skill 指导调用 gatelane 命令；MCP 暴露只读工具（`gatelane_status`、`gatelane_next`、`gatelane_gate_report`、`gatelane_board_url`）。TRAE 插件市场（2026-09 上线）的插件由 Skill / MCP Server 等能力组成，适合这一层。
- **只读交互卡片**：类似审查报告 / 部署卡片的插件可把「槽位占用、DAG 摘要、门禁结果」做成聊天内交互卡片；React Flow 级别的手动 DAG 编辑仍建议打开本地看板页面。
- **VS Code 扩展（Webview 侧边栏）**：TRAE IDE 兼容 VS Code 扩展生态（第三方资料），可把看板封成 Webview 扩展安装到 TRAE；但它属于 VS Code 扩展生态而非 TRAE 插件市场的 Skill/MCP 形态，上架方式与兼容性需实测。
- **结论**：核心看板做成「本地 Web + 快照 API」，**dsh 插件里内嵌、TRAE 里开 localhost 并用 Skill + MCP 包装**，一份界面两处复用，不为 TRAE 单独写第二套 UI。

### 15.9 双层编排的平衡：任务 DAG 与 AgentFlow

> 对应「类似 TRAE Agent Team 中 Agent Flow」的能力：把卡内角色接力写成可复用模板。**只做声明式模板 + 校验 + 留痕，不做通用工作流引擎与可视化编排器。** 对应命令见 5.17，事件 `flow_step` 见 4.7。

#### 15.9.1 分工：两层图，一个门禁

一句话：**任务 DAG 管卡（做什么、先后），AgentFlow 管流程（谁做、怎么接力），门禁管对错（做到什么程度算过）。**

| 维度 | 任务 DAG（宏观、跨卡） | AgentFlow（微观、卡内） |
| --- | --- | --- |
| 回答 | 做什么、先后、能否并行 | 一张卡从 planned 到 merged 怎么走 |
| 管 | `depends_on`、波次、关键路径、`write_scope` 冲突、WIP 与 Agent 槽位（dispatch 准入） | 步骤模板、actor、交付物交接、重试与人工确认节点 |
| 来源 | 卡片 frontmatter | `.gatelane/flows/*.yaml` |
| 界面 | 看板视图、DAG 编辑器 | 卡片抽屉 / Agents 面板里的步骤进度（读 `runtime/flows` 与 `flow_step`）；模板本身为 YAML + `flow check` |
| **不管** | 步骤、角色、prompt、重试策略 | 依赖关系、波次、调度别的卡、改卡片状态机 |

**两者都不拥有**：卡片状态机（由 `verify / gate / review / card move` 推进）、门禁规则、证据链、Agent 心跳。

**只留一个接口方向**：

```text
任务 DAG ──(卡过 DoR + 拿到槽位 + dispatch)──▶ AgentFlow 开始跑这张卡
任务 DAG ◀──(flow 通过标准 CLI 触发状态变更、写 flow_step、释放槽位)── AgentFlow
```

- DAG → Flow：只传「卡片、契约、worktree、分支」；DAG 不关心 flow 内部有几步。
- Flow → DAG：只能调用标准 gatelane 命令（或等待其事件）间接体现结果；**Flow 不能创建卡片、不能改 `depends_on`、不能调度别的卡、不能直接写卡片状态**。
- 需要并行子任务（如实现 + 文档）→ 拆成两张卡交给任务 DAG 并行，**不在卡内开并行步骤**。

**五条冲突仲裁规则**：

1. **并发名额只在 dispatch 时分配**：一张卡跑整条 flow 只占 **1 个 Agent 槽位**（`agents.max_total`），不是每步一个。
2. **一张卡同一时刻只允许一条活跃 flow**（`runtime/flows/<card>.json` 即锁）；重复 `flow start` 拒绝。
3. **卡内不并行**：步骤顺序执行（允许有界回退）；并行只发生在任务 DAG 的波次层，保证「一张卡 = 一个 worktree = 一个 `write_scope`」。
4. **循环有界**：`on_fail` 必须带 `goto` + `max_attempts`（1–3）+ `else`；超限 `escalate_human` 或 `abort`。
5. **门禁不可省**：模板必须含 `verify`、`gate` 与 `human` 步骤（F010）；未排除 `risk: high` 的模板还必须含人工评审与计划审批（F011）。

#### 15.9.2 Flow 模板 Schema（`version: 1`）

模板存放于 `.gatelane/flows/<id>.yaml`（提交）。完整示例 `feature-standard.yaml`：

```yaml
version: 1
id: feature-standard
name: 标准功能开发流程
description: 计划 → 实现 → 验证 → AI 评审 → 门禁 → 人工评审 → 合并
when:
  cardType: [feature]
  risk: [low, medium, high]
trigger: on_dispatch          # on_dispatch | manual
entry: plan
defaults:
  max_attempts: 2             # 1–3
  timeout_minutes: 120        # 1–1440

steps:
  - id: plan
    actor: worker
    action: run_agent
    prompt: .gatelane/prompts/plan.md
    require_approval: true    # 需 plan_approved 事件后才允许离开
    outputs: [plan]
    next: implement
    timeout_minutes: 30

  - id: implement
    actor: worker
    action: run_agent
    prompt: .gatelane/prompts/execute.md
    outputs: [code, tests]
    next: self_check

  - id: self_check
    actor: ci
    action: run_command
    command: "gatelane verify ${card}"
    outputs: [evidence]
    on_pass: ai_review
    on_fail: { goto: implement, max_attempts: 2, else: escalate_human }

  - id: ai_review
    actor: reviewer
    action: run_agent
    prompt: .gatelane/prompts/review.md
    outputs: [review_notes]
    next: gate

  - id: gate
    actor: tool
    action: run_command
    command: "gatelane gate pr --card ${card}"
    outputs: [gate_report]
    on_pass: human_review
    on_fail: { goto: implement, max_attempts: 2, else: escalate_human }

  - id: human_review
    actor: human
    action: wait_for
    event: review_recorded
    expect: { verdict: approve }
    next: merge

  - id: merge
    actor: human
    action: wait_for
    event: card_status
    expect: { to: merged }
    terminal: true
```

**顶层字段**

| 字段 | 类型 | 必填 | 约束 / 说明 |
| --- | --- | --- | --- |
| `version` | integer | 是 | 固定 `1`（未知版本 → F001） |
| `id` | string | 是 | `^[a-z][a-z0-9-]{1,39}$`，必须等于文件名 `<id>.yaml`（F002） |
| `name` / `description` | string | 否 | 展示用 |
| `when` | object | 否 | `cardType?: string[]`、`risk?: ("low"\|"medium"\|"high")[]`；省略 = 仅手动 `flow start` 可用；数组不得为空 |
| `trigger` | enum | 是 | `on_dispatch`（dispatch 成功后自动启动）或 `manual`（仅允许 `flow start`） |
| `entry` | string | 是 | 入口步骤 ID，须存在于 `steps`（F003） |
| `defaults` | object | 否 | `max_attempts?: 1–3`（默认 2）、`timeout_minutes?: 1–1440`（默认 120） |
| `steps` | array | 是 | 1–20 个步骤 |

**步骤字段**

| 字段 | 适用 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | 全部 | 是 | 模板内唯一，`^[a-z][a-z0-9_]{0,31}$` |
| `title` | 全部 | 否 | 展示名 |
| `actor` | 全部 | 是 | `worker \| reviewer \| tester \| ci \| tool \| human` |
| `action` | 全部 | 是 | `run_agent \| run_command \| wait_for`（与 actor 组合见 F007） |
| `prompt` | `run_agent` | 是 | 相对仓库根路径、位于 `.gatelane/prompts/` 且文件存在（F008） |
| `command` | `run_command` | 是 | 白名单：`actor: ci` 仅 `gatelane verify ${card}`；`actor: tool` 仅 `gatelane gate pr --card ${card}`（F009） |
| `event` | `wait_for` | 是 | `plan_approved \| review_recorded \| card_status \| ac_confirmed` |
| `expect` | `wait_for` | 否 | 仅允许对应键：`review_recorded.verdict`（approve / changes_requested）、`card_status.to`（verified / reviewed / merged / done 等合法状态）、`ac_confirmed.ac` |
| `require_approval` | `run_agent`（仅 worker） | 否 | `true` 时须观察到 `plan_approved` 事件后才接受 `--pass`，默认 `false` |
| `outputs` | `run_agent` / `run_command` | 否 | 允许值：`plan, code, tests, evidence, review_notes, gate_report, docs`；仅用于交接展示，不参与门禁 |
| `next` | 非 terminal 且非分支 | 是 | 下一步 ID |
| `on_pass` / `on_fail` | `run_command` | 二选一或全有 | `on_pass: stepId`；`on_fail: { goto: stepId, max_attempts: 1–3, else: escalate_human \| abort }`；`else: abort` 仅 `trigger: manual` 允许（F006/F011） |
| `terminal` | 全部 | 否 | `true` 为结束步骤（忽略 `next`） |
| `timeout_minutes` | `run_agent` / `run_command` | 否 | 1–1440，缺省取 `defaults.timeout_minutes`；超时按步骤失败处理 |

**模板匹配规则**：

- `dispatch` 或 `flow start` 时：显式 `--flow <id>` 优先；否则按 `when` 匹配（`cardType` 含该卡类型、`risk` 含该卡风险）。
- **命中多个 → 报错**（要求 `--flow` 显式指定或收窄 `when`）；**零命中 → 不启动 flow**，卡按默认手工流程运行（flow 永远 opt-in）。
- 匹配到的模板必须先通过 `flow check`；有 error 时阻止 `dispatch` / `flow start` 并给出规则 ID。
- `trigger: on_dispatch` 的模板在 `dispatch` 成功后自动 `flow start`；`trigger: manual` 只能显式 `flow start`。

#### 15.9.3 `flow check` 校验规则（F001–F012）

`gatelane flow check [<id>]` 只做**静态校验**（不执行命令、不访问网络）；同时检查引用的 prompt 文件是否存在；输出文本表或 `--json`。存在任意 error → 退出码 1；warn 不影响退出码。`dispatch` / `flow start` 必须复用同一个 `core/flow/check.ts`，禁止两套实现。

| 规则 | 级别 | 检查内容 | 典型修复 |
| --- | --- | --- | --- |
| **F001** | error | Schema 校验：必填、类型、取值范围、未知字段拒绝（`additionalProperties: false`）、`version === 1`、`steps` 长度 1–20 | 按 15.9.2 修正 |
| **F002** | error | `id` 合法且等于文件名 `<id>.yaml`；全部模板中 `id` 不重复 | 改 id 或重命名文件 |
| **F003** | error | `entry` 存在于 `steps`；步骤 `id` 合法且唯一 | 修正引用 |
| **F004** | error | 所有 `entry/next/on_pass/on_fail.goto` 指向存在的步骤；每个步骤从 `entry` 可达；非 `terminal` 步骤至少一条出边（无死路）；至少一个 `terminal` 步骤且从 `entry` 可达 | 补边、删孤立步骤 |
| **F005** | error | 仅由 `next` 与 `on_pass` 构成的图必须无环（回退只允许经 `on_fail.goto`） | 调整顺序或改成 `on_fail` 回退 |
| **F006** | error | 每个 `on_fail` 必须含 `goto` + `max_attempts`（1–3）+ `else`（`escalate_human` / `abort`）；`else: abort` 仅 `trigger: manual` 允许 | 补重试上界与默认升级 |
| **F007** | error | actor×action 矩阵：`run_agent` ↔ worker/reviewer/tester 且须有 `prompt`；`run_command` ↔ ci/tool 且须有 `command`；`wait_for` ↔ human 且须有 `event`；`require_approval` 仅限 worker 的 `run_agent`；`outputs` 在枚举内；`expect` 键与 `event` 匹配 | 按矩阵改写步骤 |
| **F008** | error | `prompt` 为仓库内相对路径、不含 `..`、位于 `.gatelane/prompts/` 下且文件存在 | 指向已存在的模板 |
| **F009** | error | 命令/事件白名单：`ci` 仅 `gatelane verify ${card}`；`tool` 仅 `gatelane gate pr --card ${card}`；`wait_for.event` 在枚举内；字符串不得含 shell 元字符（`; \| & > < $()`、反引号、换行）与未声明变量 | 改用白名单命令/事件 |
| **F010** | error | 强制门禁节点齐全：≥1 个 `ci` 步骤执行 `gatelane verify ${card}`；≥1 个 `tool` 步骤执行 `gatelane gate pr --card ${card}`；≥1 个 `human` 的 `wait_for` 步骤（`review_recorded` 或 `card_status`） | 补齐三类节点 |
| **F011** | error | 高风险覆盖：`when` 未显式排除 `high`（缺 `when.risk` 或包含 `high`）时，模板必须含 `wait_for(review_recorded, expect.verdict=approve)` 步骤，且至少一个 worker `run_agent` 步骤 `require_approval: true`（或含 `wait_for(plan_approved)` 步骤） | 收窄 `when` 或补审批/评审节点 |
| **F012** | warn | 建议项：`run_agent` 未声明 `outputs`；未声明 `timeout_minutes`；`steps` 超过 12 个；`description` 为空 | 建议补齐，不阻断 |

#### 15.9.4 运行态与推进规则

`runtime/flows/<card>.json`（gitignore）：

```json
{
  "card": "T2",
  "flowId": "feature-standard",
  "flowHash": "sha256:7c1e…",
  "status": "waiting_agent",
  "step": "implement",
  "attempt": 1,
  "startedAt": "2026-12-20T11:02:30+08:00",
  "updatedAt": "2026-12-20T11:14:30+08:00",
  "history": [
    { "step": "plan", "status": "passed", "attempt": 1, "endedAt": "2026-12-20T11:04:10+08:00", "by": "claude" }
  ]
}
```

`status` 枚举：`running`（正在执行 `run_command`）、`waiting_agent`（等待 `flow advance`）、`waiting_human`（等待 `wait_for` 事件）、`escalated`（超限升级，保留现场）、`completed`、`aborted`。

| 步骤类型 | 推进方式 |
| --- | --- |
| `run_agent` | 进入步骤 → `waiting_agent`，写 `flow_step(started)`；派单包/Agent 面板展示当前步骤的 `prompt` 与 `outputs`；Worker 完成后调用 `gatelane flow advance <card> --pass`（或 `--fail`）。带 `require_approval: true` 的步骤在出现 `plan_approved` 事件前拒绝 `--pass` |
| `run_command` | flow runner 在卡对应 worktree 内 spawn 白名单命令，记 `flow_step(started/passed/failed)`；退出码非 0 → 按 `on_fail` 回退并累计 `attempt` |
| `wait_for` | 不执行命令，监听对应事件（且满足 `expect`）后自动通过，写 `flow_step(passed)`；不满足 `expect` 的事件忽略 |
| `on_fail` | 未达 `max_attempts` → `goto` 目标步骤（`attempt+1`）；达到上限 → `else`：`escalate_human` 置 `escalated`（卡片、槽位、worktree 保持现状），人处理后 `flow advance --pass` 继续或 `flow abort`；`abort` 置 `aborted` |
| `terminal` | 到达并满足后置 `completed`，写 `flow_step(completed)`；flow 完成不自动把卡改成 `done` |

**约束与不变量**：

- Flow 运行实例记录启动时的 `flowHash`，模板热修改不影响进行中的实例，只影响下一次 `flow start`。
- Flow 不改卡片状态与依赖：状态变化仍由 `verify / gate / review / card move` 完成；flow 仅通过 `run_command`（白名单）调用命令、通过 `wait_for` 观察事件。
- 每张卡同一时刻最多一条活跃 flow；`escalated` / `waiting_*` 均视为活跃；`completed` / `aborted` 后可重新 `flow start`。
- 槽位仍按卡片计：flow 运行期间不额外申请槽位；`flow abort` 不改变卡片状态与槽位占用（由 Agent 退出/心跳 TTL 决定）。

#### 15.9.5 看板与宿主映射

- **看板**：卡片抽屉与 Agents 面板显示 `flow: <id> · step <n>/<total> · <stepId> · attempt <a>/<max> · status`；数据来自 `runtime/flows/<card>.json` + `flow_step` 事件；`/api/snapshot` 的卡片对象新增可选 `flow` 字段（向后兼容）。**DAG 视图仍只画卡与依赖**，不把步骤画进 DAG。
- **宿主映射**：dsh 插件可在 Agent 结束时自动调用 `flow advance`；TRAE Agent Team 中若使用其自带 Agent Flow，则把本模板的步骤/角色/人工确认节点在宿主里配置，动作通过 Skill/MCP 调 `gatelane` 命令（语义一一对应，不要求格式互通）；裸 CLI 用 `flow` 命令手动推进。

#### 15.9.6 投入顺序与 MVP 边界

- **权重**：DAG 是骨架（去掉 DAG 系统跑不了），Flow 是增强（去掉 Flow 照常干活）。先完成 M1–M4，再在 M5 内交付本节的 MVP。
- **MVP 范围**：`flows/feature-standard.yaml` + `flows/bugfix-standard.yaml`；`flow list/check/start/status/advance/abort`；`flow_step` 事件与看板步骤显示；`flow check` 自动化用例（见 12.2）。
- **不做**：可视化 Flow 编辑器、cron/定时触发、云端执行、角色市场、自定义表达式与任意 shell 命令。
- 若使用 TRAE Agent Team 的 Agent Flow：只把 gatelane 当工具与门禁层，不要求复用其流程格式；两者通过 `.gatelane/` 状态与 `flow_step` 事件对齐。

---

## 附录

### 附录 A：`.gatelane/config.yaml` 完整示例

```yaml
version: 1

project:
  name: order-service
  language: zh-CN

spec:
  vague_words: [良好, 较好, 快速, 较快, 合理, 友好, 流畅, 稳定, 可靠, 完善, 方便, 差不多, 尽量, 高效, 清晰, 灵活, 美观]

cards:
  min_ac: 1
  max_ac: 7
  max_changed_files: 10
  max_changed_lines: 500

plan:
  mode: first-and-risk          # first-and-risk | always | never

dag:
  weights:
    S: 1
    M: 2
    L: 3

wip:
  in_progress: 3
  in_review: 3

align:                             # 多 Agent 对齐/粒度阈值（见 6.10）
  max_size_gap: 1                  # 同波并行卡 size 档位差上限（超过 -> D007 warn）
  max_file_ratio: 3                # 同波最大/最小 estimated_files 比值上限

git:
  base_branch: main
  branch_pattern: "feat/{id}-{slug}"
  worktree_root: "../{repo}-wt"      # 实际目录：<worktree_root>/<repo>-wt-<id>

verify:
  timeout_seconds: 600
  output_tail_lines: 80

gate:
  strictness: warn                   # advisory | warn | block（全局兜底）
  rules:                             # 按规则覆盖
    scope: block
    test_integrity: block
    contract_integrity: block
    evidence: block
    secrets: block
    protected_paths: block
    conflict_markers: block
    debug_residue: warn
    docs_sync: warn
    pr_size: warn
  protected_paths:
    - ".github/workflows/**"
    - ".gatelane/**"
    - "src/legacy/**"
  shared_files:
    - "src/server/routes/index.ts"
    - "package.json"
    - "CHANGELOG.md"
  contract_paths:
    - ".gatelane/specs/**"
    - "src/types/**"
  test_patterns:
    - "**/*.test.*"
    - "**/*.spec.*"
    - "**/__tests__/**"
    - "e2e/**"
  test_config_files:
    - "vitest.config.*"
    - "jest.config.*"
    - "pyproject.toml"
  skip_markers:
    - ".skip("
    - ".only("
    - "xit("
    - "xdescribe("
    - "@pytest.mark.skip"
  debug_patterns:
    - "console.log("
    - "debugger"
    - 'print("DEBUG'
  docs_paths:
    - "docs/**"
    - "README.md"
    - "CHANGELOG.md"
  pr_size:
    max_files: 10
    max_lines: 500
  secret_allowlist: []               # 正则列表；命中的新增行豁免 G005
  allowed_extra:                     # 每张卡隐式允许变更的文件（相对仓库根，{id} 为卡号）
    - ".gatelane/evidence/{id}/manual.yaml"
    - ".gatelane/plans/{id}.md"

agents:
  worktree: true
  default_launch: ""                 # 例如 "trae" 或 "claude"；为空则 dispatch 只打印路径
  max_total: 3                       # 一共允许同时启动/占用槽位的 Agent 数（全局并发上限）
  max_per_card: 1                    # 每张卡最多 1 个 Agent
  heartbeat_interval_seconds: 15     # agent watch 刷新心跳的周期

board:
  port: 4173
  host: 127.0.0.1                    # 仅允许回环地址（非回环 --host 拒绝启动）
  open: true                         # 启动后自动打开浏览器（--no-open 可关）
  heartbeat_ttl_seconds: 120         # 超过此时长未心跳判为失联
  snapshot_debounce_ms: 150          # 文件变更 -> SSE 推送的防抖

hooks:
  pre_push: true
```

### 附录 B：任务卡完整示例（T2）

```markdown
---
id: T2
title: 后端导出 CSV 核心逻辑
type: feature
status: ready
risk: medium
size: M
depends_on: [T1]
write_scope:
  - src/features/order-export/exportCsv.ts
  - src/features/order-export/exportCsv.test.ts
  - src/server/routes/order-export.ts
read_only:
  - src/features/order-export/columns.ts
  - src/types/orderExport.ts
contract_refs:
  - spec: order-export
    version: 1
acceptance:
  - id: AC1
    text: 按当前筛选条件导出 CSV，表头字段与顺序来自 columns.ts
    verify: "cmd:0"
  - id: AC2
    text: 结果超过 10,000 条时自动分批生成，不一次性加载全部订单
    verify: "cmd:0"
  - id: AC3
    text: 空结果时导出仅含表头的文件
    verify: "cmd:0"
  - id: AC4
    text: 生成失败时返回规格约定的错误码，不向调用方暴露堆栈
    verify: "cmd:0"
  - id: AC5
    text: 无权限用户调用导出接口返回 403，且不返回任何订单数据
    verify: "manual"
verify_commands:
  - npm test -- order-export
  - npm run typecheck
  - npm run lint
estimated_files: 3
out_of_scope:
  - 不实现前端按钮与交互（属于 T3）
  - 不挂载路由总表（属于 T6）
  - 不新增依赖
  - 不做权限与审计（属于 T4）
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

按冻结规格 `order-export@v1` 实现后端 CSV 导出：路由处理函数位于
`src/server/routes/order-export.ts`（仅导出 handler，不改路由总表），
核心生成逻辑位于 `src/features/order-export/exportCsv.ts`。
列定义统一引用 `columns.ts`，禁止在本卡重复定义列。

## 边界与失败路径

- 筛选条件为空对象：按全部订单处理（受上限约束）。
- 数据集超过 10,000 条：分批（每批 1,000）流式写出。
- 生成异常：捕获并映射为规格错误码 `EXPORT_FAILED`，不返回堆栈。
- 无权限判断由 T4 负责；本卡只保证失败时不泄露数据。
```

### 附录 C：规格模板（`spec new` 生成）

```markdown
---
id: <spec-id>
title: <标题>
version: 0
status: draft
owner: <you>
approved_by: null
approved_at: null
---

# 规格：<标题>

## 1. 背景与问题
（当前痛点是什么，为什么现在要做）

## 2. 目标 / 非目标
### 目标
- ...
### 非目标（明确不做）
- ...

## 3. 用户场景与验收标准
- 场景 1：作为 <角色>，我希望 <行为>，以便 <价值>
  - Given ... When ... Then ...

## 4. 接口与数据契约
- 接口 / 字段 / 错误码 / 示例

## 5. 边界与错误处理
| 情况 | 期望行为 |
| --- | --- |
| 空输入 / 超长输入 / 无权限 / 依赖失败 / 重复提交 | ... |

## 6. 非功能性要求
（性能 / 安全 / 兼容 / 可观测性，按需）

## 7. 影响范围与风险
（受影响模块 / 数据变更 / 回滚方式）

## 8. 验证计划
（需要哪些自动化测试、手工验证、上线前检查）

## 9. 待确认问题
无

## 10. 变更记录
- <date>: 初版
```

### 附录 D：内置 Prompt 文件清单与要点

| 文件 | 关键约束（写死在模板中） |
| --- | --- |
| `prompts/spec-clarify.md` | 先提问再补全；输出「问题清单 + 默认假设（≤8）+ 待确认问题」；无依据内容标「待确认」；不改代码；补全结果按规格模板输出 |
| `prompts/split-cards.md` | 先只读规格；输出 `gatelane card import` 兼容的多卡 Markdown；必须包含：契约卡（接口/类型/共享定义，L1）、垂直切片卡、依赖、`write_scope`、`out_of_scope`、风险等级、`contract_refs`；末尾附「依赖分层 / 并行分组建议 / 需求覆盖矩阵」；不得按「先数据库、再接口、再前端」横切；无依据标「待确认」 |
| `prompts/plan.md` | 输出 `plans/<id>.md`（含 frontmatter）；列出的文件必须在 `write_scope` 内；先写失败测试的步骤；不写代码；给风险与备选 |
| `prompts/execute.md`（派单包内置） | 先复述 + 计划；只改 `write_scope`；先测后写；不删/不跳过测试；不改契约/依赖；门禁通过前不声称完成；熔断规则 |
| `prompts/review.md` | 输入 diff + 卡 + 契约；按「阻断 / 重要 / 建议 / 疑问」分级；每条含位置、原因、建议改法；无问题的类别写「未发现」；标注不确定；不替代人终审 |
| `prompts/retro.md` | 只依据事件与失败记录；每张返工卡归因到「需求 / 规格 / 卡 / 契约 / 规则 / 测试」之一；产出「规则 / 测试 / 模板」改进草稿，不直接改 `AGENTS.md` |

### 附录 E：速查（状态 / 退出码 / 规则 ID）

**卡片状态**：`backlog → ready → planned → in_progress → verified → reviewed → merged → done`；旁路：`blocked`、`rejected`。

**退出码**：`0` 成功/通过；`1` 校验失败/门禁阻断/验证失败；`2` 用法/配置/环境错误；`3` 内部错误。

**看板与 Agent 命令**：`gatelane board`；`gatelane agent report/list/watch`；新增事件：`agent_activity`、`dag_edited`；看板接口见 15.4，看板编辑一致性规则见 6.9。

**AgentFlow 命令**：`gatelane flow list/check/start/status/advance/abort`；事件：`flow_step`；校验规则：F001–F012（15.9.3）。

**规则 ID**：

| 域 | ID | 主题 |
| --- | --- | --- |
| 规格 S | S001–S005 | 必需章节 / 待确认问题 / 占位警告 / 验收可判定 / 目标非目标非空 |
| 卡片 C | C001–C015 | 必填字段 / AC 数量 / 主观词 / 不做清单 / 写入与验证 / 依赖 / 契约版本 / bugfix 复现 / refactor 声明 / 高风险 reviewer / spike 禁写 / 规模预警 / 计划越界 / 粒度自洽 / bugfix 缺陷关联与根因 |
| 缺陷 B | B001–B006 | 基本信息 / 枚举与 hotfix 限制 / 确认前分诊 / 开始修复前分支、修复卡与复现根因 / 关闭门禁 / 拒绝重复暂不修复原因 |
| DAG D | D001–D008 | 环 / 同层文件冲突 / 共享文件冲突 / 被阻塞依赖 / WIP 并行预警 / 受保护路径预警 / 同波粒度均衡 / 符号唯一 |
| 门禁 G | G001–G012 | 范围 / 测试完整性 / 契约完整性 / 证据 / 密钥 / 调试残留 / 受保护路径 / 文档同步 / PR 规模 / 冲突标记 / 契约一致性 / bugfix 回归测试 |
| 流程 F | F001–F012 | AgentFlow 模板：Schema / id 与文件名 / 步骤引用 / 可达与死路 / 无环 / 重试上界 / actor×action / prompt 路径 / command 白名单 / 强制门禁 / 高风险人工确认 / 建议项（warn） |

### 附录 F：事件日志示例（`events.jsonl`）

```json
{"ts":"2026-12-20T10:30:00+08:00","event":"spec_approved","card":null,"data":{"spec":"order-export","version":1,"by":"stuart"}}
{"ts":"2026-12-20T11:02:11+08:00","event":"dispatched","card":"T2","data":{"wave":2,"branch":"feat/t2-order-export-backend","worktree":"../order-service-wt-T2"}}
{"ts":"2026-12-20T11:05:00+08:00","event":"agent_activity","card":"T2","data":{"agent":"claude","state":"working","step":"实现 AC1–AC4"}}
{"ts":"2026-12-20T11:06:00+08:00","event":"flow_step","card":"T2","data":{"flowId":"feature-standard","step":"implement","status":"started","attempt":1}}
{"ts":"2026-12-20T11:21:05+08:00","event":"verified","card":"T2","data":{"passed":true,"head_sha":"a1b2c3d4e5f6","commands":[{"cmd":"npm test -- order-export","exit_code":0,"duration_ms":3120}]}}
{"ts":"2026-12-20T11:35:40+08:00","event":"gate_run","card":"T2","data":{"passed":false,"head_sha":"a1b2c3d4e5f6","block":2,"warn":1,"violations":["G001","G004","G006"]}}
{"ts":"2026-12-20T11:35:41+08:00","event":"flow_step","card":"T2","data":{"flowId":"feature-standard","step":"gate","status":"failed","attempt":1}}
{"ts":"2026-12-20T12:20:00+08:00","event":"dag_edited","card":null,"data":{"by":"board","added":["T3→T4"],"removed":["T2→T4"]}}
{"ts":"2026-12-20T14:10:00+08:00","event":"card_status","card":"T2","data":{"from":"reviewed","to":"merged","by":"stuart"}}
```

### 附录 G：术语表

| 术语 | 含义 |
| --- | --- |
| AC（Acceptance Criteria） | 验收标准：可逐条判断「是/否」的完成条件，1–7 条，每条绑定验证方式 |
| DoR（Definition of Ready） | 准入定义：任务卡进入可派单状态前必须满足的检查（`card check` 的 error 级规则） |
| DoD（Definition of Done） | 完成定义：证据、评审、合并、文档全部满足才算完成 |
| 规格 Spec | `docs/specs/` 下的冻结需求文档，包含目标/非目标、验收标准、契约、边界 |
| 契约卡 | `type: contract` 的任务卡，用于先定义类型、接口、共享列定义等跨卡共用内容 |
| `write_scope` | 一张卡允许修改的文件集合，是范围门禁（G001）与冲突检测（D002/D003）的输入 |
| 波次 Wave | DAG 拓扑分层后同一层可并行的卡集合 |
| 关键路径 | 权重和最大的依赖链，决定整体节奏，优先保障审查与合并 |
| 覆盖矩阵 | 「规格条目 → 任务卡 ID」的映射，用于评审时核对需求是否被完整承接 |
| WIP 上限 | 同时在制（in_progress / in_review）卡数上限，防止并行超过审查带宽 |
| 派单包 | 交给单个 Worker 的最小上下文文件：任务卡 + 冻结契约 + 文件所有权 + 验证与流程 + 熔断规则 |
| 门禁 Gate | 对 PR diff 执行的一组确定性规则（G001–G011），决定能否合并 |
| 证据 Evidence | `verify.json`（命令结果 + HEAD）与 `manual.yaml`（人工确认），是「完成」的唯一凭证 |
| 豁免 Override | 人工将某条 block 规则降级并留痕（必须给原因与操作人），写入报告与事件日志 |
| 渐进严格度 | 规则可分别配置 `advisory / warn / block`，先温和后严格 |
| 复盘回写 | 把返工与审查教训转化为规则、测试或模板更新的闭环动作 |
| 看板 Board | 本地 Web 观察/编排界面（`gatelane board`）：看板视图、Agents 面板、DAG 编辑器；只读状态，仅可编辑依赖边与布局 |
| 心跳 Heartbeat | Worker 周期性写入 `runtime/agents/<id>.json` 的时间戳；超过 TTL 未更新即判为失联 |
| Agent 槽位 Slot | `agents.max_total` 定义的全局并发 Agent 名额；占用 = 有存活 runtime 且 `state ≠ exited`；槽位满时 `dispatch` 拒绝派单（`--force` 留痕） |
| AgentFlow | 卡内角色步骤流水线模板（`.gatelane/flows/*.yaml`）：规定谁做、交付物、回退上限与人工确认；与任务 DAG 正交（DAG 管卡，Flow 管流程，详见 15.9） |
| 乐观锁 baseHashes | 看板保存 DAG 时携带的卡片哈希基线，与当前文件不一致则 409 拒绝，防止覆盖并发修改 |
| SSE | Server-Sent Events，本地看板向浏览器单向推送最新快照的协议，断线自动重连 |


