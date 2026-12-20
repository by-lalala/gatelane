# Quickstart

从零跑通 GateLane：环境要求 → 构建 → 示例 Demo → 在你自己的仓库里使用。

## 1. 环境

- Node.js ≥ 20（建议 20 / 22 LTS）
- `git` ≥ 2.30（需要 worktree）
- pnpm ≥ 9

零遥测、离线可用；本地看板只监听 `127.0.0.1`。

## 2. 构建

```bash
pnpm install
pnpm build
pnpm --dir web install
pnpm --dir web build
node dist/cli.js --help
```

产物：`dist/cli.js`（带 shebang 的 CLI）与 `dist/board-web/`（看板静态资源）。也可以全局安装后直接用 `gatelane`：

```bash
npm i -g .        # 或 pnpm link --global
gatelane --help
```

## 3. 一条命令看 Demo

```bash
node examples/order-service/scripts/demo.mjs        # 跨平台
# 或 Git Bash：
bash examples/order-service/demo.sh
```

Demo 在系统临时目录复制 `examples/order-service` 夹具仓库并执行固定剧本（基线 12.5）：

1. `init` 展示目录与 `AGENTS.md` 摘要；
2. `card check` → `dag show`（4 波、关键路径 `T1→T2→T4→T6`、最大并行度 2）；
3. `plan approve T2` → `dispatch T2`、`dispatch T3` → 两份派单包与两个 worktree；后台启动 `gatelane board`，用 `agent report` 模拟两个 Worker → 看板顶部显示「Agent 槽位 2/3（工作中 2）」；
4. 用 HTTP API 模拟 DAG 编辑器：成环草稿返回 422/D001、合法边保存 200 并回写 `depends_on` 与 `dag_edited` 事件、布局保存只写 `layout.yaml`；
5. T2 Worker 出错：改范围外文件 + 删一条测试 + 留 `console.log`；
6. `gate pr --card T2` 展示 `G001 ❌ / G002 ❌ / G006 ⚠️` 并退出码 1；
7. 修复 → `verify T2` → `ac confirm T2 AC5` → `gate pr`（G008 由人 override 留痕）通过；
8. `card move verified/reviewed/merged/done`、模拟合并回写主仓库；
9. `archive --done`、`metrics`、`retro --draft-rules`、`status`。

## 4. 在你自己的仓库里走完整流程

```bash
cd your-repo
gatelane init --with-hooks --with-action

# ① 粗需求 → 规格
gatelane spec new order-export --title "订单导出 CSV" --from docs/rough-export.md
#    让 Agent 用 .gatelane/prompts/spec-clarify.md 先提问再补全，人审后：
gatelane spec check order-export
gatelane spec approve order-export --by <you>

# ② AI 拆卡 → 人审 → 拍 DAG
#    让 Agent 用 .gatelane/prompts/split-cards.md 输出多卡 Markdown 到 .gatelane/generated/split-draft.md
gatelane card import .gatelane/generated/split-draft.md --dry-run
gatelane card import .gatelane/generated/split-draft.md
gatelane card check
gatelane dag check
gatelane dag show --format md

# ③ 计划门 → 派单
#    让 Agent 按 .gatelane/prompts/plan.md 产出 .gatelane/plans/<id>.md
gatelane plan approve T1 --by <you>
gatelane next
gatelane dispatch T1              # 建 worktree/分支 + generated/dispatch/T1.md

# ④ Worker 在 worktree 中工作（可被 agent watch 包装以自动上报起止与心跳）
cd ../your-repo-wt-T1
gatelane agent watch T1 --agent claude -- <你的 Agent 启动命令>
#    或阶段切换时手动：gatelane agent report --card T1 --state working --step "实现 AC1"

# ⑤ 自证 → 门禁 → 评审 → 合并 → 完成
gatelane verify T1
gatelane ac confirm T1 AC5 --by <you> --note "无权限账号实测 403"
gatelane gate pr --card T1
gatelane card move T1 verified
gatelane review record T1 --by <you> --approve --note "契约可冻结"
gatelane card move T1 reviewed
#    推送分支 → 平台合并 PR（CI 同样跑 verify + gate pr）→
gatelane card move T1 merged --by <you>
gatelane card move T1 done

# ⑥ 看板观察（另开终端）
gatelane board                    # http://127.0.0.1:4173，--no-open 不自动开浏览器，--port 指定端口

# ⑦ 归档、指标、复盘
gatelane archive --done
gatelane status
gatelane metrics
gatelane retro --draft-rules
```

## 5. 常见问题

- **退出码**：`0` 成功/通过 · `1` 校验失败/门禁阻断/验证失败 · `2` 用法/配置/环境错误 · `3` 内部错误。
- **`--json`**：所有命令 stdout 只输出一个 `{ ok, command, data, issues }` 对象；出错时同样输出 JSON 外壳。
- **门禁太严**：把规则级别调成 `warn` / `advisory`（`config.yaml` 的 `gate.rules`），或用 `--override <rule> --reason <原因> --by <你>` 留痕豁免。
- **看板打不开**：先确认执行过 `pnpm --dir web build`（生成 `dist/board-web/`）；`board.lock` 中若记录了已退出的进程会自动忽略。
- **AgentFlow**：`gatelane init` 已释放 `flows/feature-standard.yaml` 与 `bugfix-standard.yaml`；`gatelane flow check` 静态校验，`gatelane flow start <card> --flow feature-standard` 启动。

## 6. 看板工作台与开发需求流程（UI）

工作台把多个项目文件夹与开发需求放在同一个本地看板里：

```yaml
# <工作台根>/.gatelane/workspace.yaml
version: 1
name: 我的研发工作台
projects_root: [".", "examples"]   # 每个直接子文件夹若含 .gatelane/ 即为一个项目
include_self: true                 # 工作台根自身含 .gatelane/cards 时也算一个项目
projects: []                       # 可选：显式列出 { id, path, name }
ai:
  command: ""                      # 留空用内置模板增强；可写 "node optimize.mjs {input} {output}"
  timeout_seconds: 180
```

1. 终端执行 `gatelane board`（默认 <http://127.0.0.1:4173>）打开看板。
2. **项目看板**页签：查看项目总数、每个项目文件夹的任务卡数量 / 完成情况 / 各状态计数 / 运行情况（工作中 Agent、槽位、WIP、阻塞/失联、Agent 当前步骤、DAG 问题）。点击项目卡片进入项目页，页签依次为：
   - **需求列表**（默认）：顶部为项目基础信息卡片（项目名称、简介、Git 地址、推送账号、分支/语言、AGENTS 文档摘要与全文查看、需求/任务卡计数），下方为该项目的开发需求列表；点击需求进入详情，看/审该需求的任务卡列表（导入/编辑/开始执行）。项目基础信息接口 `GET /api/projects/:projectId/info`：`project.description` 留空时自动提取 README 简介，`project.git_url` / `project.push_account` / `project.agents_doc` 可在 `.gatelane/config.yaml` 中覆盖，否则自动检测 git remote origin 与 git config 账号，AGENTS 文档默认读取项目根目录 `AGENTS.md`。卡片上「✎ 编辑项目信息」弹窗可通过 `PUT /api/projects/:projectId/info`（body `{ name?, description?, gitUrl?, pushAccount?, agentsDocPath?, agentsContent? }`）编辑项目名称、简介、Git 地址、推送账号、AGENTS 文档路径与内容。需求列表状态筛选为左侧下拉选择，搜索与「刷新 / ＋新建开发需求」按钮在同一行靠右。
   - **DAG 列表**（第二个页签）：项目下的命名 DAG 列表；「＋ 新建 DAG」→ 填名称/描述并勾选要编排的任务卡 → 创建后进入 DAG 编辑器（拖拽、连线调整依赖、校验后保存）；编辑器内「管理卡片」可增删成员。命名 DAG 存在 `.gatelane/dags/dag-NNNN.yaml`，只保存该 DAG 的成员与依赖边，不改任务卡 frontmatter；页面另有「全项目 DAG 编辑器」用于直接编辑/回写全部任务卡依赖。
   - **任务卡列表**：左侧按需求文件夹分组列出当前项目全部任务卡（未归属需求的卡片单独分组，支持折叠、搜索、按状态筛选，需求文件夹可点「需求 ↗」进入需求详情）；点击任务卡在右侧展示详情，右上角「✎ 编辑任务卡」可单独编辑该卡片 Markdown（仅 backlog/ready/planned 可编辑）。另保留「Agents」与「Skills」页签。命名 DAG 的 API：`GET/POST /api/projects/:projectId/dags`、`GET/PUT/DELETE /api/projects/:projectId/dags/:dagId`、`POST .../dags/:dagId/validate`、`GET/PUT .../dags/:dagId/layout`。
3. **需求**页签：历史开发需求列表，支持状态筛选（草稿 / AI 优化 / 已确认 / 任务拆分 / 开发中 / 开发完毕）与搜索；点击「＋ 新建开发需求」进入编辑页：
   - 输入或粘贴 Markdown 文本，或上传 `.md` 文件；选择「保存草稿」或「保存并发送 AI 优化」。
   - AI 优化完成后需人工审阅修改（可在编辑器里直接改）→「确认需求」。
   - 「提交 Agent 拆卡」生成拆卡指令包（复制/下载给 TRAE 等 Agent）→ Agent 把多卡 Markdown 写入 `.gatelane/requirements/<id>/split-result.md`（或执行 `gatelane requirement submit-split <id> <file>`）→ 需求页自动显示「拆卡结果」候选任务卡列表，直接勾选/点「编辑」修改后「导入所选任务卡」（无需复制粘贴；校验 C001–C014，有问题卡默认不勾选，失败不落盘）。
   - 在「任务卡列表」中逐张审阅/编辑卡片 Markdown（有 error 不会保存；`in_progress` 之后的卡锁定），再点「编辑 DAG（打开本需求的 DAG）」进入**需求专属 DAG**：
     - 默认按任务卡依赖顺序生成「开始 → 卡片1 → 卡片2 → … → 结束」的首尾相连链（开始/结束为固定节点，不可删除）。
     - 左侧边栏是当前需求下的全部任务卡，可**直接拖拽卡片到画布**（或点「＋ 加入」；新卡自动串到「结束」前，可再拖拽/连线自由调整）；点击任务卡会展示与项目看板一致的卡片内容。
     - 点击画布中**任务卡之间的连线**，左侧切换为连线设置：选择上级任务失败后的处理策略 —— **就此停止**（`stop`）/ **重试上级任务**（`retry`）/ **继续执行下级任务**（`continue`）；可删除连线。连线到开始/从结束出发会被拒绝；成环等校验问题会在画布上方提示并阻止保存。
     - 顶部设置摘要条显示启动方式、定时表达式、整条 DAG Token 限额与用量进度、下次定时启动与上次执行状态；点「⚙ 启动与限额」在弹窗中选择 **手动启动**（由人在需求详情页点「开始执行」）或 **定时启动**，填写定时表达式（`every 30m` 每 30 分钟 / `every 2h` 每 2 小时 / `daily 09:00` 每天 09:00 / `once 2026-12-21 09:00` 指定时间一次，均为 +08:00；`once` 必须晚于当前时间），并设置 **整条 DAG Token 限额**（0 = 不限额）。设置与卡片/连线一起保存/放弃。
     - 需求 DAG 保存在 `.gatelane/requirements/<id>/dag.yaml`（`cards` + `edges` 每条边含 `on_failure` + `start_mode` + `schedule` + `token_quota`），画布布局自动保存在 `.gatelane/generated/board/req-dag-layouts/<id>.yaml`，定时运行态保存在 `.gatelane/runtime/dag-schedules/<id>.json`；API：`GET/PUT /api/requirements/:id/dag`（GET 返回 `scheduleState` 与 `tokenUsage { used, quota, remaining }`）、`POST /api/requirements/:id/dag/validate`、`GET/PUT /api/requirements/:id/dag/layout`。
   - **定时启动**：看板服务运行期间每 30 秒检查到期的定时 DAG（`createBoardServer({ scheduleTickMs })` 可调，0 关闭），到期时调用与手动相同的开始执行校验；仅当需求处于「任务拆分」阶段才真正启动（`lastStatus=started`、`nextRunAt=null`），否则记为 `skipped` 并推进下次时间；失败记录 `lastError`，循环表达式下个周期重试，`once` 不再重试。
   - **整条 DAG Token 限额**：`token_quota > 0` 时，该需求下所有任务卡通过 `agent report --tokens` 上报的用量累计超过限额即被拒绝（在角色 Token 额度校验之外再校验一次）。
   - 保存后回到需求详情点「开始执行」：校验卡片与项目 DAG，卡片 backlog→ready，需求进入「开发中」。
   - **需求摘要卡片**：需求详情页面包屑下方展示需求标题、状态、关联分支、任务卡验收进度条与计数、需求描述摘要、所属项目、负责人、需求来源、创建/更新时间。
   - **需求分支管理**：每个需求必须先新建或选择一条有效的 Git 分支才能开始执行（未关联分支/分支不存在/非 Git 仓库时「开始执行」与定时启动会被拒绝并提示原因）。需求详情页顶部「分支管理」卡片可为每个需求选择 Git 分支、新建分支（指定基准分支，创建后自动关联需求，不切换当前工作区）、合并分支（默认合并到 `git.base_branch`，可选普通合并 `--no-ff` 或快进合并 `--ff-only`；目标分支为当前检出分支时要求工作区干净，否则使用临时 worktree 合并并清理，冲突时中止并返回冲突文件）；**合并门禁**：只有该需求所有关联任务卡均已验收完毕（`done`）并通过人工验证后才允许合并，卡片展示人工验证进度与门禁状态，未通过时合并按钮禁用且接口返回 422 与 blockers。卡片还显示当前工作区分支、领先/落后提交数、是否已合并入默认分支与最近提交；需求列表与详情显示分支标签。关联分支保存在 `requirement.md` 的 `branch` 字段。API：`GET /api/requirements/:id/branches`（含 `mergeReady/mergeBlockers/verifiedCards/totalCards`）、`PUT /api/requirements/:id/branch`（`{ branch: string | null }`）、`POST /api/requirements/:id/branch/create`（`{ name, from? }`）、`POST /api/requirements/:id/branch/merge`（`{ source?, target?, mode?, message? }`）。非 Git 仓库项目会提示无法管理分支且无法开始执行。
7. **任务卡完整状态流转与人工验证**：
   - 状态链：待办 `backlog` → 就绪 `ready` → 已计划 `planned` → 进行中 `in_progress` → 已自检 `verified` → 已评审 `reviewed` → 已合并 `merged` → 验收完毕 `done`。
   - 在看板任务卡抽屉（点击 Kanban 卡片 / DAG 节点 / 任务卡列表均可）中查看状态步骤条与下一步流转按钮，按钮下方会列出尚缺的证据（card check、计划门、verify.json、评审记录、gate 报告等；这些证据仍只认真实记录，不能用看板绕过）。
   - **人工验证**：卡片到达「已自检」后，由人在抽屉填写验证人（及可选备注）点「人工验证通过」，写入 `evidence/<id>/manual.yaml` 的 `verification` 记录（CLI：`gatelane card human-verify <id> --by <name> [--note]`）；卡片流转到 `done`（验收完毕）时必须已有该记录，否则被阻断（`gatelane card move <id> done` 同样校验）。
   - **需求确认开发完毕**：需求进度只把 `done` 计为验收完毕；所有关联任务卡都为 `done` 且都有人工验证记录后，需求详情页「确认开发完毕」按钮才可用，点击后需求才写入 `completed` 并记录 `completedAt`（CLI：`gatelane requirement complete <id>`）。在此之前需求保持「开发中」。
   - 看板 API：`POST /api/projects/:id/cards/:cardId/move`（body `{ target, by?, reason?, force? }`）、`POST /api/projects/:id/cards/:cardId/human-verify`（body `{ by, note? }`）、`POST /api/requirements/:id/complete`；卡片详情 `GET /api/projects/:id/cards/:cardId` 返回 `transitions`（下一步选项、是否已人工验证、缺失原因）。
   - 全部关联任务卡 `merged/done` 后需求自动显示「开发完毕」。
4. 等价的 CLI：`gatelane requirement new/save/ai-optimize/confirm/split/submit-split/import-cards/start/list/show`；其中 `requirement submit-split <id> <file>` 提交拆卡结果，`requirement import-cards <id> --select R1,R2` 只导入被选中的卡片；`gatelane card import <file> --requirement <req-id>` 也可把拆卡结果直接归到需求。
5. 需求文件夹：`.gatelane/requirements/req-NNNN/`（`requirement.md` 当前文档、`original.md` 首次草稿、`split-packet.md` 拆卡指令包、`split-result.md` Agent 拆卡结果、`dag.yaml` 需求 DAG）；任务卡写入目标项目的 `<项目文件夹>/.gatelane/cards/`，frontmatter 带 `requirement: req-NNNN`。
6. **Agent 角色、大模型与 Token 额度**（项目页「Agents」页签）：
   - 工作台级角色配置保存在 `.gatelane/agents/roles.yaml`（不存在时使用内置默认 4 个角色：文档解析 `doc-analyst` / 前端开发 `frontend-dev` / 后端开发 `backend-dev` / 测试 `qa-engineer`）。每个角色包含：类型（`doc-parse` / `frontend` / `backend` / `test` / `custom`）、`skills` 列表、`model`（大模型）、`token_quota`（累计 token 上限，0 = 不限额）、`enabled`。
   - 「Agents」页为**主从布局**：左侧角色列表（名称、类型、ID、模型、Token 用量进度条、分配卡数、活跃 Agent 数，头部可刷新 / 恢复默认 / ＋新增角色）；右侧为选中角色详情：大模型、Token 用量/额度、分配任务卡、运行/调用数、Skills、该角色负责的任务卡，以及只展示该角色 Agent 的「Agent 运行」表格和「调用情况与最近活动」时间线（按 `role_id` / 角色分配 / 负责卡片归属过滤）。在详情右上角可编辑/删除当前角色。
   - **DAG 执行选角色**：任务卡默认「自动」——按卡片类型 / 标题 / write_scope 自动解析角色（docs → 文档解析；integration 或纯测试卡 → 测试；web/前端关键词 → 前端开发；其余 → 后端开发）；也可在需求 DAG 编辑器左侧任务卡列表中手动指定角色（写入卡片 frontmatter `agent_role: <role-id>`），或通过 API `PUT /api/projects/:id/cards/:cardId/agent-role` 设置。角色类型缺少启用角色时回退到首个启用角色。
   - **上报与额度**：`gatelane agent report --card <id> --state <state> [--role <role-id>] [--tokens <本次新增用量>] [--model <覆盖模型>]`（`agent watch <card> --role <id> -- <cmd>` 同样支持）；上报自动写入 runtime 的 `role_id` / `model` / `tokens_used`（累加），当 `tokens_used + 本次 > 角色 token_quota` 时拒绝并返回额度不足；若任务卡归属的需求 DAG 配置了整条 `token_quota`，还会汇总该需求全部任务卡用量校验，超额提示「整条 DAG Token 限额不足」；`gatelane agent list` 与 Agents 详情表格显示角色、模型与 Token 用量。
   - API：`GET/PUT /api/agents/roles`、`GET /api/projects/:id/agent-assignments`、`PUT /api/projects/:id/cards/:cardId/agent-role`（body `{ roleId: string | null }`，null 表示自动）；卡片详情 `GET /api/projects/:id/cards/:cardId` 返回 `agentRole`（解析角色、来源 manual/auto、模型、Skills、额度）。
7. **Skill 管理（项目页「Skills」页签）**：
   - 主从布局：左侧为工作台级 Skill 列表（名称、ID、来源徽章、描述摘要、标签、来源数、更新时间；头部可刷新 / ＋新建 Skill / ✨从需求/任务卡蒸馏），右侧为选中 Skill 的详情与正文预览。
   - **手动编辑**：点「✎ 手动编辑」修改 Skill ID（新建时可留空按名称自动生成）、名称、描述、标签与 Markdown 正文，保存后写入工作台 `.gatelane/skills/<id>/SKILL.md`（YAML frontmatter：`id` / `name` / `description` / `tags` / `source` / `sources` / 创建与更新时间）；可删除 Skill。
   - **AI 编辑补充优化**：点「✨ AI 编辑补充优化」输入补充要求，生成草稿填入编辑器（不直接保存，需人工审阅后保存）；未配置 `workspace.ai.command` 时用内置模板补全缺失章节，配置后调用外部 AI 命令（`{input}` / `{output}` / `{title}` / `{project}` / `{id}` 占位符与 `GATELANE_SKILL_*` 环境变量，输出 SKILL.md），失败返回 422。
   - **从需求/任务卡蒸馏**：点「✨ 从需求/任务卡蒸馏」，弹窗列出当前项目的需求（含预览、状态、关联任务卡）与全部任务卡，可多选来源、填写目标名称与补充要求；生成 Skill 草稿（记录来源 `sources` 与 `source: distilled`）并进入新建编辑器，由人审阅保存。
   - API：`GET/POST /api/skills`、`GET/PUT/DELETE /api/skills/:id`、`POST /api/skills/ai`、`POST /api/skills/distill`、`GET /api/skills/sources?projectId=<项目ID>`。
8. **导出 / 下载 Markdown**：
   - 工作台「项目看板」右上角「⬇ 导出全部（.md）」：下载一个 `gatelane-all-export-YYYYMMDD-HHmm.md`，包含全部项目概览、每个项目的需求原文（含 frontmatter）、任务卡完整 Markdown、需求 DAG 与命名 DAG 编排。
   - 项目页顶部「⬇ 导出本项目 .md」：只导出当前项目的需求、任务卡与 DAG。
   - 单个需求：需求列表每行「⬇ .md」、需求详情顶部「⬇ 下载需求 .md」→ 下载该需求的 `req-NNNN.md`（`requirement.md` 原文件）。
   - 单个任务卡：卡片抽屉（Kanban / DAG 编辑器点击卡片）右上角「⬇ .md」、需求详情任务卡列表「⬇ 下载」→ 下载该卡的 `<id>-<slug>.md` 原文件（含 frontmatter）。
   - 对应接口（均返回 `Content-Type: text/markdown; charset=utf-8` 与 `Content-Disposition: attachment`）：`GET /api/export/all`、`GET /api/projects/:id/export`、`GET /api/requirements/:id/export`、`GET /api/projects/:id/cards/:cardId/export`（兼容 `GET /api/cards/:cardId/export`，默认项目）。
