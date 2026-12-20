# 架构设计

需求基线见 [GateLane-开发文档.md](GateLane-开发文档.md)（v1.5）。本文是实现的架构速览。

## 1. 四层架构与铁律

```text
入口层   cli/（commander 子命令、退出码、--json 外壳） · board/server（HTTP + SSE + 监听 + 安全） · web/（Vite + React + React Flow）
领域层   core/：model · config · rules · spec · card · dag · dispatch · verify · gate · metrics · retro · agents · board · flow · plan · review · archive · status
适配层   adapters/：fs（atomic / frontmatter / glob / events / project）· git（git / worktree / hooks）· prompts · ci
存储层   .gatelane/（specs / cards / plans / evidence / flows / prompts / metrics/events.jsonl / retro / archive / generated / runtime）+ git
```

**铁律**：`core/` 只接受纯数据、返回结果对象，不读终端、不直接碰文件 / git / HTTP；I/O 在 `adapters/`、`cli/`、`board/`。CLI、看板、AgentFlow 共用 `core/` 同一套函数（规则、DAG、状态机、`flow check`），不在 `board/` 或 `web/` 重写图算法与规则。

**确定性**：同输入同输出；排序固定（layer → id，并列取 id 较小者）；时间由调用方注入，渲染函数不取 `Date.now()`；快照测试不含真实时间戳。

## 2. 目录与关键模块

| 模块 | 文件 | 职责 |
| --- | --- | --- |
| 契约 | `core/model/*`、`core/config/*` | 数据类型（Card / Spec / DagModel / GateReport / AgentRuntime / FlowTemplate / BoardSnapshot…）、zod 配置 schema 与纯解析 `parseConfigText` |
| 规则 | `core/rules/{registry,text}.ts`、`core/rules/{spec,card,dag,gate}/rules.ts` | 注册表（`Rule` + `RuleFinding`）、各域规则实现与阈值读取 |
| 规格/任务卡 | `core/spec/*`、`core/card/*` | lint / 冻结 / 变更；解析 / DoR（C001–C014）/ 导入分块 / 状态机 `validateTransition` |
| DAG | `core/dag/{build,conflict,render}.ts` | Kahn + DFS 环路径、分层、关键路径、四类保守冲突比较、共享文件、D001–D008 |
| 派单 | `core/dispatch/{ready,packet}.ts` | 就绪 / WIP / 槽位 / 计划门 / 冲突复检、`nextCandidates`、八节派单包渲染 |
| 验证与门禁 | `core/verify/*`、`core/gate/*`、`core/rules/gate/rules.ts` | 命令执行编排（可注入 runner）、AC 对账、证据解析、统一 diff 解析、G001–G011、`evaluateGate`、报告渲染 |
| 看板 | `core/board/{snapshot,dagEdit,layout}.ts`、`board/server/*` | 快照聚合、乐观锁保存 `saveDagEdits`、布局；HTTP 路由、SSE、fs.watch 防抖、安全校验、单队列写、board.lock |
| Agent 运行态 | `core/agents/{runtime,heartbeat,status}.ts` | 心跳 TTL 存活判定、槽位占用、`agent report/list/watch` |
| AgentFlow | `core/flow/{templates,check,run}.ts` | 模板匹配、F001–F012、运行态推进（IO 注入，core 无 I/O） |
| 度量/复盘 | `core/metrics/aggregate.ts`、`core/retro/*` | 5.13 口径聚合、返工归因、规则草稿 |
| 适配 | `adapters/fs/{atomic,frontmatter,glob,events,project}.ts`、`adapters/git/{git,worktree,hooks}.ts`、`adapters/prompts`、`adapters/ci` | 原子写、yaml Document API 只改目标字段、POSIX 归一化与冲突、jsonl、项目加载、git/worktree/hooks、Prompt 同步、GitHub Actions 模板 |

## 3. 数据与状态

- **卡片状态机**：`backlog → ready → planned → in_progress → verified → reviewed → merged → done`；旁路 `blocked` / `rejected`（必须带 `--reason`）。每一步由 `card move` 校验（见 `core/card/state.ts`）：`verified` 要求 `verify.json.passed && head_sha === HEAD && 全 AC 覆盖`；`merged` 要求 `reviewed` + 当前 HEAD 有通过的 gate 记录 + 合并人。
- **事件日志**：`.gatelane/metrics/events.jsonl` 只追加；`spec_approved`、`spec_revised`、`card_imported`、`card_status`、`plan_approved`、`dispatched`、`verified`、`gate_run`、`review_recorded`、`archived`、`retro_created`、`agent_activity`、`dag_edited`、`flow_step`、`ac_confirmed`。高频心跳只更新 runtime 文件、不写事件。
- **证据**：`evidence/<id>/verify.json`（不提交，带 HEAD、命令退出码、耗时、输出尾部 N 行）；`evidence/<id>/manual.yaml`（提交，人工签字）。
- **运行态**：`runtime/agents/<card>.json`（心跳 / 状态 / 步骤 / 分支 / worktree）、`runtime/flows/<card>.json`（flowHash、步骤、attempt、history）、`runtime/board.lock`（pid / port）。

## 4. 门禁判定流程（gate pr）

```text
cli/gate → adapters/git（name-status + unified diff，支持 worktree）
        → core/gate/diff（结构化 DiffFile：新增/删除行、行号、测试用例计数）
        → core/rules/gate/rules（G001–G011，逐条只读 ctx 返回 draft）
        → core/gate/engine.evaluateGate（effectiveLevel = 配置覆盖 → 规则默认 → 全局 strictness；override 豁免；--strict）
        → 写 generated/gate/<id>-<shortsha>.md / .json → 追加 gate_run 事件 → 退出码 0/1
```

- `gate staged` 只对暂存区运行 G002 / G005 / G006 / G007 / G010，供 pre-commit hook 使用；`--json` 的 `data` 不包含原始 diff 行，避免密钥泄漏。
- 严格度：`advisory` 只进报告；`warn` 退出码 0（`--strict` 时阻断）；`block` 退出码 1。豁免必须 `--override <rule> --reason <text> --by <name>`，写入报告与事件。

## 5. 看板一致性（6.9）

1. 只允许修改 `depends_on`；只有 `backlog / ready / planned` 状态可编辑（`locked` 其余卡）。
2. 每次保存前用「当前全部边 + 草稿修改」构造候选图，调用 `core/dag.build`（C006 / D001 / D002 / D003 为 error，D004–D008 为 warn）。
3. 存在 error → 422 不落盘；仅 warn → 允许保存并提示。
4. `PUT /api/dag` 携带 `baseHashes`（快照中的 `cardHash`，SHA-256）：不一致返回 409 且不写任何卡。
5. 单队列（Promise 互斥）串行写；只改 frontmatter `depends_on`（保留注释与正文，临时文件 + rename）；失败回滚内存原文；成功后追加 `dag_edited` 事件并广播快照。
6. 布局保存只写 `generated/board/layout.yaml`，不参与门禁、不写事件。
7. 安全：只监听回环地址；`Host` 必须为 `127.0.0.1` / `localhost` / `[::1]`；写请求要求 `X-Gatelane-Board: 1` + JSON Content-Type + 同源 Origin；不设 CORS；静态资源只服务 `dist/board-web/`。

## 6. 双层编排边界（15.9）

```text
任务 DAG ──(卡过 DoR + 拿到槽位 + dispatch)──▶ AgentFlow 开始跑这张卡
任务 DAG ◀──(flow 通过标准 CLI 触发状态变更、写 flow_step、释放槽位)── AgentFlow
```

- Flow 不改卡片状态与依赖、不建卡、不调度别的卡；每张卡同一时刻最多一条活跃 flow（`runtime/flows/<card>.json` 即锁）；一张卡只占 1 个槽位。
- `run_command` 只允许白名单命令（`ci`: `gatelane verify ${card}`；`tool`: `gatelane gate pr --card ${card}`）；`prompt` 必须在 `.gatelane/prompts/` 下。
- `on_fail` 必须带 `goto + max_attempts(1–3) + else`；重试循环通过 `cycle` 标记把 attempt 带到回退目标，超限 `escalate_human` 或（仅 manual 模板）`abort`。
- 运行实例记录启动时的 `flowHash`，模板热修改不影响进行中的实例。

## 7. 测试分层

- 单元测试（`tests/unit`）：纯逻辑，每条规则正 / 反用例；核心规则行覆盖率 ≥ 80% 目标。
- 集成测试（`tests/integration`）：真实 CLI 子进程 + 临时 git 仓库 / 夹具仓库；看板在进程内启动并用 `fetch` / 原生 `http` 验证 200/400/403/409/422、SSE 推送、端口回退与 board.lock。
- 端到端（`tests/e2e`）：`examples/order-service/scripts/demo.mjs` 在临时副本中跑完整 12.5 剧本并断言关键产物与事件。

## 8. 宿主适配

- `packages/dsh-gatelane`：`mapping.ts` 纯函数（工具命令构造、生命周期事件映射、槽位守卫 `canStartAgent`、看板 URL 解析）+ `invokeTool` 执行 CLI `--json`；`panel.ts` 通过 DSH connection 注册 `GET /api/gatelane/panel` 精确 Fetch 路由代理本机看板（仅回环地址）；`client.js` 提供左侧栏入口与原生 React 面板（总览 / 任务卡 / 需求 / 缺陷 / DAG，不使用 iframe）；不依赖 Cordis / dsh SDK。
- `packages/trae-mcp`：四个只读工具（status / next / gate report / board url），无任何写操作；`examples/skills/gatelane/SKILL.md` 提供流程 Skill 壳。

## 9. 多项目工作台与开发需求流程

- **工作台发现**（`core/workspace/schema.ts` + `adapters/workspace.ts`）：读取 `.gatelane/workspace.yaml`（`projects_root` / `projects` / `include_self` / `ai`）；无该文件时退化为单项目（根目录即项目）。项目以文件夹为单位：id 默认取文件夹名，卡片在 `<项目>/.gatelane/cards/`，需求库在工作台根 `.gatelane/requirements/req-NNNN/`。
- **需求核心**（`core/requirement/*`，纯逻辑）：状态机 `draft → ai_review → confirmed → splitting → developing → completed` 与 `canPerform` 权限矩阵；进度计算与「关联卡全部 merged/done 自动开发完毕」；内置模板增强优化器 `optimizeRequirementBuiltin`（保留原章节、补齐缺失章节、附审阅提示）与外部 AI prompt 构造；拆卡指令包构造；拆卡导入校验 `prepareRequirementCards`（复用 `splitCardBlocks` / `parseCard` / `checkCard`，注入 `requirement` 字段、拒绝跨需求 ID 冲突）。
- **编排服务**（`adapters/requirement/store.ts` + `service.ts`）：需求文件读写、AI 运行态 `runtime/ai/<id>.json`、外部 AI 命令执行（`adapters/ai/optimizer.ts`，占位符 `{input}` `{output}` `{title}` `{project}` `{id}`）、拆卡导入写文件、开始执行（校验任务卡与 DAG → backlog 卡置 ready → 需求 developing）、工作台总览聚合、面向需求的卡片编辑 `svcUpdateProjectCard`（锁定/校验规则与 CLI 同源）。
- **看板服务**（`board/server/routes.ts` + `server.ts`）：按项目维护快照序号、SSE hub、文件监听与 TTL 复判；新增 `/api/workspace`、`/api/requirements*`、`/api/projects/:id/{snapshot,stream,cards/:cardId,dag,dag/validate,dag/layout}`；保留单项目兼容接口 `/api/snapshot` 等（映射到默认项目）。
- **前端**（`web/src/`）：`App` 顶栏双页签（项目看板 / 需求）；`WorkspaceOverview` 项目文件夹卡片（完成进度、状态分段、运行情况、Agent 步骤）；`RequirementsView` 历史需求列表与状态筛选；`RequirementDetail` 新建/审阅/确认/拆卡包/导入/卡片审核/DAG 入口/执行/进度全流程页；`ProjectView` 复用 Kanban / Agents / DAG 编辑器（按项目 API 前缀隔离）；`CardEditor` 任务卡 Markdown 编辑弹窗（保存前校验）。
