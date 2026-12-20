---
id: T9
title: 验证与人工验收 verify / ac confirm
type: feature
status: backlog
risk: medium
size: M
depends_on: [T2, T6]
write_scope:
  - src/core/verify/**
  - src/cli/commands/verify.ts
  - src/cli/commands/ac.ts
  - tests/unit/verify/**
  - tests/integration/verify.test.ts
read_only:
  - src/core/model/evidence.ts
  - src/core/model/card.ts
  - src/adapters/git/git.ts
contract_refs: []
acceptance:
  - id: AC1
    text: "verify 依次运行 verify_commands，逐条记录退出码、耗时与输出末尾 N 行，写入带 head_sha 与 branch 的 evidence/<id>/verify.json"
    verify: "cmd:0"
  - id: AC2
    text: "任一验证命令退出码非零时 verify.json 的 passed 为 false 且 verify 退出码为 1"
    verify: "cmd:0"
  - id: AC3
    text: "verify 输出 AC 对账表：cmd 引用下标合法且命令通过显示 PASS，manual 显示待人工确认并给出 ac confirm 提示，下标越界显示失败"
    verify: "cmd:0"
  - id: AC4
    text: "命令超时按 verify.timeout_seconds 中止并记录为失败，超时原因写入 verify.json"
    verify: "cmd:0"
  - id: AC5
    text: "ac confirm 只接受 verify 为 manual 的 AC，写入或更新 manual.yaml 的 ac、confirmed_by、confirmed_at、note 并记录 ac_confirmed 事件"
    verify: "cmd:0"
  - id: AC6
    text: "ac confirm 对 cmd 型 AC 或未知 AC 拒绝执行并退出码 1；manual.yaml 已存在问题补充 note 时不重复追加条目"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/verify tests/integration/verify.test.ts
  - pnpm typecheck
  - pnpm build
estimated_files: 6
out_of_scope:
  - 不实现门禁 G004 判定（属于 T10）
  - 不执行任何 git 提交或推送
  - 不裁剪输出到超过 output_tail_lines 的行数
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 4.6、5.8、6.6。证据链是「只信证据」的落点：verify 在提交后运行，绑定当前 HEAD。

- `core/verify/run.ts`：命令编排（可注入执行器以便单测），逐条采集 `{ index, cmd, exit_code, duration_ms, output_tail }`，超时与启动失败都映射为 `exit_code` 非零并在输出尾部给出原因。
- `core/verify/evidence.ts`：`verify.json` 读写（含 `card`、`head_sha`、`branch`、`started_at`、`finished_at`、`passed`、`commands`）。
- `core/verify/ac.ts`：AC 对账模型与 `manual.yaml` 的读写（YAML，`confirmations[]`）。
- `cli/commands/verify.ts`：`verify <id> [--timeout <sec>] [--json]`，运行目录为当前工作目录（仓库根或 worktree 根），记录 `verified` 事件（只记命令、退出码、耗时）。
- `cli/commands/ac.ts`：`ac confirm <id> <AC-ID> --by <name> [--note <text>]`。

## 边界与失败路径

- 命令执行 Windows 用 `cmd /d /s /c`，其余 `sh -c`；输出只保留末尾 `verify.output_tail_lines` 行，不落完整日志。
- 卡片不存在或无 verify_commands 时退出码 2 并说明原因；每个命令在独立超时内运行。
- `verify.json` 每次覆盖写入，不提交；`manual.yaml` 提交，字段顺序固定。
