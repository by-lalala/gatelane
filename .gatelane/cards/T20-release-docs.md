---
id: T20
title: 发布与作品化（README / LICENSE / CHANGELOG / docs）
type: docs
status: backlog
risk: low
size: M
depends_on: [T19]
write_scope:
  - README.md
  - LICENSE
  - CHANGELOG.md
  - docs/quickstart.md
  - docs/architecture.md
  - docs/rules.md
  - package.json
read_only:
  - docs/GateLane-开发文档.md
  - examples/order-service/demo.sh
contract_refs: []
acceptance:
  - id: AC1
    text: "package.json 声明 engines node 不低于 20、files 包含 dist、templates、examples 与 packages，npm pack --dry-run 清单含 dist/cli.js 与 templates"
    verify: "cmd:1"
  - id: AC2
    text: "README 含 14.1 全部章节：一句话与 Demo 占位、问题、它做什么与命令表、为什么不用现成工具对比表、Quickstart、核心设计四段与架构图、Effect 说明、局限与非目标、License"
    verify: "manual"
  - id: AC3
    text: "README 的「非目标」与基线 1.3 一致，Effect 一节只写 12.4 模板并标明数据待真实使用后填写，不编造数字"
    verify: "manual"
  - id: AC4
    text: "docs/quickstart.md 让陌生读者从零跑通 init 与 demo.sh，无需额外口头说明；docs/rules.md 覆盖 S、C、D、G、F 全部规则 ID"
    verify: "manual"
  - id: AC5
    text: "LICENSE 为 MIT 文本，CHANGELOG 记录 M0–M6 与宿主适配的变更条目"
    verify: "cmd:0"
verify_commands:
  - pnpm build
  - npm pack --dry-run
estimated_files: 6
out_of_scope:
  - 不编造自用前后对比数据（Effect 表等真实使用后再填）
  - 不执行 npm publish（需人工确认包名后执行）
  - 不撰写技术文章正文与演示 GIF
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 10.1、11（M6）、14.1–14.4。目标是陌生人按 README 从零跑通，且对外表述诚实、可核验。

- `README.md`：结构照 14.1；架构图用 Mermaid 或 ASCII 表达 3.1 四层；命令表覆盖 5.1 全部命令；对比表照 14.2 要点重写。
- `docs/quickstart.md`：环境要求（Node ≥ 20、git ≥ 30）、`pnpm install`、`pnpm build`、`node dist/cli.js init`、示例仓库与 demo 步骤、看板使用方式。
- `docs/architecture.md`：四层架构、core 无 I/O 铁律、证据链与渐进严格度、看板一致性设计（6.9、15.3–15.5）、双层编排边界（15.9）。
- `docs/rules.md`：S001–S005、C001–C014、D001–D008、G001–G011、F001–F012 的级别、判定与修复建议速查。
- `package.json`：`files`、`engines`、`repository`、`license: MIT`。

## 边界与失败路径

- 文档中命令示例与实际 CLI 参数逐条核对，不写未实现的命令或选项。
- npm 包名 `gatelane` 发布前需人工复核占用情况；本卡只做打包清单校验。
- CHANGELOG 采用 Keep a Changelog 风格，按版本归并条目。
