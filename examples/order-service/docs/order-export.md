# 订单导出（order-export）

## 接口

- `GET /orders/export`：按当前筛选条件导出 CSV，响应 `text/csv; charset=utf-8`
- 错误码：`EXPORT_FAILED`（生成失败）、`FORBIDDEN`（无权限）

## CSV 列顺序

`id, customer, amount, status, createdAt`（唯一定义来源：`src/features/order-export/columns.mjs`）

## 权限

- 需要 `orders:export` 角色；无权限请求返回 **403** 且响应体不包含任何订单数据。
- 每次导出尝试都会通过 `auditExportAttempt` 写入内存审计记录（user、allowed、at）。

## 行为

- 结果为空：仅导出表头。
- 结果超过 10,000 条：由 `exportOrders` 按 batchSize（默认 1000）分批拼接。
- 导出失败：捕获异常并返回错误码，不向调用方暴露堆栈。
