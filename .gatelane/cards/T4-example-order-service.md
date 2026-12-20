---
id: T4
title: 示例夹具仓库 examples/order-service
type: feature
status: backlog
risk: low
size: M
depends_on: [T2]
write_scope:
  - examples/order-service/**
read_only:
  - src/core/model/card.ts
  - src/core/model/spec.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "夹具包含 1 份 frozen 规格 order-export@v1 与 T1–T6 六张任务卡，依赖关系为 T2→T1、T3→T1、T4→T2、T5→T4、T6→T3,T4"
    verify: "cmd:0"
  - id: AC2
    text: "node examples/order-service/scripts/check-fixture.mjs 退出码 0，输出卡片数、波次推导结果 T1→T2→T4→T6 关键路径与最大并行度 2"
    verify: "cmd:0"
  - id: AC3
    text: "夹具内 npm test 退出码 0，不依赖外网与第三方包"
    verify: "cmd:1"
  - id: AC4
    text: "夹具内 npm run typecheck 与 npm run lint 均退出码 0"
    verify: "cmd:2"
  - id: AC5
    text: "夹具 config.yaml 与 4.1 约定一致，shared_files 含 src/server/routes/index.mjs，T6 的 write_scope 覆盖路由总表"
    verify: "cmd:0"
verify_commands:
  - node examples/order-service/scripts/check-fixture.mjs
  - npm --prefix examples/order-service test
  - npm --prefix examples/order-service run typecheck
  - npm --prefix examples/order-service run lint
estimated_files: 8
out_of_scope:
  - 不编写 demo.sh 与 e2e 脚本（属于 T19）
  - 不在夹具中实现完整业务，只保留可运行的骨架与测试
  - 不把夹具自身的 .gatelane 目录提交进本仓库根
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 2.3、10.5、12.5。`examples/order-service` 是贯穿全流程的最小可运行仓库，M1 起所有规则测试与 e2e 都以它为输入。

- `.gatelane/config.yaml`、`.gatelane/specs/order-export.md`（`status: frozen`、`version: 1`）、`.gatelane/cards/T1..T6*.md`：T1 contract（L1）、T2/T3 feature（L2）、T4 feature `risk: high` `reviewer: stuart`（L3）、T5 docs（L4）、T6 integration（L4，触达 `src/server/routes/index.mjs`）。
- 迷你 Node 工程（零依赖，纯 ESM `.mjs`）：`src/types/orderExport.mjs`、`src/features/order-export/{columns,exportCsv,exportCsv.test}.mjs`、`src/server/routes/order-export.mjs`、`src/server/routes/index.mjs`、`src/pages/order-list/exportButton.mjs`、`docs/`、`CHANGELOG.md`；`package.json` scripts：`test`（`node --test`）、`typecheck`、`lint`（`node --check`）。
- `scripts/check-fixture.mjs`：只读解析六张卡与规格的 frontmatter，断言 AC 编号、verify 引用下标合法、依赖闭包无环，并按 6.1 公式算出 4 个波次、关键路径与并行度。

## 边界与失败路径

- 夹具卡片的 `verify_commands` 只使用 `npm test`、`npm run typecheck`、`npm run lint`，确保 `gatelane verify T2` 可在夹具 worktree 直接执行。
- T2 卡的 `write_scope` 含 `exportCsv.mjs`、`exportCsv.test.mjs`、`order-export.mjs`；`out_of_scope` 明确前端、路由总表、权限、依赖。
- 验证脚本失败时打印具体卡号与字段，退出码 1。
