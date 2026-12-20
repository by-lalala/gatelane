---
id: R1
title: Theme toggle and CSS variables
type: feature
status: backlog
risk: low
size: M
depends_on: []
write_scope:
  - web/src/App.tsx
  - web/src/styles.css
  - web/src/hooks/useTheme.ts
  - web/src/components/ThemeToggle.tsx
  - web/src/lib/theme.ts
read_only: []
contract_refs: []
acceptance:
  - id: AC1
    text: "pnpm --dir web build 通过，构建产物包含 ThemeToggle 组件"
    verify: "cmd:0"
  - id: AC2
    text: "顶栏显示亮/暗主题切换按钮，切换后 localStorage 记录 theme，刷新页面后保持所选主题"
    verify: "manual"
  - id: AC3
    text: "亮色主题下主要文字与背景对比度不低于 4.5:1，暗色主题保持现有配色"
    verify: "manual"
verify_commands:
  - pnpm --dir web build
estimated_files: 5
out_of_scope:
  - 不引入第三方 UI 主题库
  - 不改后端 API 与 .gatelane 数据结构
  - 不做跟随系统的自动主题
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
requirement: req-0002
---

## 目标与背景

需求 req-0002 提出新增切换页面光明/黑暗主题的按钮。本卡负责主题状态（localStorage 持久化）、CSS 变量两套配色与顶栏切换按钮。

## 边界与失败路径

- localStorage 不可用或值非法时回退到暗色主题，不阻塞页面渲染。
- 切换主题只改变根节点 data-theme 与 CSS 变量，不重载页面。
