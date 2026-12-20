---
name: gatelane
description: 按 GateLane 流程（规格 → 任务卡 → DAG → 派单 → 验证 → 门禁 → 评审 → 归档）开发；当用户要求按 gatelane 流程开发、或询问当前卡状态 / 下一步派单 / 门禁结果时使用。
---

# gatelane 开发流程技能

当用户要求按 gatelane 流程开发时，严格按下面四步执行；所有状态与规则只通过 `gatelane` 命令读写，不自行编造。

## 1. 规格阶段

- 用 `.gatelane/prompts/spec-clarify.md` 先提问、再补全规格草案（不确定处标「待确认」，不改代码）。
- 提示用户执行 `gatelane spec check <id>` 与 `gatelane spec approve <id> --by <name>`；**不要绕过人工确认**，不替用户签字。

## 2. 拆卡阶段

- 用 `.gatelane/prompts/split-cards.md` 输出 `gatelane card import` 兼容的多卡 Markdown（契约卡先行、垂直切片、覆盖矩阵）。
- 先 `gatelane card import <file> --dry-run`，人审后再 `gatelane card import <file>`，然后 `gatelane dag check` / `gatelane dag show`。

## 3. 执行阶段

- 只按 `gatelane dispatch <id>` 生成的派单包（`.gatelane/generated/dispatch/<id>.md`）与任务卡工作；**不得修改 `write_scope` 之外的文件**。
- 每个阶段切换调用 `gatelane agent report --card <id> --state <state> --step "<当前动作>"`，让看板看得到在做什么（或用 `gatelane agent watch` 包装启动）。
- 先写失败测试再实现；需要改契约、范围外文件或新增依赖时停下汇报。

## 4. 收尾阶段

- 提交后执行 `gatelane verify <id>` → `gatelane gate pr --card <id>`；manual AC 提醒用户 `gatelane ac confirm <id> <AC> --by <name>`。
- **门禁未通过不得声称完成**；豁免必须由人执行 `--override <rule> --reason ... --by ...`。

## 需求流程（工作台看板「需求」页签 / CLI）

当用户要新建或推进「开发需求」时，按状态机执行（状态：草稿 → AI 优化 → 已确认 → 任务拆分 → 开发中 → 开发完毕）：

1. **草稿**：需求文档支持 Markdown 编写或上传 `.md` 文件；`gatelane requirement new --title "..." --project <项目ID> --file draft.md`，或 `save` 保存修改。
2. **AI 优化**：`gatelane requirement ai-optimize <id>`（未配置 `workspace.ai.command` 时用内置模板增强，离线可审阅；配置后可用外部 AI 命令）。AI 补充后**必须人工审阅修改确认**，不得替用户确认；确认命令 `gatelane requirement confirm <id> --by <name> --file human.md`。
3. **任务拆分**：确认后才能 `gatelane requirement split <id>` 生成拆卡指令包（`.gatelane/requirements/<id>/split-packet.md`）。Agent 按拆卡约束生成多卡 Markdown（每张卡 frontmatter 含 `requirement: <id>`，**不要照抄指令包里的示例骨架 ID（如 T1），必须避开目标项目已有卡 ID**），并直接写入 `.gatelane/requirements/<id>/split-result.md`（或执行 `gatelane requirement submit-split <id> <file>`）；看板需求页会自动列出候选任务卡，由人勾选/编辑后一键导入（无需复制粘贴），命令行等价操作：`gatelane requirement import-cards <id> --select <卡ID,...>` 或 `gatelane card import <file> --requirement <id>`。
4. **编排 DAG 并开始执行**：需求页「编辑 DAG（打开本需求的 DAG）」进入需求专属 DAG（默认按依赖顺序首尾相连为 开始 → 任务卡… → 结束；左侧任务卡列表可拖拽入画布；点击任务卡看内容；点击任务卡间连线设置上级失败策略 `on_failure`: `stop` 就此停止 / `retry` 重试上级任务 / `continue` 继续执行下级任务；顶部摘要条与「⚙ 启动与限额」弹窗可设置启动方式 `start_mode`: `manual` 手动启动 / `scheduled` 定时启动、定时表达式 `schedule`（`every 30m` / `every 2h` / `daily 09:00` / `once YYYY-MM-DD HH:MM`，+08:00）与整条 DAG Token 限额 `token_quota`（0 = 不限额）；存于 `.gatelane/requirements/<id>/dag.yaml`，定时状态在 `.gatelane/runtime/dag-schedules/<id>.json`，看板服务运行期间自动触发到期定时启动，API `GET/PUT /api/requirements/<id>/dag`（含 `scheduleState` / `tokenUsage`）、`POST .../dag/validate`、`GET/PUT .../dag/layout`）；项目全量依赖仍可在项目「DAG 列表」或用 `PUT /api/projects/<project>/dag` 调整。审阅/修改任务卡后 `gatelane requirement start <id>`：校验卡片与 DAG，通过后 backlog 卡置为 ready，需求进入「开发中」。
5. **卡片状态流转与验收**：每张卡的完整状态链为 待办 `backlog` → 就绪 `ready` → 已计划 `planned` → 进行中 `in_progress` → 已自检 `verified` → 已评审 `reviewed` → 已合并 `merged` → 验收完毕 `done`。按上方执行阶段用 `gatelane next` / `dispatch` 推进；卡片流转使用 `gatelane card move <id> <status>`（不可跳过校验/证据/门禁）。**每张卡必须由人验证通过后才能验收完毕**：卡片到达 `verified` 后执行 `gatelane card human-verify <id> --by <name> [--note]`（看板卡片抽屉同功能），写入 `evidence/<id>/manual.yaml` 的 `verification`；`card move <id> done` 会强制检查该人工验证记录。需求进度只把 `done` 计为验收完毕，**所有关联任务卡都验收完毕且人工验证通过后**，再由人执行 `gatelane requirement complete <id>`（看板需求详情「确认开发完毕」）需求才进入「开发完毕」；在此之前需求保持「开发中」。

多项目以文件夹分组：工作台根 `.gatelane/workspace.yaml` 的 `projects_root` 下每个含 `.gatelane/` 的文件夹是一个项目（项目 ID 默认取文件夹名）；历史需求存放在 `.gatelane/requirements/req-NNNN/`。导出/下载：看板提供 Markdown 下载（`GET /api/export/all` 全量、`GET /api/projects/<项目>/export` 单项目、`GET /api/requirements/<id>/export` 单需求、`GET /api/projects/<项目>/cards/<卡ID>/export` 单任务卡），均带 `Content-Disposition: attachment`。Agent 角色：工作台 `.gatelane/agents/roles.yaml` 定义角色（默认 文档解析/前端开发/后端开发/测试，含 skills、model、token_quota）；任务卡按 `agent_role` frontmatter 手动指定或自动解析；上报用 `gatelane agent report --card <id> --state <s> --role <role-id> --tokens <n>`（超角色 token 额度或所属需求 DAG 的整条 token 限额都会被拒绝），看板「Agents」页为主从布局（左侧角色列表、右侧角色详情，含该角色的 Agent 运行表与调用情况/活动时间线），可配置角色；任务卡角色在需求 DAG 编辑器左侧任务卡列表或 `PUT /api/projects/<项目>/cards/<卡ID>/agent-role` 分配。项目的「任务卡列表」页签左侧按需求文件夹分组列出全部任务卡，点击卡片在右侧查看详情/状态流转/人工验证，并可点「编辑任务卡」单独编辑（`GET /api/projects/<项目>/cards/<卡ID>` 返回含 `raw`/`fileName` 与 `transitions`）。看板里点击项目后先进入该项目的「需求列表」（点需求看任务卡列表），第二个页签是「DAG 列表」：可新建命名 DAG 并从中编排选中的任务卡（`GET/POST /api/projects/<项目>/dags`、`PUT/DELETE /api/projects/<项目>/dags/dag-NNNN`，文件在 `<项目>/.gatelane/dags/`，只影响该 DAG 编排不回写卡片）。Skill 管理：项目页「Skills」页签（左侧 Skill 列表、右侧详情）支持手动编辑、AI 编辑补充优化（生成草稿不直接覆盖）与从当前项目的需求/任务卡蒸馏 Skill；Skill 存于工作台 `.gatelane/skills/<id>/SKILL.md`，API `GET/POST /api/skills`、`GET/PUT/DELETE /api/skills/<id>`、`POST /api/skills/ai`、`POST /api/skills/distill`、`GET /api/skills/sources?projectId=<项目>`。

## 禁止事项

- 跳过 gate、修改 `.gatelane/specs/`、伪造 `verify.json` 或证据。
- 删除或跳过测试（`.skip` / `.only`）。
- 在看板里改状态、审批、评审或合并（看板只做观察与依赖边编排）。

## 可用的只读 MCP 工具（TRAE）

| 工具 | 用途 |
| --- | --- |
| `gatelane_status` | 查看卡分组、WIP、阻塞、最近 Gate 统计 |
| `gatelane_next` | 推荐下一张可派单的卡 |
| `gatelane_gate_report` | 读取某张卡最近一次 gate 报告摘要（参数 `card`） |
| `gatelane_board_url` | 获取本地看板 URL（必要时提示用户运行 `gatelane board` 并用浏览器打开） |

手动的 DAG 编辑、看板与 Agents 实时面板请打开 `gatelane_board_url` 返回的本地看板页面操作。
