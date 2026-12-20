---
id: F8
title: 缺陷工作流单测集成测试与文档同步
type: docs
status: backlog
risk: low
size: M
depends_on: [ F7 ]
write_scope:
  - tests/unit/bug/**
  - tests/integration/bug.test.ts
  - tests/unit/card/card.test.ts
  - tests/unit/gate/gate.test.ts
  - tests/unit/metrics/daily.test.ts
  - tests/unit/requirement/requirement.test.ts
  - docs/GateLane-开发文档.md
  - AGENTS.md
  - CHANGELOG.md
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "全量测试通过且包含缺陷单元测试与集成测试"
    verify: "cmd:0"
  - id: AC2
    text: "开发文档与 AGENTS 规则索引包含 B001 至 B006 与 C015 G012"
    verify: "cmd:0"
verify_commands:
  - "pnpm test"
estimated_files: 9
out_of_scope:
  - "不引入新的运行时依赖"
reviewer: null
requirement: req-0003
---

## 目标与背景

为缺陷修复工作流补齐单元与集成测试，并同步开发文档、AGENTS 规则索引与 CHANGELOG。

## 实现要点

- 单元测试覆盖模型解析、状态机、B001–B006、C015、G012 与每日聚合。
- 集成测试覆盖标准闭环、hotfix 通道、拒绝重复暂不修复、导出与驾驶舱统计。
- 文档补充 B 规则表、缺陷事件与规则 ID 索引。

## 边界与失败路径

- 测试不写入固定时间戳快照，使用临时工作台与临时 git 仓库。

## 验证方式

运行 `pnpm test`。
