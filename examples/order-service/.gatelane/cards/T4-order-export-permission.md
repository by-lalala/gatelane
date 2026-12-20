---
id: T4
title: Permission and audit
type: feature
status: ready
risk: high
size: S
depends_on: [T2]
write_scope:
  - src/features/order-export/permission.mjs
  - src/features/order-export/permission.test.mjs
read_only:
  - src/features/order-export/exportCsv.mjs
  - src/server/routes/order-export.mjs
contract_refs:
  - spec: order-export
    version: 1
acceptance:
  - id: AC1
    text: "用户 roles 不含 orders:export 时 canExport 返回 false，auditExportAttempt 记录 allowed 为 false 的审计条目"
    verify: "cmd:0"
  - id: AC2
    text: "用户 roles 含 orders:export 时 canExport 返回 true，审计条目 allowed 为 true"
    verify: "cmd:0"
verify_commands:
  - npm test
  - npm run typecheck
  - npm run lint
estimated_files: 2
out_of_scope:
  - 不实现 CSV 生成逻辑
  - 不改路由 handler 的响应结构
  - 不接外部审计服务
reviewer: stuart
plan:
  required: true
  approved_by: null
  approved_at: null
---

## 目标与背景

高风险卡：为导出提供权限判定 `canExport` 与审计记录 `auditExportAttempt`，供 handler 与测试使用。

## 边界与失败路径

- user 为空或缺 roles 时一律返回 false，不抛出异常。
- 审计日志只记录 user id、allowed 与时间，不记录订单明细。
