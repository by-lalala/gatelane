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
---

## 目标与背景

需求 req-0002 提出新增切换页面光明/黑暗主题的按钮。本卡负责主题状态（localStorage 持久化）、CSS 变量两套配色与顶栏切换按钮。

## 边界与失败路径

- localStorage 不可用或值非法时回退到暗色主题，不阻塞页面渲染。
- 切换主题只改变根节点 data-theme 与 CSS 变量，不重载页面。

---
id: R2
title: Workspace layout and hierarchy polish
type: feature
status: backlog
risk: low
size: M
depends_on: [R1]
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
---

## 目标与背景

需求 req-0002 提出希望布局更合理、操作更清晰。本卡在 R1 的主题变量基础上统一项目看板与需求页的间距、字号层级、页签选中态与焦点样式。

## 边界与失败路径

- 只调整样式与视图结构，不改变既有交互语义与文案。
- 1280px 以下允许纵向滚动，不出现横向滚动条。

---
id: R3
title: Docs for theme toggle and layout
type: docs
status: backlog
risk: low
size: S
depends_on: [R2]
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
---

## 目标与背景

在主题切换与布局优化完成后同步 README 与 quickstart 文档。

## 边界与失败路径

- 只描述已实现行为，不写未实现功能。
