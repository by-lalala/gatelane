---
id: F5
title: 实现工作台缺陷列表、新建页与独立详情页
type: feature
status: backlog
risk: medium
size: M
depends_on: [ F3 ]
write_scope:
  - web/src/views/BugListView.tsx
  - web/src/views/BugNewView.tsx
  - web/src/views/BugDetailView.tsx
  - web/src/components/ProjectInfoBanner.tsx
  - web/src/components/BranchCard.tsx
  - web/src/api/client.ts
  - web/src/api/types.ts
  - web/src/App.tsx
  - web/src/views/ProjectView.tsx
  - web/src/components/TopBar.tsx
  - web/src/styles.css
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "操作 web 构建通过且缺陷列表支持搜索筛选分页"
    verify: "cmd:0"
  - id: AC2
    text: "新建缺陷表单可保存草稿或保存并确认并跳转详情页"
    verify: "cmd:0"
  - id: AC3
    text: "缺陷详情页展示摘要、阻塞项、状态动作、修复卡列表、分支管理与时间线"
    verify: "cmd:0"
verify_commands:
  - "pnpm --dir web build"
estimated_files: 10
out_of_scope:
  - "不实现缺陷 DAG 画布编辑"
reviewer: null
requirement: req-0003
---

## 目标与背景

在现有看板设计系统内提供缺陷工作台界面，入口位于项目页「缺陷列表」页签，并提供独立的缺陷新建与详情页面。

## 实现要点

- `BugListView` 复用项目基础信息横幅与统一搜索分页组件，支持状态与严重级别筛选。
- `BugNewView` 提供基本信息、复现步骤与期望/实际表单，支持保存草稿与保存并确认。
- `BugDetailView` 展示摘要卡、步骤条、阻塞项、动作条、复现/根因/方案编辑、修复卡列表、分支卡与事件时间线。
- API 客户端增加缺陷详情与分支缓存、预取与请求去重。

## 边界与失败路径

- 不可用动作禁用并在 title 中展示服务端 allowedReasons。
- 非 Git 项目与分支缺失时在分支卡内展示明确提示。

## 验证方式

运行 `pnpm --dir web build`，并在浏览器验证缺陷列表、新建、详情与主题切换。
