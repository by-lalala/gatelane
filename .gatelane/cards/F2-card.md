---
id: F2
title: 实现缺陷存储、服务编排、修复卡生成与分支合并记录
type: feature
status: backlog
risk: medium
size: M
depends_on: [ F1 ]
write_scope:
  - src/adapters/bug/**
  - src/adapters/workspace.ts
  - src/adapters/requirement/service.ts
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "缺陷 create 至 close 的状态流与门禁校验通过集成测试"
    verify: "cmd:1"
  - id: AC2
    text: "bug split 生成的修复卡带 bug 字段并通过 C008 与 C015 校验"
    verify: "cmd:1"
  - id: AC3
    text: "分支合并成功后缺陷 frontmatter 写入 branch_merged_at 与 merge_commit"
    verify: "cmd:1"
verify_commands:
  - "pnpm typecheck"
  - "pnpm vitest run tests/integration/bug.test.ts"
estimated_files: 6
out_of_scope:
  - "不新增 CLI 命令"
  - "不实现工作台前端页面"
reviewer: null
requirement: req-0003
---

## 目标与背景

在 adapters 层实现缺陷工作台级存储、服务动作编排、bugfix 修复卡生成和 Git 分支操作，并复用现有卡片校验、verify/gate 与人工验证能力。

## 实现要点

- `src/adapters/bug/store.ts` 管理 `.gatelane/bugs/bug-0001/bug.md` 的原子读写与 yaml Document API 字段更新。
- `service.ts` 负责 create / save / confirm / analyze / split / start / submit-verify / merge / close / reopen 及 allowed / blockers 计算。
- `cardGen.ts` 生成 `type: bugfix`、`bug: bug-xxxx` 的修复卡正文与 frontmatter。
- `branchService.ts` 复用 Git 分支能力并在合并成功时写合并证据。

## 边界与失败路径

- 所有写入使用临时文件加原子 rename；状态前置不满足时返回带规则 ID 的问题列表。
- 分支不是 Git 仓库或合并冲突时给出可操作的修复提示。

## 验证方式

运行 `pnpm typecheck` 与 `pnpm vitest run tests/integration/bug.test.ts`。
