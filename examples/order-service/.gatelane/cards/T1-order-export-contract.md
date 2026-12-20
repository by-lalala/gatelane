---
id: T1
title: "Contract: export types, columns and error codes"
type: contract
status: ready
risk: medium
size: S
depends_on: []
write_scope:
  - src/types/orderExport.mjs
  - src/features/order-export/columns.mjs
  - docs/order-export-contract.md
read_only:
  - .gatelane/specs/order-export.md
contract_refs:
  - spec: order-export
    version: 1
acceptance:
  - id: AC1
    text: "契约文件导出 EXPORT_ERRORS、EXPORT_COLUMNS、ExportError 与 columns 表头，顺序与规格 v1 一致"
    verify: "cmd:0"
  - id: AC2
    text: "docs/order-export-contract.md 登记错误码与列定义的唯一归属"
    verify: "manual"
verify_commands:
  - npm run typecheck
  - npm run lint
estimated_files: 3
out_of_scope:
  - 不实现导出逻辑
  - 不改前端按钮
  - 不挂载路由总表
reviewer: null
plan:
  required: true
  approved_by: null
  approved_at: null
---

## 目标与背景

契约先行：冻结导出相关的类型、列定义与错误码，后续 T2、T3、T4、T6 只能引用不得重定义。

## 边界与失败路径

- 列顺序一旦冻结不得在业务卡中调整。
- 错误码使用 Object.freeze 防止运行时被改写。
