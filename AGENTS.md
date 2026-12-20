# AGENTS.md · GateLane 开发规则

> 本文件是 GateLane 仓库的贡献规则，面向在本仓库工作的 AI Agent 与人类开发者。
> 需求基线：[docs/GateLane-开发文档.md](docs/GateLane-开发文档.md)（v1.5）。本文件与基线冲突时，以基线为准并回改本文件。
> 任务卡片在 `.gatelane/cards/`，波次与依赖见第 9 节。

## 1. 项目定位

GateLane（闸道）是跑在仓库里的「流程与质量门禁层」CLI + 本地看板，把
`粗需求 → 规格 → 任务卡 → DAG → 派单 → 门禁 → 验收 → 归档复盘` 变成一组可执行命令。

- 名称体系：产品名 **GateLane（闸道）** ｜ CLI / 包名 `gatelane` ｜ 数据目录 `.gatelane/` ｜ dsh 适配插件 `dsh-gatelane`
- 核心只依赖系统 `git`（≥ 2.30）与 Node.js ≥ 20；默认本地、离线、零遥测
- 看板只监听回环地址，只做「观察 + DAG 依赖边编排」，不做审批 / 状态流转 / 合并
- 不造模型、不做 Agent 运行时、不做云端 / 多人 / 多租户

## 2. 铁律（违反即返工）

1. **core 无 I/O**：`src/core/**` 只接受纯数据、返回结果对象；不读终端，不直接碰文件、git、HTTP、进程。I/O 一律在 `src/adapters/**`、`src/cli/**`、`src/board/**`。
2. **校验同源**：CLI、Board、AgentFlow 共用 `core/` 的同一套函数（规则、DAG、状态机、`flow check`）。禁止在 `board/` 或 `web/` 重写图算法或规则判断。
3. **确定性**：同输入同输出。排序固定（layer → id，并列取 id 较小者）；时间等易变输入由调用方注入，渲染函数不取 `Date.now()`。
4. **规则驱动**：每条规则有固定 ID（S / C / D / G / F）、scope、level、`check(ctx)`，只返回 `RuleFinding[]`；阈值一律读配置，命令里不硬编码。
5. **只信证据**：门禁只认退出码、`head_sha === HEAD`、人工签字；不得伪造 `verify.json`、跳过 gate、删除或跳过测试。
6. **写入安全**：任何文件写入用「临时文件 + 原子 rename」；改 frontmatter 用 `yaml` Document API，只改目标字段，注释与正文逐字节保留。
7. **事件只追加**：`.gatelane/metrics/events.jsonl` 只追加不改写；高频心跳只更新 `runtime/` 文件、不写事件。
8. **最小依赖**：运行时依赖只在 T1 统一声明；新增依赖必须先改本文件与 `package.json`。`web/` 依赖只放 `web/package.json`，不进核心运行时。
9. **非目标**：不把审批 / 状态修改 / 合并搬进看板；不接 LLM SDK 或联网调用；不做账号、权限、远程访问；不做可视化 Flow 编辑器与定时调度。

## 3. 技术栈与常用命令

TypeScript 5.x（ESM）· Node ≥ 20 · pnpm · commander · zod · yaml · gray-matter · execa · tinyglobby · picomatch · picocolors · vitest · tsup。
看板 `web/`：Vite + React 18 + `@xyflow/react`，构建产物输出到 `dist/board-web/`。

| 场景 | 命令 |
| --- | --- |
| 安装依赖 | `pnpm install`（`web/` 单独 `pnpm --dir web install`） |
| 构建 CLI | `pnpm build` → `dist/cli.js` |
| 类型检查 | `pnpm typecheck` |
| 全量测试 | `pnpm test` |
| 跑指定测试 | `pnpm test -- tests/unit/dag` |
| 构建看板前端 | `pnpm --dir web build` |
| 本地运行 | `node dist/cli.js --help` |

## 4. 目录结构

```text
src/
├─ cli/           index.ts（注册子命令、统一错误与退出码）+ commands/*.ts（薄封装）
├─ core/          model · config · rules · spec · card · dag · dispatch · verify · gate
│                 metrics · retro · agents · board · flow · status · archive · plan · review
├─ board/         server/（HTTP + SSE + 监听 + 安全 + 静态资源）· api/（请求响应类型）
├─ adapters/      fs/（atomic · frontmatter · glob · events）· git/ · prompts/ · ci/
└─ shared/        errors · exitCodes · logger · ids · slug
web/              看板前端（Vite + React，独立 package.json）
templates/        init 释放的模板：spec / card / plan / config / prompts / flows
examples/         order-service 夹具仓库 · skills/gatelane/SKILL.md
packages/         宿主适配包：dsh-gatelane · trae-mcp（不进入核心）
tests/            unit/ · integration/ · e2e/ · helpers/
.gatelane/        本仓库自举数据：cards/（当前任务卡）等
docs/             基线开发文档与发布文档
```

## 5. 编码约定

- **路径**：仓库内一律 POSIX 相对路径，禁止绝对路径与 `..` 越界；Windows 差异在适配层抹平；换行统一 LF。
- **ID 与命名**：规格 `^[a-z][a-z0-9-]{0,47}$`；卡片 `^[A-Za-z][A-Za-z0-9_-]{0,31}$`；卡片文件 `<id>-<slug>.md`，状态变化不改名；slug 由 title 生成（小写、非字母数字转 `-`、截断 40）。
- **CLI**：所有命令支持 `--json`（stdout 仅一个 `{ ok, command, data, issues }`）、`--no-color`、`-v`；人类可读信息走 stderr；默认非交互，需要人确认的动作都是显式命令。
- **退出码**：`0` 成功/通过 · `1` 校验失败/门禁阻断/验证失败 · `2` 用法/配置/环境错误 · `3` 内部错误。
- **错误**：`GatelaneError(code, message, hint?, details?)`；业务校验不抛异常，返回 `RuleFinding[]`；错误信息包含「发生了什么 + 怎么修」。
- **时间与事件**：ISO 8601 带 `+08:00`；事件行 `{ ts, event, card, data }`，事件名与字段见基线 4.7。
- **文案**：中文；规则消息带规则 ID、目标与修复提示；门禁命中密钥只展示掩码。
- **测试**：`tests/unit` 纯逻辑（每条规则正/反用例）；`tests/integration` CLI + 临时 git 仓库（`fs.mkdtemp` + `git init`）；`tests/e2e` 示例仓库全流程；核心规则行覆盖率 ≥ 80%；快照不含真实时间戳。

## 6. 规则 ID 索引

| 域 | ID | 主题 |
| --- | --- | --- |
| 规格 S | S001–S005 | 必需章节 / 待确认问题 / 占位警告 / 验收可判定 / 目标非目标非空 |
| 卡片 C | C001–C015 | 必填字段 / AC 数量 / 主观词 / 不做清单 / 写入与验证 / 依赖 / 契约版本 / bugfix 复现 / refactor 声明 / 高风险 reviewer / spike 禁写 / 规模预警 / 计划越界 / 粒度自洽 / bugfix 缺陷关联与根因 |
| 缺陷 B | B001–B006 | 基本信息 / 枚举与 hotfix 限制 / 确认前分诊 / 开始修复前分支、修复卡与复现根因 / 关闭门禁 / 拒绝重复暂不修复原因 |
| DAG D | D001–D008 | 环 / 同层文件冲突 / 共享文件冲突 / 被阻塞依赖 / WIP 并行预警 / 受保护路径预警 / 同波粒度均衡 / 符号唯一 |
| 门禁 G | G001–G012 | 范围 / 测试完整性 / 契约完整性 / 证据 / 密钥 / 调试残留 / 受保护路径 / 文档同步 / PR 规模 / 冲突标记 / 契约一致性 / bugfix 回归测试 |
| 流程 F | F001–F012 | AgentFlow 模板：Schema / id 与文件名 / 步骤引用 / 可达与死路 / 无环 / 重试上界 / actor×action / prompt 路径 / command 白名单 / 强制门禁 / 高风险人工确认 / 建议项 |

规则细节以基线 6.3–6.5、6.10.5、15.9.3 为准；新增或改名规则必须先更新基线与本表。

## 7. 模块边界速查

| 模块 | 负责 | 不负责 |
| --- | --- | --- |
| `core/model` `core/config` | 纯类型、zod schema、配置解析与默认值 | 读写磁盘 |
| `core/rules` | 注册表与 `RuleFinding` 判定 | 渲染、退出码 |
| `core/card` `core/spec` `core/dag` | 解析、DoR / lint、建图分层冲突 | 文件 I/O、git |
| `core/verify` `core/gate` | 命令执行编排、diff 规则判定 | 打印、退出进程 |
| `core/agents` `core/board` | 心跳存活判定、快照聚合、DAG 编辑校验 | HTTP 服务、HTML |
| `core/bug` `core/rules/bug` | 缺陷模型 / 解析 / 状态机 / B001–B006 校验（无 I/O） | 文件读写、git、HTTP |
| `adapters/bug` | 缺陷存储（`.gatelane/bugs`）、服务编排、修复卡生成、分支复用与合并记录 | 前端规则、重写 git 逻辑 |
| `core/flow` | 模板加载、F001–F012 校验、运行态推进 | 改卡片状态、调度别的卡、建卡 |
| `board/server` | HTTP + SSE + 文件监听 + 安全校验 + 单队列写 | 重写规则、通用写文件接口 |
| `adapters/*` | 唯一允许 I/O 的层 | 业务规则 |
| `cli/commands/*` | 参数、输出、退出码 | 直接堆业务逻辑 |

## 8. 开发工作流（每张卡照此执行）

1. **只领一张卡**：读卡片 frontmatter 与正文、本文件、基线对应章节；契约以 T2 为准。
2. **只改 `write_scope` 内的文件**；遇到范围外问题立即停下汇报，不顺手改。
3. **先写失败测试，再最小实现**；不新增依赖，不改契约，不改其他卡的 `write_scope`。
4. **阶段上报**（`agent` 命令可用后）：`gatelane agent report --card <id> --state working --step "<当前动作>"`。
5. **自证**：`gatelane verify <id>` → `gatelane gate pr --card <id>`；工具链未就绪前（T1–T13），用第 3 节的 pnpm 命令做等价验证，验收以卡片 AC 与 `verify_commands` 为准。
6. **熔断**：同一问题失败 2 次、需要改契约、需要改范围外文件、需要新增依赖、验证命令超时 → 停下汇报。

## 9. 任务卡与波次（`.gatelane/cards/`）

所有卡片初始 `status: backlog`。波次由 `depends_on` 推导，同波卡片 `write_scope` 两两不相交。

| 波次 | 卡 | 依赖 | 标题 | 里程碑 |
| --- | --- | --- | --- | --- |
| 1 | T1 | — | 工程脚手架与基础适配层 | M0 |
| 2 | T2 | T1 | 核心契约：数据模型、配置 Schema 与规则注册表 | M0 |
| 3 | T3 | T1, T2 | 内置模板、Prompt 与 `init` 命令 | M0 |
| 3 | T4 | T2 | 示例夹具仓库 `examples/order-service` | M1 |
| 3 | T7 | T1, T2 | Agent 运行态与 `agent` 命令 | M4 |
| 4 | T5 | T2, T3 | 规格模块 `spec` 与 S001–S005 | M1 |
| 4 | T6 | T2, T3 | 任务卡模块 `card` 与 C001–C014 | M1 |
| 5 | T8 | T2, T6 | DAG 模块 `dag` 与 D001–D008 | M1 |
| 5 | T9 | T2, T6 | 验证与人工验收 `verify` / `ac confirm` | M2 |
| 6 | T10 | T2, T6, T9 | PR 门禁 `gate pr` / `gate staged` 与 G001–G011 | M2 |
| 7 | T11 | T6, T9, T10 | 状态机、计划门、评审与归档 | M3 |
| 7 | T12 | T6, T8, T10 | 终端看板 `status` | M2 |
| 7 | T17 | T3, T10 | 自动化适配：hooks / ci / prompts sync | M5 |
| 8 | T13 | T6, T7, T8, T11 | 派单调度 `next` / `dispatch` | M3 |
| 8 | T14 | T6, T7, T8, T11 | 看板服务：`core/board` + `board/server` + `gatelane board` | M4 |
| 8 | T18 | T10, T11 | 指标与复盘：`metrics` / `retro` | M5 |
| 9 | T15 | T14 | 看板前端 `web/` 三视图 | M4 |
| 10 | T16 | T3, T11, T13, T15 | AgentFlow：模板校验（F001–F012）与运行推进 | M5 |
| 11 | T19 | T13, T15, T16, T17, T18 | e2e 全流程脚本与 `demo.sh` | M5 |
| 12 | T20 | T19 | 发布与作品化（README / LICENSE / CHANGELOG / docs） | M6 |
| 12 | T21 | T14, T15, T19 | dsh 适配插件 `dsh-gatelane` | 宿主适配 |
| 12 | T22 | T13, T14, T19 | TRAE 兼容包：MCP Server + Skill | 宿主适配 |

> 宿主适配（T21、T22）对应基线 15.8，排在 MVP（T1–T20）之后；卡片可用 `gatelane card check`、`gatelane dag check` 自检。

## 10. 修改本文件

- 规则教训经复盘确认后再改，并在 `CHANGELOG.md` 记录。
- `gatelane init` 向**目标仓库**的 `AGENTS.md` 追加的是 `<!-- gatelane:begin --> ... <!-- gatelane:end -->` 摘要块（模板由 T3 产出），与本文件无关，不要混用。
