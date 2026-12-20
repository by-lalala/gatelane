# Changelog

## [0.1.0] - 2026-12-20

- feat(order-export): 订单列表按当前筛选条件导出 CSV（表头来自 columns.mjs）
- feat(order-export): 超过 10,000 条按 batchSize 分批生成，空结果仅导出表头
- feat(order-export): 导出失败返回 EXPORT_FAILED，不暴露堆栈
- feat(permission): 需要 orders:export 权限，无权限返回 403 并写内存审计记录
- feat(frontend): 订单列表导出按钮状态机（disabled / loading / error）
