---
id: T15
title: 看板前端 web/ 三视图
type: feature
status: backlog
risk: medium
size: L
depends_on: [T14]
write_scope:
  - web/**
  - tests/unit/web/**
read_only:
  - src/board/api/types.ts
  - src/board/server/routes.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "web/ 使用独立 package.json，pnpm --dir web build 输出 dist/board-web/index.html 与静态资源，base 为相对路径"
    verify: "cmd:0"
  - id: AC2
    text: "纯函数单元测试覆盖草稿依赖生成边、草稿与已保存差异计算（+n/-n）与布局坐标计算（x 为 wave 减 1 乘 260，y 为层内序号乘 140）"
    verify: "cmd:1"
  - id: AC3
    text: "useSnapshot 通过 EventSource 连接 /api/stream，断线重连后调用 /api/snapshot 全量兜底，connectionState 暴露 connecting、open、error"
    verify: "manual"
  - id: AC4
    text: "顶栏显示项目名、Agent 槽位 n/max 与工作中 k、WIP、阻塞数与实时连接状态；KanbanView 按状态分列显示数量与 WIP 上限，高风险卡红标，锁定卡与失联卡有独立样式"
    verify: "manual"
  - id: AC5
    text: "AgentsView 显示工作中、待确认、阻塞、失联汇总，每行含卡号、agent、state、step、心跳距今、分支与 worktree，并展示最近活动时间线"
    verify: "manual"
  - id: AC6
    text: "DagEditor 拖拽连线与删边只改本地草稿并防抖 120ms 调用 validate，error 级问题时保存按钮禁用并高亮问题边与规则 ID；保存携带 baseHashes，409 清空草稿并刷新，422 保留草稿；未保存离开页面有确认提示"
    verify: "manual"
verify_commands:
  - pnpm --dir web build
  - pnpm test -- tests/unit/web
estimated_files: 13
out_of_scope:
  - 不在前端实现图算法或规则判定，全部取服务端返回
  - 不做移动端适配与第三方 UI 组件库
  - 不允许编辑卡片状态、write_scope 或规格
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 15.2、15.4、15.6。看板前端只做展示与草稿交互，所有计算交给服务端。首次验证前需执行 `pnpm --dir web install`。

- `web/package.json`：依赖 vite、react、react-dom、@xyflow/react、@vitejs/plugin-react、typescript、@types/react、@types/react-dom；scripts `dev`、`build`（`tsc --noEmit && vite build`）。
- `web/vite.config.ts`：`base: './'`、`build.outDir: '../dist/board-web'`。
- `web/src/api/client.ts`：fetch 封装，写请求带 `X-Gatelane-Board: 1` 与 `Content-Type: application/json`；`web/src/hooks/useSnapshot.ts`。
- `web/src/lib/draft.ts`：草稿边生成、差异计算、自动布局与坐标合并等纯函数（供单元测试）。
- `web/src/views/`：`KanbanView.tsx`、`AgentsView.tsx`、`DagEditor.tsx`；`web/src/components/`：顶栏、卡片抽屉（只读：正文、AC、write_scope、Agent 状态、最近 gate 摘要）、问题列表；原生 CSS 变量主题。
- 卡片正文按文本/安全 Markdown 渲染，禁止 `dangerouslySetInnerHTML`。

## 边界与失败路径

- 校验请求失败或网络错误时保留草稿并在顶部提示「校验不可用，暂不能保存」。
- 节点拖动只更新本地坐标，防抖 500ms 调用 `PUT /api/dag/layout`，不影响依赖与校验状态。
- 锁定节点不可被改依赖，用锁图标与 tooltip 说明；但可作为其他节点的依赖目标。
- 自动布局按钮按服务端返回的 wave 重排节点；离开有未保存草稿的页面时触发浏览器确认。
