---
id: R2
title: Workspace layout and hierarchy polish
type: feature
status: backlog
risk: low
size: M
depends_on: [ R1 ]
write_scope:
  - web/src/views/WorkspaceOverview.tsx
  - web/src/views/RequirementsView.tsx
  - web/src/styles.css
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "pnpm --dir web build 通过"
    verify: "cmd:0"
  - id: AC2
    text: "项目看板与需求页在 1280px 宽度下无横向滚动，标题、正文、辅助信息字号分别为 20px、13px、12px 且间距一致"
    verify: "manual"
  - id: AC3
    text: "顶栏导航、页签与主内容区在亮/暗两套主题下均有可见的选中态与焦点样式"
    verify: "manual"
verify_commands:
  - pnpm --dir web build
estimated_files: 4
out_of_scope:
  - 不改后端 API 与任务卡字段
  - 不改 DAG 编辑器交互逻辑
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
requirement: req-0002
---

## 目标与背景

需求 req-0002 提出希望布局更合理、操作更清晰。本卡在 R1 的主题变量基础上统一项目看板与需求页的间距、字号层级、页签选中态与焦点样式。

## 边界与失败路径

- 只调整样式与视图结构，不改变既有交互语义与文案。
- 1280px 以下允许纵向滚动，不出现横向滚动条。
