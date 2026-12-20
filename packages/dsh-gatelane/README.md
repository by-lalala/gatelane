# dsh-gatelane

DeepSeek Harness (dsh) 插件：把 GateLane 接入 DSH，提供 12 个 `gatelane * --json` 工具和看板界面入口。

## 功能

- **工具（host half）**：`gatelane_spec_check`、`gatelane_card_check`、`gatelane_card_list`、`gatelane_dag_show`、`gatelane_dag_check`、`gatelane_dispatch`、`gatelane_verify`、`gatelane_gate_pr`、`gatelane_status`、`gatelane_next`、`gatelane_agent_report`、`gatelane_agent_list`，统一返回 `{ok, command, data, issues}`。
- **界面（client half）**：左侧栏“GateLane 看板”一级入口（与“上下文洞察”同一区域）以及右侧栏 GateLane 标签页，内嵌 GateLane 本地看板，默认地址 `http://127.0.0.1:4173`，可在面板内修改并记住地址。

## 使用

前置：已安装 GateLane CLI 并在 PATH 中（或设置环境变量 `GATELANE_CLI` 指向 CLI 入口），项目根目录包含 `.gatelane/`。

1. 在项目里启动看板：`gatelane board`（默认 `http://127.0.0.1:4173`）。
2. 在 DSH 的侧边栏点击“GateLane 看板”，即可在内嵌页面查看任务卡、DAG 与门禁状态。
3. 工具调用示例：`gatelane_status(workdir="<项目根目录>")`。

## 开发

```bash
cd <仓库根>
pnpm install
pnpm build:dsh-plugin   # 生成 packages/dsh-gatelane/lib/index.js 与 lib/client.js
pnpm typecheck
pnpm exec vitest run tests/unit/dsh-adapter
```

本地安装（在 DSH 中）：插件页面 → 安装本地包 → 选择 `packages/dsh-gatelane` 目录。

## 目录

- `src/host.ts`：Cordis 插件入口（host）
- `src/register.ts`：工具注册与 CLI 运行
- `src/mapping.ts`：工具→CLI 参数、宿主事件映射、槽位与看板地址解析
- `src/client.js`：浏览器端 bundle（`window.__ModuleLoader__` 包装）
- `cordis.patch.yml`：bundle patch
- `lib/`：构建产物（`index.js`、`client.js`）
