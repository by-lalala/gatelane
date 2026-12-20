# order-service（GateLane 示例夹具）

最小可运行仓库，用于演示与测试 GateLane 全流程：1 份冻结规格 + 6 张任务卡（T1–T6）+ 零依赖 Node 工程。

- `.gatelane/specs/order-export.md`：冻结规格 order-export@v1
- `.gatelane/cards/`：T1 contract / T2 后端 / T3 前端 / T4 权限审计（high）/ T5 文档 / T6 集成
- `src/`：导出核心、路由 handler、权限、按钮状态机
- `scripts/check-fixture.mjs`：校验卡片、波次、关键路径与最大并行度

```bash
node examples/order-service/scripts/check-fixture.mjs
npm --prefix examples/order-service test
```
