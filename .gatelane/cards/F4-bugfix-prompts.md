---
id: F4
title: 补齐缺陷模板、bugfix Prompts 与初始化目录
type: docs
status: backlog
risk: low
size: M
depends_on: [ F3 ]
write_scope:
  - templates/bug/**
  - templates/prompts/bugfix-*.md
  - templates/flows/bugfix-standard.yaml
  - src/cli/commands/init.ts
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "init 释放 bugs 目录与 bugfix prompts 且重复执行保持幂等"
    verify: "cmd:0"
  - id: AC2
    text: "bugfix-standard 流程模板通过 flow check 校验"
    verify: "cmd:0"
verify_commands:
  - "pnpm vitest run tests/unit/init/init.test.ts tests/unit/flow/flow.test.ts"
estimated_files: 5
out_of_scope:
  - "不修改 feature-standard 流程模板"
reviewer: null
requirement: req-0003
---

## 目标与背景

为缺陷修复流程提供可复用的缺陷单模板、bugfix 计划与评审提示词，以及更新后的 bugfix-standard AgentFlow 模板。

## 实现要点

- 新增 `templates/bug/bug.md` 作为缺陷单正文模板。
- 新增 `templates/prompts/bugfix-plan.md` 与 `bugfix-review.md`。
- `bugfix-standard.yaml` 引用新的 prompt 路径；`init` 创建 `bugs` 目录。

## 边界与失败路径

- 已存在模板文件时不覆盖用户修改。

## 验证方式

运行 `pnpm vitest run tests/unit/init/init.test.ts tests/unit/flow/flow.test.ts`。
