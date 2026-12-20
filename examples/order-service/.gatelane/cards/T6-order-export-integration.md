---
id: T6
title: Integration regression
type: integration
status: ready
risk: medium
size: M
depends_on: [T3, T4]
write_scope:
  - src/server/routes/index.mjs
  - e2e/export.test.mjs
read_only:
  - src/server/routes/order-export.mjs
  - src/features/order-export/exportCsv.mjs
  - src/features/order-export/permission.mjs
contract_refs:
  - spec: order-export
    version: 1
acceptance:
  - id: AC1
    text: "路由总表 registerRoutes 挂载 GET /orders/export 到导出的 handler"
    verify: "cmd:0"
  - id: AC2
    text: "端到端用例覆盖有权限导出 200 返回 CSV 与无权限导出 403 返回 FORBIDDEN"
    verify: "cmd:0"
  - id: AC3
    text: "npm test 全量回归通过，覆盖 T1–T6 全部测试"
    verify: "manual"
verify_commands:
  - npm test
  - npm run typecheck
  - npm run lint
estimated_files: 3
out_of_scope:
  - 不改导出核心与权限实现
  - 不改前端按钮
  - 不新增依赖
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

集成卡：统一挂载路由总表（共享文件 src/server/routes/index.mjs）并补充端到端回归用例，验证各卡合起来可以跑通。

## 边界与失败路径

- 路由总表只允许本卡修改，其他卡不得触碰。
- 端到端用例不依赖网络与外部服务，直接调用 handler 与路由表。
