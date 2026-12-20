---
id: T3
title: 内置模板、Prompt 与 init 命令
type: feature
status: backlog
risk: medium
size: M
depends_on: [T1, T2]
write_scope:
  - templates/spec.md
  - templates/card.md
  - templates/plan.md
  - templates/config.yaml
  - templates/prompts/**
  - templates/flows/**
  - src/adapters/prompts/**
  - src/cli/commands/init.ts
  - tests/unit/init/**
  - tests/integration/init.test.ts
read_only:
  - src/core/config/schema.ts
  - src/adapters/fs/atomic.ts
  - src/adapters/fs/frontmatter.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "gatelane init 在空仓库生成 4.1 的目录树、config.yaml、prompts 与 flows 模板，退出码为 0"
    verify: "cmd:0"
  - id: AC2
    text: "连续执行两次 init 不重复追加 AGENTS.md 摘要块与 .gitignore 条目，也不覆盖已修改的 prompts 文件"
    verify: "cmd:0"
  - id: AC3
    text: "AGENTS.md 摘要块以 gatelane:begin / gatelane:end 标记包裹，.gitignore 追加 generated、runtime、verify.json、snapshot.md 对应条目"
    verify: "cmd:0"
  - id: AC4
    text: "spec-clarify 与 split-cards 模板含基线附录 D 要求的硬性约束段落，split-cards 输出骨架可被 card import 解析"
    verify: "cmd:0"
  - id: AC5
    text: "templates/flows 下 feature-standard 与 bugfix-standard 两个模板内容与基线 15.9.2 字段一致"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/init tests/integration/init.test.ts
  - pnpm typecheck
  - pnpm build
estimated_files: 10
out_of_scope:
  - "不实现 --with-hooks 与 --with-action 的实际安装，由 T17 接入"
  - 不实现 prompts sync 命令（属于 T17）
  - 不校验 flow 模板（属于 T16）
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 5.2、8.1、附录 C、附录 D、15.9.2。`init` 是用户接触 gatelane 的第一条命令，必须幂等且离线可用。

- `templates/spec.md`、`card.md`、`plan.md`、`config.yaml`：与附录 A / 附录 C 和 4.3 / 4.4 结构一致，`config.yaml` 直接使用附录 A 完整示例（`project.name` 由 init 按目录名替换）。
- `templates/prompts/`：`spec-clarify.md`、`split-cards.md`、`plan.md`、`execute.md`、`review.md`、`retro.md`，硬性约束照抄附录 D。
- `templates/flows/`：`feature-standard.yaml`、`bugfix-standard.yaml`（`trigger: manual` 或 `on_dispatch` 需满足 F006/F010/F011，见 15.9.2）。
- `src/adapters/prompts/`：模板复制（已存在跳过、`--force` 覆盖）与 `{{var}}` 变量替换。
- `src/cli/commands/init.ts`：创建 `.gatelane/{specs,cards,plans,evidence,runtime/flows,runtime/agents,flows,prompts,generated,metrics,retro,archive}`；写 `config.yaml`；释放 prompts 与 flows；AGENTS.md 创建或追加摘要块（含命令、目录、约定、门禁说明）；追加 `.gitignore`。

## 边界与失败路径

- 已存在 `.gatelane/` 时只补缺失文件，不覆盖用户修改过的 config 与 prompts。
- AGENTS.md 已有摘要块时原地替换块内容而不是追加第二份；块标记原文保留。
- `.gitignore` 只追加缺失行；文件不存在时创建。
- 目录不可写或非 git 仓库时按退出码 2 报告，并指出路径与修复方式。
