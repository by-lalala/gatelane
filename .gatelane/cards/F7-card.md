---
id: F7
title: 驾驶舱缺陷面板与每日明细列扩展
type: feature
status: backlog
risk: low
size: S
depends_on: [ F6 ]
write_scope:
  - web/src/views/CockpitView.tsx
  - web/src/components/charts/CockpitCharts.tsx
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "驾驶舱展示缺陷修复 KPI 与面板且可跳转缺陷详情"
    verify: "cmd:0"
  - id: AC2
    text: "每日执行图表与明细表包含缺陷新建验证关闭重开列"
    verify: "cmd:0"
verify_commands:
  - "pnpm --dir web build"
estimated_files: 2
out_of_scope:
  - "不新增第三方图表依赖"
reviewer: null
requirement: req-0003
---

## 目标与背景

把缺陷工作流指标接入研发驾驶舱，用于观察未关闭缺陷、严重级别分布、DDL 风险与修复周期。

## 实现要点

- KPI 指标带新增 BUGS 卡片与缺陷修复面板。
- 每日组合图新增缺陷进展系列，明细表新增缺陷列与区间累计统计。

## 边界与失败路径

- 后端未返回 bugs 字段时使用零值兜底，避免页面崩溃。

## 验证方式

运行 `pnpm --dir web build`。
