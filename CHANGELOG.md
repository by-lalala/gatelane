# Changelog

All notable changes to GateLane are documented here. Format follows Keep a Changelog.

## [Unreleased]

### Changed — 单用户简化：移除多人分工字段

- 缺陷修复流程按单用户工作台简化：新建/编辑缺陷不再要求或展示「负责人」「报告人」，关闭缺陷不再要求填写「验收人」；B003 仅校验复现步骤与期望/实际，B005 仅校验关联卡验收/人工验证/verify、分支合并、修复版本与根因分类（`accepted_by` 自动记为 `owner` 并由 `--by` 可选覆盖）。
- 需求列表与需求详情不再展示「负责人」字段；底层 frontmatter 字段保留兼容，历史数据不受影响。

### Added — 项目 Git 仓库地址、账号与密码/令牌凭证及拉取/推送

- **编辑项目信息补充完整 Git 配置**：支持 Git 仓库地址（HTTPS / SSH / 本地路径，保存时自动同步本地 `remote origin`）、Git 账号（`project.git_username`）、密码或个人访问令牌（GitHub / GitLab / Gitee PAT 均可作为密码），以及原有推送账号（提交者签名）与 AGENTS 文档编辑；禁止在 Git 地址中内嵌账号密码并给出引导提示。
- **凭证安全存储**：密码/令牌仅保存在工作台 `.gatelane/runtime/git-credentials.json`（运行时目录，已 gitignore，文件权限 best-effort 0600），不写入项目 `config.yaml`、导出或接口响应，仅返回「已配置 / 更新时间」；可勾选清除已保存凭证。
- **新增 Git 连接测试、拉取、推送**：项目信息弹窗新增「测试连接 / 拉取代码 / 推送代码」按钮，后端新增 `POST /api/projects/:id/git/test|pull|push`：`test` 用 `git ls-remote` 校验地址与凭证（支持仅填令牌时常见用户名回退与多候选重试），`pull` / `push` 使用保存的凭证完成当前分支拉取与推送；SSH 地址使用本机 SSH Key，无需账号密码；错误信息自动脱敏，不回显密码/令牌/URL 凭证；非 Git 仓库时给出 `git init` / `git clone` 修复提示。
- 测试：新增 `tests/unit/git/remoteAuth.test.ts`（URL 脱敏、认证候选、凭证注入与错误清理）与 `tests/integration/project-git.test.ts`（本地 bare 仓库测试连接/推送/拉取、远端同步、非 Git 项目提示），并扩展 `tests/integration/project-info.test.ts` 覆盖账号/凭证存储、不回显、清除与 origin 同步。

### Added — 缺陷修复工作流（独立缺陷单 + 复用执行层）

- **缺陷领域与存储**：新增工作台级 `.gatelane/bugs/bug-0001/bug.md`（`project` 归属项目，全局递增 ID `bug-0001`），状态链 `new → confirmed → analyzing → fixing → verifying → closed` 以及 `rejected / duplicate / wontfix` 与 `reopen`（`duplicate` 不可直接重开）；支持 `severity: S1–S4`、`fix_mode: standard|hotfix`（仅 S1/S2 可 hotfix，跳过 analyzing 但保留分支/回归/verify/gate/人工验证/验收门禁）、可选关联来源需求、DDL 截止时间与根因分类/修复版本/验收人/重开次数等完整 frontmatter；frontmatter 更新走 yaml Document API，保留未知字段与注释、正文逐字节不变，所有写入原子 rename。
- **规则与门禁**：新增缺陷规则域 **B001–B006**（基本信息 / 枚举与 hotfix 限制 / 确认前分诊 / 开始修复前分支+修复卡+复现根因 / 关闭门禁 / 拒绝重复暂不修复原因）；新增 **C015**（bugfix 卡必须通过 `bug` 关联存在的缺陷单、不得同时设置 `requirement`、正文含根因与回归测试）；新增 **G012**（bugfix 卡的 diff 需命中测试文件，或 verify_commands 显式运行回归测试且 verify.json 通过，可按 `gate.rules.bugfix_regression` 降级）；共享 DDL 规范化抽取到 `core/shared/deadline.ts`。
- **执行层复用**：`bug split` 自动生成 `type: bugfix`、`bug: bug-0001` 的修复卡（带入复现步骤/期望实际/根因/修复与回归方案，支持 1–10 张与 write_scope/verify_commands 定制，默认 `pnpm test` 回归命令），写入项目任务卡目录并沿用 C001–C015 校验、任务卡状态链、verify/gate、人工验证与 Agent 角色/Token；`bug branch-create/branch/merge-branch` 复用 git 分支能力并在合并成功后写入 `branch_merged_at` 与 `merge_commit` 作为关闭证据；`submit-verify` 校验关联卡 done + 人工验证 + verify 通过 + C015，`close` 走完整 B005 关闭门禁。
- **CLI / Board API / 导出 / 指标**：新增 `gatelane bug list/show/new/save/confirm/reject/duplicate/wontfix/analyze/split/start/submit-verify/reject-verification/merge-branch/close/reopen/branch/branch-create/ddl/check`（均支持 `--json` 与 0/1/2/3 退出码）；新增 `/api/bugs` 全套路由、`/api/bugs/:id/export` 单缺陷导出与项目/工作台导出附带缺陷记录；新增 15 个 `bug_*` 事件、每日聚合 `bugsCreated/bugsVerified/bugsClosed/bugsReopened`；`/api/workspace` 与 `/api/cockpit` 增加缺陷统计、严重级别/状态分布、DDL 逾期、平均修复周期、重开率与进行中缺陷列表；`templates/bug/bug.md`、`bugfix-plan.md`、`bugfix-review.md` 与 `bugfix-standard` 流程更新。
- **工作台 UI**：项目页新增「缺陷列表」页签（状态/严重级别筛选、搜索、分页、行进度/DDL/分支、刷新、新建缺陷）；新增缺陷新建页与独立缺陷详情页（摘要卡、步骤条、阻塞项与下一步提示、按状态动作条与禁用原因、复现信息/根因与方案/Markdown 编辑、修复任务卡列表搜索分页与卡片编辑、分支管理卡、事件时间线、DDL 行内编辑、hotfix 跳过提示、下载 .md）；任务卡列表支持按缺陷分组与「全部 / 需求卡 / 缺陷卡」筛选、缺陷来源徽章与跳转；驾驶舱新增「缺陷修复」KPI 与面板（严重级别分布、状态分布、DDL 风险、平均修复周期、重开率、进行中缺陷列表）及每日图表的缺陷系列/明细列；全部新页面适配白天/夜晚主题与响应式布局。

### Added — 研发驾驶舱（Mission Control）

- 顶栏「项目管理」左侧新增「驾驶舱」页签并作为默认落地页，展示跨项目聚合的研发遥测总览：
  - **KPI 指标带**：项目数、需求完成率、任务卡完成率、Agent 工作中数量、Token 使用量、DAG 平均进度，附近 14 天趋势迷你曲线。
  - **项目进度**：横向进度条图（各项目任务卡完成率、需求 / Agent / Token 概览与 DAG 冲突提示，点击直达项目）。
  - **需求进度**：环形图按状态分布 + 完成率中心读数，进行中需求进度列表（含状态、验收进度、DDL 截止时间与逾期提示，点击直达需求）。
  - **任务卡进度**：完成率环图 + 10 种状态竖向柱状图。
  - **Agent 运行情况**：环形图按工作中 / 待确认 / 阻塞 / 心跳超时 / 已退出分布 + 活跃 Agent 列表（心跳时间）与槽位占用。
  - **Token 使用情况**：总消耗 / 限额 / 剩余指标 + 近 14 天 Token 趋势面积图 + 各角色消耗与额度进度条。
  - **DAG 进度**：平均进度环图 + 需求专属 DAG 与命名 DAG 列表（卡片完成度、启动方式 / 定时、Token 限额、校验状态、依赖冲突数）。
  - **过往每天执行情况**：近 7 / 14 / 30 天可切换的堆叠柱状 + 事件总量折线组合图（悬停游标与明细提示），30 天活跃热力图，区间累计统计、峰值日，以及可搜索、可分页的每日执行明细表（事件、流转、任务卡完成、需求新/启/完、Agent 上报、Token、门禁、人工验证）。
  - 新增后端 `GET /api/cockpit`（`src/adapters/cockpit/service.ts` + `src/core/metrics/daily.ts` 纯聚合），合并工作台与各项目 `.gatelane/metrics/events.jsonl` 事件流（同文件去重），自动排除重复计数；页面每 5 秒静默刷新并带模块级缓存，切换页签即时展示。
  - 全部图表为自绘 SVG / CSS（零新增依赖），完整适配白天 / 夜晚主题与 2560 / 1280 / 500 等宽度响应式布局。

### Added — 流程闭环审计、统一列表检索分页、需求 DDL（截止时间）与页面框架稳定

- **需求页面手动填写 DDL（截止时间）**：新增需求 frontmatter 字段 `ddl`（`YYYY-MM-DD` 或 `YYYY-MM-DD HH:mm`，服务端严格校验日期时间并在任意状态可编辑）；看板 API `PUT /api/requirements/:id/ddl`、CLI `gatelane requirement ddl <id> --set "<时间>" | --clear`；需求详情摘要卡片内可直接手动填写 / 修改 / 清除并展示剩余天数、今日截止、已逾期提示，需求列表行与面包屑同步展示 DDL 徽章，列表搜索支持按 DDL 匹配。
- **任务卡状态闭环修复**：`blocked` / `rejected` 不再是无出口的死状态，补齐 `blocked/rejected → ready` 的恢复流转（仍需 card check 零 error）；任务卡抽屉新增「异常流转」区域，可填写原因后标记阻塞或驳回，处理完原因再流转回「待办」重新进入流程；修复 `blocked/rejected` 无可用流转时的死路提示。
- **需求开始执行前校验需求专属 DAG**：当需求存在 `dag.yaml` 时，开始执行前会解析并校验（环 / 依赖冲突等），不合法时返回 `REQ_DAG` 错误并阻止启动，保证「编排 → 保存 → 开始执行」闭环。
- **所有主要列表统一搜索 + 分页**：新增共享分页组件（总数 / 页码 / 上一页下一页 / 每页条数 10·20·50）；覆盖工作台项目列表、需求列表（项目内与历史需求）、任务卡列表（按需求分组跨组翻页）、DAG 列表及卡片选择弹窗、Skills 列表及蒸馏来源需求/任务卡列表、Agents 角色列表 / Agent 运行表 / 调用活动时间线、需求详情已导入任务卡 / 进度任务卡 / 拆卡候选卡列表、需求专属 DAG 侧边任务卡列表；所有列表均带对应搜索框。
- **页面框架稳定与风格统一**：工作台顶栏、项目页 TopBar、需求专属 DAG 页统一固定顶栏高度与页签高度（80px / 35px），窄屏统计信息不再换行撑高页签行；项目返回栏固定 42px 单行可横向滚动；项目页快照缓存 + 始终渲染 TopBar，切换页面/页签不再出现页签条消失重绘与高度跳动；全项目 DAG 编辑器打开时高亮所属「DAG 列表」页签；统一各列表工具栏与分页样式、补充 `.btn-danger` 危险按钮样式与白天/夜晚主题适配。

### Added — 白天 / 夜晚主题切换与详情首屏加载优化

- **白天 / 夜晚主题开关**：看板顶栏（工作台顶栏、项目 TopBar、需求专属 DAG 工具栏，覆盖加载 / 错误 / 正常状态）新增主题切换开关（☀ 开关 ☾ + 当前模式文案）；主题保存在 `localStorage`（`gatelane.theme`，`light` / `dark`，默认夜晚），通过 `<html data-theme="light">` 切换整套 CSS 变量与遮罩 / 画布 / Markdown / 弹窗 / DAG 节点与连线标签等浅色覆盖，`index.html` 内联脚本在首帧前应用已保存主题，刷新不闪屏；跨标签页与组件同步更新。
- **项目基础信息卡片即时展示**：前端为项目基础信息（`GET /api/projects/:id/info`）与需求详情 / 分支信息增加内存缓存与在途请求去重（`prefetchProjectInfo` / `prefetchRequirement` / `rememberRequirement`）；工作台总览加载项目列表后即后台预取项目基础信息、项目卡片悬停时补取，进入项目需求列表时信息卡片直接从缓存渲染并在后台静默刷新（无「正在读取项目基础信息…」闪烁）；冷启动无缓存时先渲染带项目名 / 文件夹的结构化骨架卡片，加载完成后平滑替换；编辑保存后同步更新缓存。
- **需求详情 / 顶部摘要即时展示**：需求列表行悬停或点击时预取需求详情与分支信息；进入需求详情页时优先从缓存渲染完整详情，冷启动时先用列表中的需求摘要（标题、状态、分支、验收进度、描述、负责人、项目、时间）立即渲染面包屑、顶部摘要卡片与步骤条，仅在正文区域短暂显示「正在读取需求详情…」，详情返回后自动替换；轮询与操作返回的详情同步写回缓存。

### Added — 需求分支强制与合并门禁

- **每个需求必须先关联有效 Git 分支才能开始执行**：`开始执行` 在未关联分支、分支不存在或项目不是 Git 仓库时禁用并展示原因（`nextHint` 与 `allowedReasons.start` 同步提示）；`requirement start` 与定时 DAG 自动启动共用同一校验并返回 `BRANCH` 错误。
- **合并分支门禁**：仅当该需求所有关联任务卡均已验收完毕（`done`）且通过人工验证（`manual.yaml`）后才允许合并分支；未关联任务卡或存在未验收/未人工验证的任务卡时，合并接口返回 422 与逐项 blockers，不会执行任何 Git 合并操作。
- 分支信息接口新增 `mergeReady`、`mergeBlockers`、`verifiedCards`、`totalCards`；需求详情「分支管理」卡片展示未关联分支提示与合并门禁状态（人工验证进度 `x/y` 与未通过原因），合并按钮在门禁未通过时禁用，合并弹窗显示人工验证进度。
- 测试更新：`tests/integration/branches.test.ts` 覆盖未验证禁止合并 → 验收并人工验证后允许合并；`workspace.test.ts` 与 `requirement-cli.test.ts` 覆盖无分支禁止开始执行、创建分支后允许开始执行（含定时自动启动）。

### Added — 需求详情页顶部摘要卡片

- 需求详情页面包屑下方新增「需求摘要」卡片：展示需求标题、状态徽章、关联分支、任务卡验收进度（`已验收/总数`、完成百分比、进度条以及待办 / 进行中 / 阻塞 / 已验收计数）、需求描述摘要（`preview`），以及所属项目、负责人、需求来源、创建时间与最近更新时间。
- 摘要卡片随页面宽度自适应（桌面 5 列 → ≤1100px 3 列 → ≤760px 2 列 → ≤520px 1 列），新增需求页不展示。

### Added — 需求分支管理（选择分支 / 新建分支 / 合并分支）

- 需求新增可选 `branch` 字段（持久化在 `requirement.md` frontmatter），需求详情页新增「分支管理」卡片：展示需求关联分支、当前工作区分支与未提交提示、相对默认分支的领先/落后数、是否已合并入默认分支、最近提交；需求列表行与详情面包屑同步展示分支标签。
- **选择分支**：下拉选择项目仓库已有分支并关联到需求（`PUT /api/requirements/:id/branch`，body `{ branch: string | null }`，null 清除关联但不删除 Git 分支）；校验分支存在与命名合法。
- **新建分支**：弹窗填写分支名与基准分支（默认 `git.base_branch`，否则当前分支），`git branch <name> <from>` 创建并自动关联需求（不切换当前工作区）（`POST /api/requirements/:id/branch/create`）；拒绝非法名称与已存在分支。
- **合并分支**：弹窗选择目标分支（默认默认分支）与方式（`--no-ff` 普通合并 / `--ff-only` 快进合并），`POST /api/requirements/:id/branch/merge`：目标分支为当前工作区分支时要求工作区干净后原地合并；否则在临时 `git worktree` 中合并并自动清理，不动当前工作区；冲突时中止合并并返回冲突文件列表（422）。
- 新增分支信息接口 `GET /api/requirements/:id/branches`（`isGitRepo` / 当前分支 / 默认分支 / 分支列表与最近提交 / 领先落后 / 已合并状态 / 工作区脏状态）；非 Git 仓库项目返回 `isGitRepo: false` 并拒绝分支写操作；记录 `requirement_branch_set` / `requirement_branch_created` / `requirement_branch_merged` 事件；集成测试 `tests/integration/branches.test.ts` 覆盖真实 git 仓库的选择/新建/提交/合并（含临时 worktree 合并）/冲突与脏工作区拦截/非 Git 项目。

### Added — 项目基础信息卡片（项目需求列表顶部）

- 项目「需求列表」页顶部新增项目信息卡片，位于需求列表上方：展示项目名称、文件夹、项目 ID、是否独立 Git 仓库、需求数/任务卡数、项目简介、Git 地址、推送账号、默认分支 / 当前分支 / 语言，以及 AGENTS 文档（路径、大小、更新时间、摘要与「查看 AGENTS 文档」全文弹窗）。
- 数据来源自动探测并支持配置覆盖：`project.description` 为空时自动从 README.md 提取首段简介；`project.git_url` 为空时自动读取项目自身仓库的 `git remote get-url origin`；`project.push_account` 为空时读取 `git config user.name` / `user.email`；`project.agents_doc` 可指定 AGENTS 文档路径（默认 `AGENTS.md`，拒绝越界路径）；`project.language`、`git.base_branch` 沿用配置。
- 新增接口 `GET /api/projects/:projectId/info`（项目不存在返回 404）；`templates/config.yaml` 增加 `description` / `git_url` / `push_account` / `agents_doc` 可选字段注释；集成测试 `tests/integration/project-info.test.ts` 覆盖 README 提取、配置覆盖、git 仓库检测与 AGENTS 路径越界防护。
- 项目需求列表页布局优化：移除重复的「项目开发需求」标题与计数副标题；状态筛选由标签组改为左侧下拉选择；搜索框与「刷新 / ＋ 新建开发需求」按钮位于同一行并靠右对齐；项目信息卡片新增「✎ 编辑项目信息」弹窗，可编辑项目名称、简介、Git 地址、推送账号、AGENTS 文档路径与内容，通过 `PUT /api/projects/:projectId/info` 使用 YAML Document API 写回 `.gatelane/config.yaml`（保留其他配置与注释），AGENTS 内容变化时原子写入文档文件。

### Changed — 看板 UI 响应式与布局优化

- 看板页面随浏览器宽度自适应（超宽屏 → 桌面 → 平板 → 手机）：超宽屏下项目看板 / 需求列表 / 需求详情居中并限制阅读宽度（1680 / 1180px），卡片目录与汇总磁贴不再被拉得过宽；顶栏、标签页、按钮组、筛选与表单控件可自动换行与收缩。
- 主从布局（Agents / Skills / 任务卡列表）在 ≤1150px 改为上下堆叠（角色/Skill/卡片列表限高滚动，详情占满宽度），Agent 运行表放入横向滚动容器，不再挤压列宽。
- 需求专属 DAG 编辑器在 ≤980px 将画布置顶、任务卡侧栏移到下方，画布占满宽度并保持可用高度；任务卡列表同样上下堆叠；卡片抽屉在窄屏改为全高固定侧滑面板（≤460px / 100vw）。
- 模态框、表单、需求详情、DAG 列表、蒸馏与角色编辑弹窗在 ≤760px / ≤520px 进一步紧凑化（单列表单、较小内边距、按钮均分），修复需求列表在中等宽度下的横向溢出。
- 顶栏页签精简：移除与项目内需求列表重复的顶层「需求」页签（历史需求仍可从项目管理页「查看历史需求 →」进入），「项目看板」更名为「项目管理」，页面标题与返回按钮同步更名。

### Added — Skill 管理（Skills 页签：主从布局 / 手动编辑 / AI 编辑补充优化 / 从需求与任务卡蒸馏）

- **Skills 管理页签**：项目页新增「Skills」页签（工作台级共享），采用主从布局——左侧为 Skill 列表（名称、ID、来源徽章、描述摘要、标签、来源数、更新时间；头部提供刷新 / ＋新建 Skill / ✨从需求/任务卡蒸馏），右侧为选中 Skill 详情：名称、ID、来源（手动创建 / AI 生成 / 需求·任务卡蒸馏）、描述、标签、蒸馏来源、文件路径与时间、正文 Markdown 预览；空状态提供新建与蒸馏入口。
- **手动编辑**：右侧「✎ 手动编辑」进入编辑态（Skill ID、名称、描述、标签、正文 Markdown），「保存 Skill」写入；新建时可留空 ID 按名称自动派生（冲突自动追加 `-2`、`-3`…），重复显式 ID / 非法 ID / 空名称 / 空正文返回 422（`SKILL` 规则）；支持删除 Skill（移除 `.gatelane/skills/<id>/`）。
- **Skill 存储与模型**：工作台级 `.gatelane/skills/<id>/SKILL.md`（YAML frontmatter：`id` / `name` / `description` / `tags` / `source` / `sources` / `created_at` / `updated_at` + Markdown 正文）；纯逻辑在 `core/skills/model.ts`（解析、序列化、校验、slug、预览）与 `core/skills/ai.ts`（提示词、内置优化与蒸馏模板）；适配层 `adapters/skills/`（store / ai / service）。
- **AI 编辑补充优化**：详情或编辑态点「✨ AI 编辑补充优化」，填写补充要求后生成草稿并填入编辑器（`POST /api/skills/ai`），**不会直接覆盖已保存 Skill**，需人工审阅后保存；未配置 `workspace.ai.command` 时使用确定性的内置模板补充（保留原正文、补全「何时使用 / 输入 / 步骤 / 检查清单 / 注意事项」并把补充要求写入 AI 建议章节），配置外部命令后以 `{input}` `{output}` `{title}` `{project}` `{id}` 占位符与 `GATELANE_SKILL_*` 环境变量调用并解析其输出的 SKILL.md（支持 ```markdown 围栏）。
- **从需求 / 任务卡蒸馏 Skill**：「✨ 从需求/任务卡蒸馏」弹窗读取当前项目的需求（含预览、状态、关联任务卡）与全部任务卡（类型/规模/风险/状态/所属需求），可多选需求文档与任务卡、填写目标名称与补充要求；`POST /api/skills/distill` 汇总来源内容调用 AI（内置模板会提炼需求要点、任务卡写入范围/验收标准/验证命令/不做清单，生成含来源清单、步骤与检查清单的草稿；外部命令可产出更精细结果），返回建议 ID（自动避让冲突）与来源列表，草稿进入新建编辑器由人工审阅保存（记录 `source: distilled` 与 `sources`）。
- **Skill API**：`GET/POST /api/skills`、`GET/PUT/DELETE /api/skills/:id`、`POST /api/skills/ai`、`POST /api/skills/distill`、`GET /api/skills/sources?projectId=<id>`（当前项目的需求与任务卡来源列表）。

### Added — Agents 主从布局 + 需求 DAG 启动方式与整条 Token 限额

- **Agents 页主从布局**：左侧为 Agent 角色列表（名称、类型、ID、模型、Token 用量进度条、分配卡数、活跃 Agent 数，头部支持刷新 / 恢复默认 / 新增角色），右侧为选中角色的详情：大模型、Token 用量/额度、分配任务卡数、运行/调用数、Skills、该角色负责的任务卡标签；原全局「Agent 运行」表格移入详情并只展示该角色下 Agent（`roleId` 或按卡片解析归属），原「最近活动时间线」移入详情成为「调用情况与最近活动」，按角色过滤（`agent_activity` 的 `role_id`、`card_role_set` 的 from/to、以及该角色负责任务卡的流转/验证/门禁事件，最多 40 条）。
- **需求 DAG 启动方式（手动 / 定时）**：需求专属 DAG 新增 `start_mode`（`manual` 手动启动 / `scheduled` 定时启动，默认 `manual`）、`schedule` 定时表达式与 `token_quota` 整条 DAG Token 限额，保存在 `.gatelane/requirements/<id>/dag.yaml`；纯规则位于 `core/requirement/schedule.ts`（`parseDagSchedule` / `nextScheduleRunAt` / `validateDagSettings`），支持 `every 30m`（1–10080 分钟）、`every 2h`（1–168 小时）、`daily 09:00`（每天，+08:00）、`once 2026-12-21 09:00`（指定时间一次，+08:00，必须晚于当前时间）；非法启动方式 / 表达式 / 负额度保存返回 422（`SCHEDULE` / `QUOTA`）。
- **定时自动启动**：定时状态存 `.gatelane/runtime/dag-schedules/<reqId>.json`（`anchorAt` / `nextRunAt` / `lastRunAt` / `lastStatus: started|failed|skipped` / `lastError`）；看板服务新增定时器（`createBoardServer({ scheduleTickMs })`，默认 30s，0 关闭），到期时通过单写队列调用与手动「开始执行」同源的 `svcStartRequirement`；仅当需求处于「任务拆分」阶段才真正启动（成功 → `lastStatus=started`、`nextRunAt=null`），否则记为 `skipped` 并按周期推进下次时间；启动失败记录 `lastError`，循环表达式按周期重试、`once` 不再重试。`GET /api/requirements/:id/dag` 新增 `dag.startMode/schedule/tokenQuota`、`scheduleState` 与 `tokenUsage { used, quota, remaining }`。
- **整条 DAG Token 限额校验**：`tokenQuota > 0` 时，`agent report` / `agent watch`（`svcReportAgent`）在角色额度校验之外，额外汇总同一需求下所有任务卡 runtime 的 `tokens_used`，若 `已用 + 本次 > tokenQuota` 则拒绝上报并提示「整条 DAG Token 限额不足」；超额时不写入 runtime。
- **需求 DAG 编辑器设置 UI**：编辑器顶部新增设置摘要条（启动方式徽章、定时表达式及可读说明、整条 DAG Token 用量 / 限额与进度条、下次定时启动与上次执行状态）与「⚙ 启动与限额」弹窗（手动/定时单选、表达式输入与解析提示、整条 Token 限额输入）；设置与卡片/连线一起纳入「有未保存改动」判定，保存/放弃一并生效。

### Added — 多项目工作台与开发需求流程（操作逻辑 + UI 优化）

- **工作台**：`.gatelane/workspace.yaml`（`projects_root` / `projects` / `ai.command`）；项目按文件夹分组发现（每个含 `.gatelane/` 的项目文件夹是一个项目，ID 默认取文件夹名）。看板服务新增工作台/项目/需求 API，保留原单项目接口兼容。
- **项目看板页签**：展示项目总数、每个项目文件夹的任务卡数量、完成情况（进度条 + 状态分段 + 各状态计数）、运行情况（工作中 Agent / 槽位 / WIP / 失联与阻塞 / Agent 步骤列表 / DAG 问题）、需求统计与最近活动；点击进入项目详情（Kanban / Agents / DAG 编辑器）。
- **历史需求页签**：状态流 草稿 → AI 优化（待人工审阅）→ 已确认 → 任务拆分 → 开发中 → 开发完毕；支持按状态筛选、搜索；新建开发需求页面支持 Markdown 编辑/预览、上传 `.md` 文件、保存草稿或保存并发送 AI 优化。
- **需求全流程**：AI 优化（内置模板增强离线可用；可配置 `workspace.ai.command` 接入外部 AI 命令，支持 `{input}` `{output}` 等占位符）、人工审阅修改后确认、提交 Agent 拆卡生成 `split-packet.md`、导入拆卡结果（C001–C014 校验）、面向需求的卡片 Markdown 编辑（`PUT /api/projects/:id/cards/:cardId`，锁定卡 403、校验失败 422）、按项目编辑 DAG、开始执行（校验卡片与 DAG，backlog→ready，需求进入开发中）、全部关联卡 merged/done 后自动「开发完毕」。
- **CLI**：新增 `gatelane requirement list/show/new/save/ai-optimize/confirm/split/import-cards/start`；`gatelane card import --requirement <id>` 给导入卡片打上需求归属。
- 卡片模型新增可选 `requirement` 字段；快照卡片带 `requirement`；新增事件 `card_edited`、`requirement_created/ai_done/ai_failed/confirmed/split/cards_imported/started`。
- **Agent 角色配置 + 任务卡角色分配 + 大模型 / Token 额度**：新增工作台级 Agent 角色（`.gatelane/agents/roles.yaml`，内置默认 4 个角色：文档解析 `doc-analyst` / 前端开发 `frontend-dev` / 后端开发 `backend-dev` / 测试 `qa-engineer`）；每个角色可配置角色类型（文档解析/前端开发/后端开发/测试/自定义）、Skills 列表、对应大模型与 Token 额度（`token_quota`，0 为不限额）。任务卡可通过 frontmatter `agent_role` 手动指定角色，默认按卡片类型 / 标题 / write_scope 自动解析（`core/agents/roles.ts` 纯规则，前后端共用）；DAG 编辑器左侧任务卡列表与「Agents → 任务卡角色分配」可切换「自动 / 手动角色」。Agent 上报（`gatelane agent report --role <id> --tokens <n> [--model]`、`agent watch --role`）自动解析或覆盖角色，写入 runtime 的 `role_id` / `model` / `tokens_used`（累加），并在超出角色 Token 额度时拒绝上报（422 / CLI 非 0）；`agent list` 与快照 Agent 行展示角色、模型、Token 用量。新增 API：`GET/PUT /api/agents/roles`、`GET /api/projects/:id/agent-assignments`、`PUT /api/projects/:id/cards/:cardId/agent-role`；卡片详情返回 `agentRole` 解析信息。「Agents」页重做：运行表格新增角色/模型/Token 列，新增角色卡片（用量进度条、分配卡数、活跃 Agent、编辑/删除/新增/恢复默认角色弹窗）、时间线支持 `card_role_set` / 角色与 token 事件；任务卡角色分配在需求 DAG 编辑器左侧任务卡列表及 `PUT /api/projects/:id/cards/:cardId/agent-role` 中完成（Agents 页不展示任务卡分配表）。
- **项目「任务卡列表」视图（替代原 Kanban 看板）**：左侧按需求文件夹分组列出当前项目全部任务卡（`requirement` 归属到对应需求文件夹，未归属卡片单独成组；需求文件夹显示名称/状态/卡片数并可跳转需求详情；支持折叠、搜索、按状态筛选）；点击任务卡在右侧直接展示卡片详情（复用卡片抽屉：完整状态流转、人工验证、AC、证据、正文、下载）；右侧详情顶部新增「✎ 编辑任务卡」按钮（仅 backlog/ready/planned 可编辑，弹出 Markdown 编辑器并执行 C001–C014 校验，保存后刷新列表与详情）。卡片详情 API 新增 `raw` 与 `fileName` 字段；顶栏页签由「任务卡看板」更名为「任务卡列表」。
- **任务卡完整状态流转 + 人工验证门禁 + 需求确认开发完毕**：卡片状态链 待办 `backlog` → 就绪 `ready` → 已计划 `planned` → 进行中 `in_progress` → 已自检 `verified` → 已评审 `reviewed` → 已合并 `merged` → 验收完毕 `done`；新增卡片级人工验证记录（`evidence/<id>/manual.yaml` 的 `verification: { verified_by, verified_at, note }`，CLI `gatelane card human-verify <id> --by <name>` 或看板 API `POST /api/projects/:id/cards/:cardId/human-verify`），`done`（验收完毕）迁移必须同时满足 `merged` 且有人工验证记录；`card move` 逻辑抽到共享适配层 `adapters/card/service.ts`（CLI 与看板 API `POST /api/projects/:id/cards/:cardId/move` 同源），卡详情 API 返回 `transitions`（可流转目标/阻断原因/人工验证状态），卡片抽屉新增完整状态步骤条、人工验证表单与流转按钮；需求进度仅把 `done` 计为验收完毕（`merged` 仍待验收），需求不再自动派生完成，必须满足「所有关联任务卡均为 done 且均有人工验证记录」后由人点击「确认开发完毕」（`POST /api/requirements/:id/complete` / `gatelane requirement complete <id>`）才进入 `completed` 并记录 `completedAt` 与 `requirement_completed` 事件；工作台「已完成/验收完毕」计数仅统计 `done`。
- **Markdown 导出 / 下载**：新增「导出全部（.md）」（工作台看板右上角，`GET /api/export/all`，下载 `gatelane-all-export-YYYYMMDD-HHmm.md`，单文件包含全部项目概览 + 需求原文 + 任务卡完整 Markdown + 需求 DAG + 命名 DAG）、「导出本项目 .md」（项目页顶部，`GET /api/projects/:id/export`）、单个需求下载（需求列表行 / 需求详情，`GET /api/requirements/:id/export`，返回 `req-NNNN.md` 原文件）、单个任务卡下载（卡片抽屉 / 需求详情任务卡列表，`GET /api/projects/:id/cards/:cardId/export` 与兼容 `GET /api/cards/:cardId/export`，返回 `<id>-<slug>.md` 原文件）；下载响应带 `Content-Disposition: attachment` 与 UTF-8 文件名，渲染逻辑纯函数（`core/export/markdown.ts`，自动加长代码围栏避免内容穿围栏）。
- **需求专属 DAG 编辑器**：需求详情「编辑 DAG（打开本需求的 DAG）」跳转到该需求自己的 DAG 页面：默认把关联任务卡按依赖顺序首尾相连为「开始 → 任务卡… → 结束」链（固定开始/结束节点）；左侧为当前需求任务卡列表，支持拖拽到画布（自动串入结束前）、点击卡片显示现有卡片内容抽屉；点击任务卡间连线在左侧设置上级失败策略（`stop` 就此停止 / `retry` 重试上级任务 / `continue` 继续执行下级任务）；支持连线增删、节点拖动布局自动保存、实时草稿校验与保存前校验（结构 + `buildDag` D001 等规则，成环 422）；存储 `.gatelane/requirements/<id>/dag.yaml` 与 `.gatelane/generated/board/req-dag-layouts/<id>.yaml`；新增 API `GET/PUT /api/requirements/:id/dag`、`POST /api/requirements/:id/dag/validate`、`GET/PUT /api/requirements/:id/dag/layout`。
- **项目内导航重排 + 命名 DAG 列表**：点击项目卡片默认进入「需求列表」（可按项目筛选、新建需求，点需求进入详情查看/审核任务卡列表）；第二个页签为「DAG 列表」，支持「新建 DAG」（命名、描述、勾选参与任务卡）、进入 DAG 编辑器编排依赖与布局、编辑器内「管理卡片」增删成员、删除 DAG；命名 DAG 存于 `<项目>/.gatelane/dags/dag-NNNN.yaml`（成员 cards + deps，仅影响本 DAG，不回写任务卡 frontmatter），前后端共用 `buildDag` 校验（成环/冲突/未知依赖 422），布局存于 `.gatelane/generated/board/dag-layouts/`；保留「任务卡看板」「Agents」页签及「全项目 DAG 编辑器」。新增 API：`GET/POST /api/projects/:id/dags`、`GET/PUT/DELETE /api/projects/:id/dags/:dagId`、`POST .../validate`、`GET/PUT .../layout`。
- **拆卡结果直接勾选导入**：Agent 拆卡结果写入 `.gatelane/requirements/<id>/split-result.md`（CLI `gatelane requirement submit-split <id> <file>` / `PUT /api/requirements/:id/split-result`），需求页自动解析并列出候选任务卡（含 C001–C014 校验与 ID 冲突提示），支持逐张「编辑」候选卡后保存重校验、复选框选择（有问题的卡默认不勾选）、「全选/全不选」、一键「导入所选任务卡」（`POST /api/requirements/:id/import-cards { selected: [...] }` 或 `gatelane requirement import-cards <id> --select R1,R2`）；无需复制粘贴。

### Added — M0 脚手架与基线 (T1–T3)

- pnpm + TypeScript(ESM) 工程、tsup 构建 `dist/cli.js`、vitest 测试；`src/shared` 错误/退出码/日志/slug/ID；`adapters/fs`（原子写、frontmatter 保留注释与正文、POSIX glob 归一化与保守冲突判定、events.jsonl）；`adapters/git`。
- 契约层：数据模型、zod 配置 schema（附录 A 默认值）、规则注册表与文本检查。
- `gatelane init`：`.gatelane/` 全套目录、config、Prompt、Flow 模板、AGENTS.md 摘要块（幂等）、`.gitignore` 追加；`--with-hooks` / `--with-action`。

### Added — M1 规格 / 任务卡 / DAG (T4–T6, T8)

- `spec new/check/approve/revise/show` 与 S001–S005。
- `card new/check/import/list/show/id-from-branch` 与 C001–C014；`plan.required` 回写；多卡 Markdown 导入。
- `dag build/show/check`：Kahn 拓扑 + DFS 环路径、分层、关键路径（确定性并列规则）、四类保守冲突比较、共享文件、D001–D008；text/md/mermaid/dot 渲染。
- `examples/order-service` 夹具：1 冻结规格 + 6 张卡 + 零依赖 Node 工程 + `check-fixture.mjs`。

### Added — M2 自证与门禁 (T9, T10, T12)

- `verify`（命令退出码/耗时/尾部输出/HEAD 绑定/超时）、`ac confirm`（manual.yaml upsert）。
- `gate pr` / `gate staged`：G001–G011、渐进严格度、`--strict`、`--skip-verify-check`、`--override` 留痕、密钥掩码、Markdown + JSON 报告。
- `status` 终端看板与最近 7 天 Gate 统计。

### Added — M3 计划门 / 派单 / 状态机 / 归档 (T11, T13)

- `plan show/approve`、`review record`、`card move` 全状态机校验、`archive --done`（arch-NNNN、SUMMARY.md、幂等）。
- `next` / `dispatch`：就绪、WIP、Agent 槽位、计划门、同波冲突复检、worktree 复用/脏目录保护、八节派单包、`first-and-risk` 首卡 plan.required、`--force` 留痕。

### Added — M4 本地看板与 DAG 手动编排 (T14, T15, T7)

- `agent report/list/watch` 与心跳/TTL/槽位；`agent watch` 原样返回子进程退出码。
- `gatelane board`：`/api/snapshot`、`/api/stream`（SSE）、`/api/cards/:id`、`/api/dag/validate`、`PUT /api/dag`（乐观锁 409、锁定卡 403、候选图 422、单队列写、事件 `dag_edited`）、`PUT/GET /api/dag/layout`、Host/Origin/自定义头校验、无 CORS、端口 +10 重试、board.lock 复用。
- `web/`：Vite + React 18 + `@xyflow/react` 三视图（Kanban / Agents / DAG 编辑器）+ 卡片抽屉；构建到 `dist/board-web/`。

### Added — M5 自动化与闭环 (T16–T19)

- `hooks install`（pre-commit `gate staged`、pre-push `gate pr`，幂等并保留既有 hook）、`ci init`（GitHub Actions 模板）、`prompts sync`。
- `metrics`（5.13 口径、N 标注、snapshot.md）、`retro`（复盘草稿 + `--draft-rules` 不改 AGENTS.md）。
- AgentFlow：`flow list/check/start/status/advance/abort`，F001–F012 静态校验、运行态 `runtime/flows/<card>.json`、`flow_step` 事件、wait_for 事件对齐、`on_fail` 有界重试与升级；看板卡片抽屉与 Agents 面板展示 flow 进度。
- `examples/order-service/demo.sh`（Node 驱动剧本，兼容 Windows Git Bash）与 `tests/e2e`。

### Added — M6 发布与宿主适配 (T20–T22)

- README、LICENSE（MIT）、CHANGELOG、docs（quickstart / architecture / rules）。
- `packages/dsh-gatelane`：dsh 宿主薄适配（工具封装、生命周期映射、槽位守卫、看板 URL 解析）。
- `packages/trae-mcp` + `examples/skills/gatelane/SKILL.md`：TRAE 只读 MCP 工具（status / next / gate report / board url）与 Skill 壳。
