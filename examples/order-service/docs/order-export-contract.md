# 契约登记 · order-export@v1（T1 归属）

| 符号 | 类型 | 归属卡 |
| --- | --- | --- |
| `EXPORT_ERRORS` | ErrorCode | T1 |
| `EXPORT_COLUMNS` | Export | T1 |
| `ExportError` | Type | T1 |
| `columns` | Export | T1 |
| `GET /orders/export` | Route | T2 |
| `registerRoutes` | Export | T6 |

- 列顺序与错误码一旦冻结不得在业务卡中重新定义或调整。
- 其他卡只能通过 import 引用上述符号。
