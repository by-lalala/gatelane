# dsh-gatelane

DeepSeek Harness (dsh) 插件：把 GateLane 接入 DSH，提供 12 个 `gatelane * --json` 工具和原生看板面板。

## 功能

- **工具（host half）**：`gatelane_spec_check`、`gatelane_card_check`、`gatelane_card_list`、`gatelane_dag_show`、`gatelane_dag_check`、`gatelane_dispatch`、`gatelane_verify`、`gatelane_gate_pr`、`gatelane_status`、`gatelane_next`、`gatelane_agent_report`、`gatelane_agent_list`，统一返回 `{ok, command, data, issues}`。
- **界面（client half）**：在 DSH **左侧菜单栏**注册“GateLane 看板”一级入口（与“上下文洞察”同一区域），点击后在主面板渲染原生 React 视图（总览 / 任务卡 / 需求 / 缺陷 / DAG），不嵌入 iframe、不打开网页；右侧栏也提供同一视图的紧凑标签页。
- **数据桥（host half）**：通过 DSH connection 注册精确 Fetch 路由 `GET /api/gatelane/panel`，由宿主进程代理本机回环 GateLane 看板服务（默认 `http://127.0.0.1:4173`）。GateLane 看板本身不设 CORS，浏览器端只请求 DSH 同源路由；地址可在面板内通过“地址”按钮修改并记住。

## 使用

前置：已安装 GateLane CLI 并在 PATH 中（或设置环境变量 `GATELANE_CLI` 指向 CLI 入口），项目根目录包含 `.gatelane/`。

1. 在项目里启动看板服务：`gatelane board`（默认 `http://127.0.0.1:4173`）。
2. 在 DSH 左侧菜单栏点击“GateLane 看板”，主面板即显示原生视图；未启动看板时面板会显示连接提示和重试按钮。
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
- `src/panel.ts`：原生面板数据桥（`/api/gatelane/panel` 精确 Fetch 路由与回环地址校验）
- `src/mapping.ts`：工具→CLI 参数、宿主事件映射、槽位与看板地址解析
- `src/client.js`：浏览器端 bundle（`window.__ModuleLoader__` 包装，原生 React 面板）
- `cordis.patch.yml`：bundle patch
- `lib/`：构建产物（`index.js`、`client.js`）
