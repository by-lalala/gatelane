---
id: order-export
title: 订单列表导出 CSV
version: 1
status: frozen
owner: stuart
approved_by: stuart
approved_at: 2026-12-20T10:30:00+08:00
---

# 规格：订单列表导出 CSV

## 1. 背景与问题

运营每天需要把订单列表按当前筛选条件导出为 CSV 做线下对账，目前只能手工复制，耗时且容易漏行。需要一个导出入口，让有权限的运营一键拿到与列表一致的 CSV 文件。

## 2. 目标 / 非目标
### 目标
- 按当前筛选条件导出 CSV，表头字段与顺序固定来自 columns.mjs
- 10,000 条以上自动分批生成，不一次性把全部订单加载进内存
- 空结果只导出表头；失败返回错误码 EXPORT_FAILED 且不暴露堆栈
- 无 `orders:export` 权限的请求返回 403 且不返回任何订单数据

### 非目标（明确不做）
- 不做异步导出任务或邮件通知
- 不做 Excel 格式
- 不改订单列表本身的查询接口

## 3. 用户场景与验收标准
- 场景 1：运营在订单列表点击「导出」，下载当前筛选结果的 CSV
  - Given 用户拥有 orders:export 权限 When 点击导出 Then 返回 200 与 text/csv 内容，首行为 columns.mjs 的表头
- 场景 2：无权限用户直接请求导出接口
  - Given 用户没有 orders:export 权限 When 请求 GET /orders/export Then 返回 403，响应体不含订单数据
- 场景 3：筛选结果为空
  - Given 筛选结果 0 条 When 点击导出 Then 得到仅含表头的 CSV 文件

## 4. 接口与数据契约
- 路由：GET /orders/export，响应 `text/csv; charset=utf-8`
- 列定义：`id, customer, amount, status, createdAt`（来源 src/features/order-export/columns.mjs）
- 错误码：`EXPORT_ERRORS.EXPORT_FAILED`、`EXPORT_ERRORS.FORBIDDEN`
- 导出函数：`exportOrders(orders, { batchSize = 1000 })` 返回 CSV 字符串
- 权限：`canExport(user)` 要求 roles 含 `orders:export`

## 5. 边界与错误处理
| 情况 | 期望行为 |
| --- | --- |
| 筛选结果为空 | 导出仅含表头的 CSV |
| 结果超过 10,000 条 | 按 batchSize 分批拼接，每批 1000 条 |
| 导出过程异常 | 返回错误码 EXPORT_FAILED，不向调用方暴露堆栈 |
| 无权限 | 返回 403 与 FORBIDDEN，不输出任何数据 |

## 6. 非功能性要求
- 单次导出 12,000 条订单在 2 秒内完成
- 零第三方依赖，Node.js 20+ 可直接运行

## 7. 影响范围与风险
- 新增 src/features/order-export/、src/server/routes/order-export.mjs 与路由总表挂载
- 风险：路由总表为共享文件，统一由集成卡 T6 修改

## 8. 验证计划
- 单元测试：表头顺序、分批、空结果、错误码映射、按钮状态、权限与审计
- 集成测试：路由 handler 200/403 与路由表挂载
- 手工验证：无权限账号调用返回 403

## 9. 待确认问题
无

## 10. 变更记录
- v1 (2026-12-20): 初版冻结
