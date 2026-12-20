---
id: T10
title: PR 门禁 gate pr / gate staged 与 G001–G011
type: feature
status: backlog
risk: high
size: L
depends_on: [T2, T6, T9]
write_scope:
  - src/core/gate/**
  - src/core/rules/gate/**
  - src/cli/commands/gate.ts
  - tests/unit/gate/**
  - tests/fixtures/gate/**
  - tests/integration/gate.test.ts
read_only:
  - src/core/model/gate.ts
  - src/core/model/evidence.ts
  - src/adapters/git/git.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "G001–G011 每条规则至少一个命中用例与一个通过用例，报告给出规则 ID、级别、目标与修复建议"
    verify: "cmd:0"
  - id: AC2
    text: "block 级违反退出码 1，仅有 warn 退出码 0，--strict 下 warn 退出码 1，advisory 不影响退出码"
    verify: "cmd:0"
  - id: AC3
    text: "G004 校验 verify.json 的 passed、head_sha 等于当前 HEAD 与每条 AC 覆盖，amend 后旧证据被判过期，manual AC 未确认报缺失"
    verify: "cmd:0"
  - id: AC4
    text: "G005 命中密钥时报告只显示掩码片段，事件与报告均不出现完整密钥"
    verify: "cmd:0"
  - id: AC5
    text: "gate pr 写入 generated/gate/<id>-<shortsha>.md 与 .json，并追加 gate_run 事件；--override 需同时给规则、原因与操作人，豁免记录写入报告与事件"
    verify: "cmd:0"
  - id: AC6
    text: "gate staged 只对暂存区执行 G002、G005、G006、G007、G010；gate pr 无法解析卡片时退出码 2"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/gate tests/integration/gate.test.ts
  - pnpm typecheck
  - pnpm build
estimated_files: 12
out_of_scope:
  - 不安装 git hooks、不生成 CI 工作流（属于 T17）
  - 不修改卡片状态或执行合并
  - 不替代人工 Code Review
reviewer: stuart
plan:
  required: true
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 5.9、6.5、6.6、10.4。门禁是「凭什么能合」的确定性判定层，CLI、hooks、CI 三处共用同一实现。

- `core/gate/diff.ts`：把 `git diff --name-status` 与 unified diff 解析为结构化变更（新增/删除行、文件状态、新增/删除测试用例计数）。
- `core/rules/gate/`：G001 scope（含 `allowed_extra` 隐式允许清单）、G002 test_integrity、G003 contract_integrity、G004 evidence、G005 secrets、G006 debug_residue、G007 protected_paths、G008 docs_sync、G009 pr_size、G010 conflict_markers、G011 contract_consistency。
- `core/gate/report.ts`：Markdown 与 JSON 报告渲染（结论、规则表、修复建议、豁免记录），时间注入。
- `core/rules/registry.ts` 的 `effectiveLevel` 计算按 6.5：配置覆盖 → 规则默认 → 全局 strictness。
- `cli/commands/gate.ts`：`gate pr [--card] [--base] [--head] [--strict] [--json] [--skip-verify-check] [--override <rule> --reason --by]` 与 `gate staged`。

## 边界与失败路径

- 卡片解析顺序：`--card` 优先，否则从当前分支名按 `git.branch_pattern` 提取；均失败退出码 2。
- 豁免只对指定规则生效并标注 `waived: true`；同一规则多个违规时全部标记已豁免。
- diff 解析失败、base 分支不存在等环境问题退出码 2；报告写入失败不产生半写文件。
- 事件 `gate_run` 只记 `passed`、`head_sha`、`block`、`warn`、`violations`（规则 ID 列表）与豁免摘要。
