# 拆卡指令包 · 优化gatelane操作逻辑需求（req-0002）

> 把本文件交给 Agent（例如 TRAE），要求其按下方约束输出可直接导入的多卡 Markdown；由人工审阅修改后再导入。

## 需求信息

- 需求 ID：req-0002
- 需求标题：优化gatelane操作逻辑需求
- 目标项目：gatelane（gatelane）
- 项目文件夹：gatelane
- 需求文档：.gatelane/requirements/req-0002/requirement.md

## 需求文档（已确认）

# 优化gatelane操作逻辑需求

> AI 优化补充（内置模板增强）：请人工审阅、修改并确认后再提交拆卡。

## 背景与问题

- 希望合理布局，操作清晰，并且新增切换页面光明和黑暗主题的按钮（请补充：当前痛点、发生频率、影响范围，以及不做这件事的代价）
- 目标项目：gatelane

## 目标

- 完成「优化gatelane操作逻辑需求」并通过下方验收标准

## 非目标

- 与「优化gatelane操作逻辑需求」没有直接关系的功能扩展
- 不在本次目标项目中的其他模块改造
- （请确认：明确不做的事项）

## 功能范围（用户故事）

- 作为目标用户，我希望能够：优化gatelane操作逻辑需求（请改写为「作为…我希望…以便…」）

## 验收标准

- Given 前置条件（请补充） When 优化gatelane操作逻辑需求 Then 结果可被观察和验证（请细化为可判定描述）
- Given 输入缺失或非法 When 用户提交 Then 返回明确错误提示且不破坏已有数据

## 边界与异常

- 空输入 / 超长内容 / 非法格式：给出明确提示，不写入脏数据
- 无权限或未登录：拒绝操作并提示所需角色
- 重复提交 / 并发操作：保持幂等或给出冲突提示
- 依赖服务失败或超时：失败可恢复，保留原有数据

## 待确认问题

- 目标项目「gatelane」的现状、接口与数据约束是否已确认？
- 「优化gatelane操作逻辑需求」的验收标准是否全部可判定、无主观词？
- 是否需要兼容旧数据或旧接口？是否有限期要求？

## 拆卡约束

# Prompt · 拆卡（split-cards）

你是一名 Tech Lead。输入是**冻结后的规格**（`.gatelane/specs/<id>.md`）；输出是 `gatelane card import` 可直接解析的多卡 Markdown。

## 硬性约束（必须遵守）

- 先只读规格，不修改规格与代码。
- **契约卡先行**：第一张必须是 `type: contract` 的卡（接口/类型/共享列定义/错误码/路由/导出符号清单），放在 L1。
- **垂直切片**：每卡一个可独立合并的垂直切片（接口 + 实现 + 测试），不得按「先数据库、再接口、再前端」横切。
- 每卡单一目的、AC 1–7 条且可判定、每条绑定 `verify: "cmd:<下标>"` 或 `"manual"`。
- 必须给出 `write_scope`（允许修改的文件/glob）、`depends_on`、`out_of_scope`（至少 1 条）、`contract_refs`、`risk`、`size`、`estimated_files`。
- 同波（同层）并行卡的 `write_scope` 不得相交；共享文件（路由总表、package.json、CHANGELOG.md）归契约卡或最后的集成卡。
- `risk: high` 的卡必须填写 `reviewer`。
- 无依据内容标「待确认」。
- 每张卡 `status: backlog`。

## 输出格式（每张卡重复此块）

---
id: T1
title: 契约：导出接口、列定义与错误码
type: contract
status: backlog
risk: medium
size: S
depends_on: []
write_scope:
  - src/types/orderExport.ts
  - src/features/order-export/columns.ts
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: <可判定的验收标准>
    verify: "manual"
verify_commands: []
estimated_files: 2
out_of_scope:
  - 不实现导出逻辑
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景
<...>

## 边界与失败路径
<...>

---

输出末尾必须附：

## 依赖分层
- Wave 1: T1
- Wave 2: T2, T3 ...

## 并行分组建议
- ...

## 需求覆盖矩阵（规格条目 → 卡 ID）
| 规格条目 | 卡 ID |
| --- | --- |
| ... | ... |

写完后先执行 `gatelane card import <file> --dry-run`，再由人审后执行 `gatelane card import <file>` 与 `gatelane dag check`。

## 输出与导入方式

- 输出：多卡 Markdown，每张卡以 `---` frontmatter 开头，且 frontmatter 必须包含 `requirement: req-0002`。
- 方式 A（推荐）：打开 GateLane 看板 →「需求」→ 本需求 → 导入拆卡结果（粘贴或上传 .md），导入前可逐张审核编辑。
- 方式 B：把拆卡结果保存为文件后执行 `gatelane requirement import-cards req-0002 <file.md>`。
- 卡片文件将写入：gatelane/.gatelane/cards/<id>-<slug>.md
- 导入后：在看板里审阅/编辑任务卡 → 编辑 DAG → 点击「开始执行」。
