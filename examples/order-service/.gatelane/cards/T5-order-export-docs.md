---
id: T5
title: Docs and changelog
type: docs
status: ready
risk: low
size: S
depends_on: [T4]
write_scope:
  - docs/order-export.md
  - CHANGELOG.md
read_only:
  - src/features/order-export/exportCsv.mjs
  - src/features/order-export/permission.mjs
contract_refs:
  - spec: order-export
    version: 1
acceptance:
  - id: AC1
    text: "docs/order-export.md 写明导出接口、CSV 列顺序、错误码与 403 权限要求"
    verify: "manual"
  - id: AC2
    text: "CHANGELOG.md 新增订单导出条目并注明权限要求"
    verify: "manual"
verify_commands: []
estimated_files: 2
out_of_scope:
  - 不改任何代码文件
  - 不改冻结规格
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

在行为变更完成后同步文档与 CHANGELOG，满足门禁 G008 的文档同步要求。

## 边界与失败路径

- 只描述已实现的行为，不写未实现的功能。
- 文档路径与 CHANGELOG 均为共享文件，由本卡单独承接，不与同波卡并行修改。
