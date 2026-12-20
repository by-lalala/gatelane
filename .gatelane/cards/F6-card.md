---
id: F6
title: 任务卡列表缺陷分组、来源徽章与卡片抽屉标记
type: feature
status: backlog
risk: low
size: S
depends_on: [ F5 ]
write_scope:
  - web/src/views/TaskCardListView.tsx
  - web/src/components/CardDrawer.tsx
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "任务卡列表按缺陷分组并支持全部需求卡缺陷卡来源筛选"
    verify: "cmd:0"
  - id: AC2
    text: "任务卡抽屉展示缺陷来源徽章"
    verify: "cmd:0"
verify_commands:
  - "pnpm --dir web build"
estimated_files: 2
out_of_scope:
  - "不改动需求卡原有分组与流转逻辑"
reviewer: null
requirement: req-0003
---

## 目标与背景

让缺陷修复任务卡在现有任务卡列表中可识别、可分组、可跳转。

## 实现要点

- 读取 `bug` frontmatter 字段对卡片分组，默认选中与分页逻辑复用原实现。
- 新增来源筛选与「缺陷 ↗」跳转，卡片抽屉显示缺陷徽章。

## 边界与失败路径

- 缺陷单缺失时展示「缺陷单缺失」占位，不影响卡片本身查看。

## 验证方式

运行 `pnpm --dir web build`。
