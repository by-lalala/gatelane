---
id: T17
title: 自动化适配：hooks / ci / prompts sync
type: feature
status: backlog
risk: low
size: M
depends_on: [T3, T10]
write_scope:
  - src/adapters/git/hooks.ts
  - src/adapters/ci/**
  - src/cli/commands/hooks.ts
  - src/cli/commands/ci.ts
  - src/cli/commands/prompts.ts
  - src/cli/commands/init.ts
  - tests/unit/hooks/**
  - tests/unit/ci/**
  - tests/integration/hooks.test.ts
read_only:
  - src/core/gate/**
  - templates/prompts/**
  - docs/GateLane-开发文档.md
contract_refs: []
acceptance:
  - id: AC1
    text: "hooks install 幂等安装 pre-commit 与 pre-push：重复执行不重复追加；pre-commit 运行 gatelane gate staged，pre-push 运行 gate pr --card 且 hooks.pre_push 为 false 时不安装"
    verify: "cmd:0"
  - id: AC2
    text: "pre-commit 对暂存区中的密钥、调试残留、受保护路径改动返回非零并阻止提交"
    verify: "cmd:0"
  - id: AC3
    text: "ci init 生成 .github/workflows/gatelane-gate.yml，包含 fetch-depth 0、setup-node 20、解析卡片 ID、verify、gate pr 与上传报告步骤，YAML 可被解析"
    verify: "cmd:0"
  - id: AC4
    text: "prompts sync 只补缺失模板，不加 --force 不覆盖已修改文件，加 --force 覆盖；退出码与跳过数量输出符合约定"
    verify: "cmd:0"
  - id: AC5
    text: "init --with-hooks 与 init --with-action 分别调用 hooks install 与 ci init，重复执行不产生重复 hook 行与重复 workflow 段落"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/hooks tests/unit/ci tests/integration/hooks.test.ts
  - pnpm typecheck
  - pnpm build
estimated_files: 6
out_of_scope:
  - 不实际调用 GitHub API 或推送仓库
  - 不生成 GitLab、Jenkins 的工作流文件
  - 不修改 gate 规则实现
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 5.15、8.5、附录 A。把门禁前移到提交前与 PR 阶段，复用 `gate staged` 与 `gate pr` 的同一实现。

- `adapters/git/hooks.ts`：定位 `.git/hooks`（含 worktree 的 common dir）、写可执行 hook 包装脚本、既有第三方 hook 时以保留原 hook 并追加调用的方式安装，重复安装幂等。
- `adapters/ci/githubAction.ts`：按 8.5 模板生成 `.github/workflows/gatelane-gate.yml`（checkout fetch-depth 0、setup-node 20、存在 lockfile 时 npm ci、`gatelane card id-from-branch` 解析 ID 或从 PR 正文 `Card: T#` 提取、verify、gate pr --base、always 上传 gate.json）。
- `cli/commands/hooks.ts`、`ci.ts`、`prompts.ts`：分别为 `hooks install`、`ci init`、`prompts sync [--force]`。
- `cli/commands/init.ts`：接入 `--with-hooks` 与 `--with-action`。

## 边界与失败路径

- 非 git 仓库执行 hooks install 退出码 2 并给出修复提示。
- Windows 下 hook 脚本使用与 git bash 兼容的 `#!/bin/sh` 文本并以 LF 写入。
- workflow 已存在且内容不同时不静默覆盖，提示加 `--force`。
- prompts sync 源目录取包内 `templates/prompts`，目标缺失目录时自动创建。
