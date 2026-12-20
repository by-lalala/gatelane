# GateLane（闸道）

> **Guardrails and lanes for multi-agent development.**
> 给多 Agent 开发修一条闸道——先对齐、再过闸、后合流。把「粗需求 → 规格 → 任务卡 → DAG → 派单 → 门禁 → 验收 → 归档复盘」变成一组可执行命令。

<!-- Demo GIF 占位：① gatelane board 显示 2 个工作中 Agent 与各自步骤，DAG 编辑器拖拽依赖被即时校验；② 门禁拦截违规改动。 -->

- 需求基线：[docs/GateLane-开发文档.md](docs/GateLane-开发文档.md)（v1.5）
- 快速开始：[docs/quickstart.md](docs/quickstart.md) ｜ 架构设计：[docs/architecture.md](docs/architecture.md) ｜ 规则速查：[docs/rules.md](docs/rules.md)

## 问题：多 Agent 并行开发的三类失控

1. **输入不齐**：需求模糊、验收标准缺失，AI 只能靠猜，返工多。
2. **协作失控**：多张卡同时改同一批文件、共享契约对不齐、PR 积压、最后大批量合并。
3. **验收靠嘴**：Agent 说「已完成 / 测试通过」就合入，没有证据、没有范围约束、没有回归。

现有工具（Claude Code / Codex / Cursor / Kiro / TRAE / Spec Kit / Taskmaster / 看板类）分别解决隔离、并行、看板、PR 审阅或「规格 → 任务」，但几乎没有工具把**任务卡质量、契约冻结、DAG 分层与文件冲突、WIP 拉动、验收证据对账、复盘回写规则**做成一条可执行的规则链。

## 它做什么

```text
Agent 负责「写代码」        gatelane 负责「什么时候能开工、能不能合并、有没有证据、教训有没有留下来」
本地看板 负责「现在谁在干活、在干什么、依赖怎么排」（只观察 + 编排名，不替你做审批）
```

一条命令链路，全部落在仓库里的 Markdown / YAML / JSONL 文件（`.gatelane/`），人可读、Git 可 diff、AI 可读写：

| 命令 | 一句话说明 |
| --- | --- |
| `gatelane init` | 初始化 `.gatelane/`、配置、Prompt、Flow 模板、AGENTS.md 摘要块与 `.gitignore` |
| `gatelane spec new/check/approve/revise/show` | 建规格、lint（S001–S005）、人工签字冻结、需求变更 |
| `gatelane card new/check/import/list/show/id-from-branch` | 建卡、DoR 校验（C001–C014）、导入 AI 拆卡结果 |
| `gatelane plan show/approve` | 计划门：查看 / 批准人审计划 |
| `gatelane dag build/show/check` | 建 DAG、分层、关键路径、冲突与共享文件检查（D001–D008） |
| `gatelane next` / `gatelane dispatch <id>` | 按 WIP 与槽位推荐 / 派单：worktree + 分支 + 最小上下文派单包 |
| `gatelane verify <id>` / `gatelane ac confirm` | 跑验证命令、写入带 HEAD 的证据、AC 对账、人工确认 manual AC |
| `gatelane gate pr` / `gatelane gate staged` | PR 门禁 G001–G011（范围 / 测试 / 契约 / 证据 / 密钥 / 调试残留 / 受保护路径 / 文档 / 规模 / 冲突标记 / 契约一致性），渐进严格度与豁免留痕 |
| `gatelane review record <id>` / `gatelane card move` | 记录评审结论、带门禁校验的状态迁移 |
| `gatelane status` / `gatelane metrics` / `gatelane retro` / `gatelane archive --done` | 终端看板 / 指标聚合 / 复盘草稿与规则回写建议 / 归档 |
| `gatelane agent report/list/watch` | 上报或包装 Agent 状态与心跳（看板数据源、槽位依据） |
| `gatelane board` | 本地看板：看板视图 + Agents 面板 + Skills 管理 + DAG 编辑器（仅 `127.0.0.1`） |
| `gatelane flow list/check/start/status/advance/abort` | AgentFlow：卡内角色步骤模板校验（F001–F012）与运行推进 |
| `gatelane requirement list/show/new/save/ai-optimize/confirm/split/import-cards/start` | 开发需求：草稿 → AI 优化（人工审阅确认）→ 提交拆卡 → 导入任务卡 → 开始执行 |
| `gatelane hooks install` / `ci init` / `prompts sync` | 安装 git hooks、生成 GitHub Actions 工作流、同步 Prompt 模板 |

### 看板 UI（`gatelane board`）

- **项目看板**：顶部汇总项目总数、任务卡总数与完成情况、工作中 Agent；项目与任务卡以**文件夹分组**展示（每个含 `.gatelane/` 的项目文件夹是一个项目，任务卡位于 `<项目文件夹>/.gatelane/cards/`）。每个项目卡片展示任务卡数量、完成进度、各状态计数、运行中的 Agent 与步骤、WIP / 槽位 / DAG 问题。
- **进入项目后的两个主页面**（默认落在「需求列表」）：
  1. **需求列表**：该项目的历史开发需求（状态筛选/搜索/新建）；点击需求进入详情，即可在「任务卡列表」中审核/编辑该需求拆出的任务卡。
  2. **DAG 列表**（第二个页签）：展示项目下的命名 DAG（卡片数、依赖数、波次、校验问题）；可「新建 DAG」→ 勾选要编排的任务卡 → 进入 DAG 编辑器拖拽/连线调整依赖并保存，也可在编辑器里「管理卡片」增删成员。命名 DAG 保存在 `<项目>/.gatelane/dags/dag-NNNN.yaml`，只影响该 DAG 的依赖编排，不改任务卡 frontmatter；**Agent 角色**（工作台级 `.gatelane/agents/roles.yaml`，默认内置 文档解析 / 前端开发 / 后端开发 / 测试）：可为每个角色配置 Skills、大模型与 Token 额度；任务卡自动按类型/标题/写入范围解析角色，也可手动指定（`agent_role` frontmatter）；`gatelane agent report --role <id> --tokens <n>` 上报时带上角色/模型并校验 Token 额度；「Agents」页提供角色配置卡片与运行表格（角色/模型/Token 用量）；任务卡角色可在需求 DAG 编辑器左侧任务卡列表或 API 手动指定（`agent_role` frontmatter）。**任务卡列表**页签左侧按需求文件夹分组列出当前项目全部任务卡（未归属需求单独成组，支持折叠、搜索、状态筛选，需求文件夹可点「需求 ↗」进入需求详情）；点击任务卡在右侧展示详情与「✎ 编辑任务卡」入口（单独编辑该卡 Markdown，仅 backlog/ready/planned 可编辑）。另保留「Agents」与「全项目 DAG 编辑器」（直接编辑并回写全部任务卡依赖）。
- **需求**：历史开发需求列表（状态：草稿 → AI 优化 → 已确认 → 任务拆分 → 开发中 → 开发完毕），新建需求页支持 Markdown 编写 / 预览与上传 `.md` 文件，保存草稿或保存并发送 AI 优化；AI 补充后必须人工审阅修改确认，才能提交 Agent 拆卡；导入拆卡结果并逐张审阅/编辑任务卡；开始执行后每张任务卡按完整状态链流转（待办 → 就绪 → 已计划 → 进行中 → 已自检 → 已评审 → 已合并 → 验收完毕），在卡片抽屉中可查看流转条件、填写验证人完成「人工验证通过」并执行流转；每张卡必须由人验证通过才能进入「验收完毕」，所有任务卡验收完毕后由人在需求详情点击「确认开发完毕」需求才进入开发完毕 → 打开本需求的 DAG（默认「开始 → 任务卡… → 结束」首尾相连；左侧任务卡列表可拖拽入画布；点击任务卡看内容；点击任务卡间连线设置上级失败策略：就此停止 / 重试上级任务 / 继续执行下级任务）→ 开始执行。
- **Skills 管理**：项目页「Skills」页签为主从布局——左侧 Skill 列表，右侧详情；支持手动编辑、AI 编辑补充优化（填入草稿不直接覆盖，未配置 `workspace.ai.command` 时用内置模板补充），以及勾选当前项目的需求与任务卡蒸馏生成 Skill 草稿（提炼要点、写入范围、验收标准、检查清单等）；Skill 以 SKILL.md 保存在工作台 `.gatelane/skills/<id>/SKILL.md`。
- **导出 / 下载**：看板右上角「导出全部（.md）」打包所有项目的需求、任务卡与 DAG 编排为单个 Markdown；项目页可「导出本项目 .md」；单个需求与单个任务卡在需求列表/详情与卡片抽屉中可直接下载 `.md` 原文件（含 frontmatter）。
- 多项目工作台在 `.gatelane/workspace.yaml` 配置（`projects_root`、`projects`、`ai.command`）；`ai.command` 为空时 AI 优化使用内置模板增强（离线可审阅草稿），也可配置外部 AI 命令用 `{input}` `{output}` 占位符。详见 [docs/quickstart.md](docs/quickstart.md)。

## 为什么不用现成工具

| 现成方案 | 它解决了什么 | gatelane 的差异 |
| --- | --- | --- |
| Claude Code / Codex / Cursor / TRAE 内置并行与 subagents | 执行层并行、隔离、看板或会话 | 不管任务卡质量、契约冻结、文件所有权、证据对账、复盘回写 |
| Kiro / Replit Agent 4（规格驱动 + 自动拆解执行） | 平台内一体化 | 绑定平台；无 vendor-neutral 门禁与人工证据链 |
| Spec Kit（+ schedule 扩展）/ Taskmaster | 规格 → 任务 → 依赖 / 并行轮次 | 不管 PR 门禁、验收证据、状态机、归档复盘；需要人肉串流程 |
| Conductor / Nimbalyst / VibeCrew 等 | worktree 工作区、看板、PR 审阅 | 面向「跑起来」，不约束「按什么标准算完成」；gatelane board 不启动 Agent、不管理终端 / 工作区，只读仓库状态与 Agent 心跳，用于观察与编排依赖图，并与门禁共享同一套 `core/dag` |

一句话定位：**别人管「怎么并行写」，gatelane 管「凭什么开工、凭什么能合、教训有没有留下」。**

## Quickstart

环境：Node.js ≥ 20、`git` ≥ 2.30、pnpm。离线可用、零遥测。

```bash
pnpm install
pnpm build                    # → dist/cli.js（带 shebang）
pnpm --dir web install && pnpm --dir web build   # → dist/board-web/

# 一条命令复现 12.5 剧本（幂等，运行在临时副本中，不污染示例仓库）
node examples/order-service/scripts/demo.mjs
# 或使用 Git Bash：bash examples/order-service/demo.sh

# 在你自己的仓库里初始化
node /path/to/gatelane/dist/cli.js init --with-hooks --with-action
node /path/to/gatelane/dist/cli.js board          # http://127.0.0.1:4173
```

更多步骤（spec → card → dag → dispatch → verify → gate → review → archive）见 [docs/quickstart.md](docs/quickstart.md)。

## 核心设计

**1. Repo-native 与单一事实来源**
规格、任务卡、计划、证据、事件日志都是仓库里的文件；`.gatelane/generated/`、`.gatelane/runtime/`、`verify.json` 不入库（`init` 追加到 `.gitignore`）。`core/` 只接受纯数据、返回结果对象，不读终端、不直接碰文件 / git / HTTP；I/O 全在 `adapters/`、`cli/`、`board/`。

```mermaid
flowchart TB
  subgraph 入口层["入口层 cli/ · board/ · web/ (127.0.0.1)"]
    CLI[gatelane CLI]
    WEB[看板 / Agents / DAG 编辑器]
  end
  subgraph 领域层["领域层 core/（纯逻辑，无 I/O）"]
    SPEC[spec] --- CARD[card] --- DAG[dag] --- DISP[dispatch] --- VERIFY[verify] --- GATE[gate]
    METRICS[metrics] --- RETRO[retro] --- AGENTS[agents] --- BOARD[board] --- FLOW[flow]
    RULES[(rules 注册表 S/C/D/G/F)]
  end
  subgraph 适配层["适配层 adapters/"]
    FS[fs 原子写 / frontmatter / glob / events]
    GIT[git / worktree / hooks]
    PROMPTS[prompts] --- CI[ci]
  end
  subgraph 存储层["存储层 .gatelane/ + git"]
    DATA[(specs · cards · plans · evidence · flows · metrics/events.jsonl)]
  end
  CLI --> SPEC & CARD & DAG & DISP & VERIFY & GATE & METRICS & RETRO & AGENTS & FLOW
  WEB --> BOARD
  BOARD --> DAG
  SPEC & CARD & DAG & VERIFY & GATE --> RULES
  SPEC & CARD & GATE & VERIFY & BOARD & AGENTS --> FS & GIT
  FS & GIT --> DATA
```

**2. 只信证据：验收证据链**
`verify` 在提交后运行 `verify_commands`，把退出码、耗时与输出尾部连同 `head_sha` 写进 `evidence/<id>/verify.json`（不提交）；manual AC 由人执行 `ac confirm` 写入 `manual.yaml`（提交）。门禁 G004 只认「passed=true、head_sha === 当前 HEAD、每条 AC 有命令通过或人工签字」；amend 之后旧证据自动过期，CI 会重跑验证。

**3. 渐进严格度与可审计绕过**
每条规则可配 `advisory / warn / block`，默认从温和档位起步；`--strict` 把 warn 视为阻断；`--override <rule> --reason <text> --by <name>` 把 block 降级为「已人工豁免」，写入报告与 `gate_run` 事件，方便复盘。密钥命中只显示掩码（前 4 + 后 2 字符），完整密钥不进报告与事件。

**4. 本地看板的实时性与一致性**
`gatelane board` 只监听回环地址；`fs.watch` + 150ms 防抖重建快照，经 SSE 推送（断线自动重连并全量兜底）；TTL 定时器复判 Agent 存活且仅在变化时广播。看板只允许编辑依赖边与布局：
- 服务端校验 `Host` 为回环、写请求带 `X-Gatelane-Board: 1` + JSON Content-Type + 同源 Origin，不设 CORS；
- `PUT /api/dag` 用 `cardHash` 做乐观锁（409 不落盘）、锁定 `in_progress` 之后的卡（403）、候选图复用 `core/dag` 校验（环 / 冲突返回 422）；
- 单队列串行写、只改 frontmatter 的 `depends_on`（保留注释与正文）、失败回滚、事件 `dag_edited` 留痕；
- 波次永远由依赖推导，布局单独存 `generated/board/layout.yaml`，不是事实来源。

**5. 双层编排：任务 DAG 与 AgentFlow**
任务 DAG 管卡（做什么、先后、能否并行、槽位与 WIP），AgentFlow 管卡内步骤（谁做、交付物、回退上限、人工确认），门禁管对错。Flow 只做声明式模板 + 静态校验（F001–F012）+ 留痕：它不能建卡、不能改 `depends_on`、不能直接改卡片状态，`verify / gate / human` 节点由 F010 强制，循环必须带 `max_attempts` 与 `else`。

## Effect

自用评估方案见基线 12.4：基线阶段与使用阶段各累计 N ≥ 10–20 个真实任务，口径一致后对比。**下表为模板，待真实使用数据填写（不编造数字）。**

| 指标 | 基线（N=xx） | 使用 gatelane（N=xx） | 变化 |
| --- | --- | --- | --- |
| 首次 PR 通过率 |  |  |  |
| 平均返工次数/卡 |  |  |  |
| 合并冲突次数/卡 |  |  |  |
| 平均人工介入次数/卡 |  |  |  |
| 派单到合并（中位数） |  |  |  |
| 验收有证据比例 |  |  |  |

说明：个人使用数据，样本量小，仅作自比；未控制任务难度差异。

## 局限与非目标

- 个人自用工具、单用户视角、样本量小，未在团队规模验证；不声称「替代 Code Review」或「生产级平台」。
- **非目标**（与基线 1.3 一致）：不造模型、不做 Agent 运行时、不做云端 / 多人看板 / 账号 / 权限 / 多租户；不把审批 / 状态流转 / 合并搬进看板；不做通用工作流平台、可视化 Flow 编辑器与通用/云端定时调度（仅提供需求 DAG 的本地定时启动，看板服务运行期间按表达式生效）；不绑定某一家 Agent 或模型厂商。
- 默认本地运行、离线可用、零遥测；看板只监听 `127.0.0.1`。

## 宿主适配

- **dsh 插件（优先）**：`packages/dsh-gatelane` 是薄适配层——工具封装（`gatelane ... --json`）、生命周期事件到 `agent report` 的映射、调度前槽位守卫（`agents.max_total`）、看板 URL 解析；左侧菜单栏「GateLane 看板」入口渲染原生 React 面板（总览 / 任务卡 / 需求 / 缺陷 / DAG，不使用 iframe），通过宿主精确 Fetch 路由 `/api/gatelane/panel` 代理本机回环看板；不把 Cordis / dsh SDK 引入核心。
- **TRAE 兼容**：保留 `packages/trae-mcp`，暴露四个只读工具（`gatelane_status`、`gatelane_next`、`gatelane_gate_report`、`gatelane_board_url`），配合 [examples/skills/gatelane/SKILL.md](examples/skills/gatelane/SKILL.md) 使用；重交互（DAG 拖拽）打开本地看板页面完成。两种宿主适配版本均保留在 `packages/` 下，互不影响。

## 开发

```bash
pnpm typecheck      # tsc --noEmit
pnpm test           # vitest：单元 + 集成 + e2e
pnpm build          # tsup → dist/cli.js
pnpm --dir web build
node examples/order-service/scripts/check-fixture.mjs
```

贡献规则见 [AGENTS.md](AGENTS.md)；任务卡在 `.gatelane/cards/`。

## License

[MIT](LICENSE)
