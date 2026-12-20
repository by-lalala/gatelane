---
id: T2
title: Backend CSV export core
type: feature
status: ready
risk: medium
size: M
depends_on: [T1]
write_scope:
  - src/features/order-export/exportCsv.mjs
  - src/features/order-export/exportCsv.test.mjs
  - src/server/routes/order-export.mjs
read_only:
  - src/features/order-export/columns.mjs
  - src/types/orderExport.mjs
contract_refs:
  - spec: order-export
    version: 1
acceptance:
  - id: AC1
    text: "按当前筛选条件导出 CSV，表头字段与顺序来自 columns.mjs"
    verify: "cmd:0"
  - id: AC2
    text: "结果超过 10,000 条时按 batchSize 分批生成，输出 12000 行数据加表头"
    verify: "cmd:0"
  - id: AC3
    text: "空结果时导出仅含表头的文件"
    verify: "cmd:0"
  - id: AC4
    text: "生成失败时抛出 EXPORT_FAILED 错误码，不向调用方暴露堆栈"
    verify: "cmd:0"
  - id: AC5
    text: "无权限用户调用导出接口返回 403，且不返回任何订单数据"
    verify: "manual"
verify_commands:
  - npm test
  - npm run typecheck
  - npm run lint
estimated_files: 3
out_of_scope:
  - 不实现前端按钮与交互（属于 T3）
  - 不挂载路由总表（属于 T6）
  - 不新增依赖
  - 不做权限与审计（属于 T4）
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

按冻结规格 `order-export@v1` 实现后端 CSV 导出核心 `exportCsv.mjs` 与路由 handler `order-export.mjs`（只导出 handler，不改路由总表）。列定义统一引用 columns.mjs。

## 边界与失败路径

- 筛选结果为空：导出仅含表头的 CSV。
- 数据集超过 10,000 条：按 batchSize（默认 1000）分批拼接，不一次性拼大数组。
- 生成异常：捕获并映射为错误码 `EXPORT_FAILED`，不返回堆栈。
- 无权限判断由 T4 的 permission.mjs 提供，本卡只保证失败时不泄露数据。
