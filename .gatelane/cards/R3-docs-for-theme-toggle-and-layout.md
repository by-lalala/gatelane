---
id: R3
title: Docs for theme toggle and layout
type: docs
status: backlog
risk: low
size: S
depends_on: [ R2 ]
write_scope:
  - README.md
  - docs/quickstart.md
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "README 补充亮/暗主题切换按钮位置与看板布局调整说明"
    verify: "manual"
  - id: AC2
    text: "docs/quickstart.md 补充主题切换与需求页勾选导入的操作步骤"
    verify: "manual"
verify_commands: []
estimated_files: 2
out_of_scope:
  - 不改任何代码与测试文件
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
requirement: req-0002
---

## 目标与背景

在主题切换与布局优化完成后同步 README 与 quickstart 文档。

## 边界与失败路径

- 只描述已实现行为，不写未实现功能。
