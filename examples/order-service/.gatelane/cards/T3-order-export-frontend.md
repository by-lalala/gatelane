---
id: T3
title: Frontend export button and state
type: feature
status: ready
risk: low
size: S
depends_on: [T1]
write_scope:
  - src/pages/order-list/exportButton.mjs
  - src/pages/order-list/exportButton.test.mjs
read_only:
  - src/features/order-export/columns.mjs
  - src/types/orderExport.mjs
contract_refs:
  - spec: order-export
    version: 1
acceptance:
  - id: AC1
    text: "无 orders:export 权限时按钮状态 disabled 为 true，有权限时为 false"
    verify: "cmd:0"
  - id: AC2
    text: "点击导出后 loading 为 true 且 error 清空；导出失败回调后 loading 恢复为 false 并记录 error"
    verify: "cmd:0"
verify_commands:
  - npm test
  - npm run typecheck
  - npm run lint
estimated_files: 2
out_of_scope:
  - 不实现后端导出逻辑
  - 不挂载路由总表
  - 不引入 UI 框架或新依赖
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

实现订单列表导出按钮的状态机：权限决定可用性，点击进入 loading，失败时展示错误。

## 边界与失败路径

- 重复点击（loading 为 true）不再触发导出。
- 无权限点击返回 error 为 forbidden 且不触发导出回调。
