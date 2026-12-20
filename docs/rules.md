# 规则速查（S / C / D / G / F）

所有规则集中在 `src/core/rules/`，由统一注册表驱动；阈值读 `.gatelane/config.yaml`，不硬编码。门禁规则默认级别可由 `gate.rules.<key>` 覆盖，全局兜底为 `gate.strictness`。

## 规格 S（`gatelane spec check`）

| ID | 级别 | 检查 | 修复 |
| --- | --- | --- | --- |
| S001 | error | 必需章节存在：背景与问题、目标 / 非目标、用户场景与验收标准、边界与错误处理、验证计划 | 按规格模板补齐章节 |
| S002 | error | 「待确认问题」为空或写「无」 | 确认后清空或写「无」 |
| S003 | warn | 必需章节正文过短（< 20 字或仅占位符） | 补充场景、边界与可验证判定 |
| S004 | error | 验收标准至少 1 条，且不含主观词（`spec.vague_words`） | 改为命令 / 数值 / 状态等可观察结果 |
| S005 | error | 目标与非目标均非空 | 在 `### 目标` / `### 非目标` 下补充内容 |

## 任务卡 / DoR C（`gatelane card check`）

| ID | 级别 | 检查 | 适用 |
| --- | --- | --- | --- |
| C001 | error | 必填字段齐全且类型正确：id / title / type / status / risk / size / acceptance / verify_commands / out_of_scope | 全部 |
| C002 | error | AC 数量在 `cards.min_ac`–`cards.max_ac`（默认 1–7） | 全部 |
| C003 | error | 每条 AC 的 text 非空、不含主观词；verify 为 `cmd:<下标>`（不越界）或 `manual`；AC 编号唯一 | 全部 |
| C004 | error | `out_of_scope` 至少 1 条 | 全部 |
| C005 | error | `write_scope` 非空且 `verify_commands` 非空 | feature / bugfix / refactor / integration |
| C006 | error | `depends_on` 中的卡存在、非自身 | 全部 |
| C007 | error | `contract_refs` 指向的规格存在、`status == frozen`、版本一致 | 全部 |
| C008 | error | 正文包含「复现步骤」与「回归测试」 | bugfix |
| C009 | error | 正文包含「行为不变」与「测试保护」 | refactor |
| C010 | error | `reviewer` 非空 | risk = high |
| C011 | error | `write_scope` 为空且 `verify_commands` 不含部署类命令 | spike |
| C012 | warn | `estimated_files > cards.max_changed_files` 或 `size == L` | 实现类 |
| C013 | warn | 计划文件中提到的文件路径都在 `write_scope` 内 | 全部（存在计划时） |
| C014 | warn | 粒度自洽：`size=S` 时 AC ≤ 3 且 `write_scope` 条目 ≤ 3；实现类 `estimated_files` 不超上限 | 全部 |

`card check` 会计算并回写 frontmatter 的 `plan.required`（`plan.mode: first-and-risk` 时契约卡与高风险卡为 true；首卡由 `dispatch` 自动置位），只改这一个字段，注释与正文保持原样。

## DAG D（`gatelane dag check` / `gatelane board` 校验）

| ID | 级别 | 检查 | 修复 |
| --- | --- | --- | --- |
| D001 | error | 无循环依赖（Kahn + DFS 输出环路径） | 调整 depends_on 或抽公共部分 |
| D002 | error | 同层任意两卡 `write_scope` 不冲突（保守策略：字面量 / glob / glob 对 glob / 通配符开头） | 加 depends_on 串行、收窄范围或抽契约 / 集成卡 |
| D003 | error | 共享文件（`gate.shared_files`）不被同层多卡触碰 | 集中到集成卡 |
| D004 | warn | 依赖卡不处于 blocked / rejected | 解除阻塞或调整依赖 |
| D005 | warn | 同层卡数 ≤ `wip.in_progress` | 分批派单 |
| D006 | warn | `write_scope` 未覆盖 `gate.protected_paths` | 人工确认或收窄 |
| D007 | warn | 同波粒度均衡：size 档位差 ≤ `align.max_size_gap`；`estimated_files` 比值 ≤ `align.max_file_ratio`（两张及以上且最小值 ≥ 2 时生效） | 拆大卡、错峰、分批 |
| D008 | warn | 契约注册表中每个路由 / 导出符号 / 错误码 / 事件名只归属一张卡 | 归一到唯一 owner 或合并卡 |

## PR 门禁 G（`gatelane gate pr` / `gatelane gate staged`）

| ID | key | 默认级别 | 判定 | 修复 |
| --- | --- | --- | --- | --- |
| G001 | scope | block | 变更文件 ⊆ `write_scope` ∪ 隐式允许清单（`gate.allowed_extra`） | 还原范围外文件或移到对应卡 / 集成卡 |
| G002 | test_integrity | block | 测试文件被删 / 改名；新增行含 `skip_markers`；新增用例数少于删除数；测试配置文件被改（warn） | 恢复测试、移除 skip、补等价用例 |
| G003 | contract_integrity | block | 非契约卡修改契约路径 / 契约卡范围；`contract_refs` 版本与当前冻结版本不一致；规格为 `changed` | 单开契约卡并重新冻结；更新引用 |
| G004 | evidence | block | `verify.json` 存在且 `passed`、`head_sha === HEAD`（`--skip-verify-check` 可跳过）；每条 AC 有 cmd 通过或 manual 确认 | `gatelane verify` / `gatelane ac confirm` |
| G005 | secrets | block | 新增行命中密钥模式（AKIA…、ghp_…、sk-…、PRIVATE KEY、password/secret/token 字面量）且不在 `secret_allowlist`；报告中只显示掩码 | 移除并轮换密钥 |
| G006 | debug_residue | warn | 非测试源码新增行命中 `gate.debug_patterns`（`console.log(`、`debugger`、`print("DEBUG`） | 删除调试输出 |
| G007 | protected_paths | block | 变更触及 `gate.protected_paths` 且不在隐式允许清单 | `--override G007 --reason ... --by ...` 或走独立变更 |
| G008 | docs_sync | warn | feature / bugfix / refactor 卡未触及 `gate.docs_paths` | 补文档 / CHANGELOG，或 override 说明 |
| G009 | pr_size | warn | 文件数或增删行超 `gate.pr_size` | 拆分 PR / 任务卡 |
| G010 | conflict_markers | block | 新增行包含 `<<<<<<<` / `=======` / `>>>>>>>` 冲突标记 | 解决冲突后再提交 |
| G011 | contract_consistency | warn | 在契约区域之外重新定义契约注册表已声明的同名类型 / 导出 / 路由 | 改为 import 复用契约；确需变更走契约卡 + CCR |

- 严格度：`effectiveLevel = gate.rules[key] ?? 规则默认 ?? gate.strictness`；`advisory` 不影响退出码，`warn` 仅 `--strict` 时阻断，`block` 阻断。
- 豁免：`--override <rule> --reason <text> --by <name>`，写入报告「豁免记录」与 `gate_run` 事件。
- `gate staged` 只运行 G002 / G005 / G006 / G007 / G010。

## AgentFlow F（`gatelane flow check`）

| ID | 级别 | 检查 | 修复 |
| --- | --- | --- | --- |
| F001 | error | 严格 schema：必填 / 类型 / 未知字段拒绝 / `version === 1` / steps 长度 1–20 | 按 15.9.2 修正 |
| F002 | error | `id` 合法且等于文件名；全部模板中 id 唯一 | 改 id 或重命名文件 |
| F003 | error | `entry` 存在于 steps；步骤 id 合法且唯一 | 修正引用 |
| F004 | error | 所有 next / on_pass / on_fail.goto 指向存在的步骤；从 entry 可达；非 terminal 无死路；至少一个可达 terminal | 补边、删孤立步骤 |
| F005 | error | 仅由 `next` / `on_pass` 构成的图无环（回退只允许经 `on_fail.goto`） | 调整顺序或改成 on_fail |
| F006 | error | 每个 `on_fail` 含 `goto` + `max_attempts`（1–3）+ `else`；`else: abort` 仅 `trigger: manual` 允许 | 补重试上界与默认升级 |
| F007 | error | actor×action 矩阵；`require_approval` 仅限 worker 的 run_agent；`outputs` 在枚举内；`expect` 键与 event 匹配 | 按矩阵改写步骤 |
| F008 | error | `prompt` 为 `.gatelane/prompts/` 下相对路径、不含 `..`、文件存在 | 指向已存在模板 |
| F009 | error | 命令白名单（ci 仅 `gatelane verify ${card}`；tool 仅 `gatelane gate pr --card ${card}`）；不得含 shell 元字符与未声明变量；`wait_for.event` 在枚举内 | 改用白名单命令 / 事件 |
| F010 | error | 强制门禁节点齐全：ci verify、tool gate、human wait_for（review_recorded / card_status） | 补齐三类节点 |
| F011 | error | 未排除 high 风险时必须含 `wait_for(review_recorded, expect.verdict=approve)` 与人工计划审批（`require_approval: true` 或 `wait_for(plan_approved)`） | 收窄 `when` 或补审批 / 评审节点 |
| F012 | warn | 建议项：run_agent 未声明 outputs；未声明 timeout_minutes；steps > 12；description 为空 | 建议补齐，不阻断 |

## 退出码

`0` 成功 / 通过 · `1` 校验失败 / 门禁阻断 / 验证失败 · `2` 用法 / 配置 / 环境错误 · `3` 内部错误。
