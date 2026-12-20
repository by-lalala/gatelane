---
id: T7
title: Agent 运行态与 agent 命令
type: feature
status: backlog
risk: medium
size: M
depends_on: [T1, T2]
write_scope:
  - src/core/agents/**
  - src/cli/commands/agent.ts
  - tests/unit/agents/**
  - tests/integration/agent.test.ts
read_only:
  - src/core/model/agent.ts
  - src/adapters/fs/atomic.ts
  - src/adapters/fs/events.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "agent report 写入或更新 runtime/agents/<card>.json 并刷新 heartbeat_at，首次上报与状态切换各记一条 agent_activity 事件，同状态心跳不写事件"
    verify: "cmd:0"
  - id: AC2
    text: "存活判定符合 4.8：ACTIVE 集合内且心跳未超 TTL 计为 working，超过 TTL 计为 stale，waiting_approval、blocked、exited 不计入 working"
    verify: "cmd:0"
  - id: AC3
    text: "槽位占用量等于 runtime 文件存在、state 不为 exited 且心跳未超 TTL 的卡数，agent list --json 返回 slots 的 used 与 total"
    verify: "cmd:0"
  - id: AC4
    text: "agent watch 包装子进程：开始时写 claimed，运行期按 heartbeat_interval_seconds 刷新心跳，退出时写 exited 与 exit_code 并原样返回子进程退出码"
    verify: "cmd:0"
  - id: AC5
    text: "agent watch T2 -- node -e process.exit(3) 的包装命令退出码为 3，runtime 记录 exited 与 exit_code 为 3"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/agents tests/integration/agent.test.ts
  - pnpm typecheck
  - pnpm build
estimated_files: 6
out_of_scope:
  - 不实现基于 pid 的进程探测（存活只按心跳 TTL 判定）
  - 不启动或杀死 Agent 进程（watch 只做包装与上报）
  - 不实现看板服务与快照（属于 T14）
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 4.8、5.16、15.3。本卡是看板「谁在工作」的数据来源，也是 dispatch 槽位校验的依据。

- `core/agents/runtime.ts`：runtime JSON 的纯函数编解码与 upsert、按卡聚合（同卡多文件取心跳最新并标记 warning）。
- `core/agents/heartbeat.ts`：`evaluateAgent(runtime, now, ttl)` 返回 `working | stale | blocked | exited | waiting`，以及 `isOccupied`。
- `core/agents/status.ts`：`summarize(agents, config)` 返回 `{ working, waitingApproval, blocked, stale, exited, slots: { used, total } }`。
- `cli/commands/agent.ts`：`report --card --state [--step] [--note] [--agent]`、`list [--json]`、`watch <id> [--agent] -- <command...>`；状态枚举与校验按 4.8，非法 state 退出码 2。

## 边界与失败路径

- 时间来源于可注入的 `now` 参数，单元测试用固定时钟覆盖 TTL 边界（恰好等于 TTL 仍算存活）。
- runtime 目录不存在时自动创建；写入走原子写。
- `agent watch` 子进程被信号中断时记录 `exited` 与 `exit_code` 并按 128+signal 返回；Windows 下不支持的信号按实际退出码记录。
- 事件只记元数据（agent、state、step、note、exit_code），不记子进程 stdout。
