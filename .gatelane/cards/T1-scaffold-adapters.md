---
id: T1
title: 工程脚手架与基础适配层
type: feature
status: backlog
risk: medium
size: L
depends_on: []
write_scope:
  - package.json
  - pnpm-lock.yaml
  - tsconfig.json
  - tsup.config.ts
  - vitest.config.ts
  - .gitignore
  - src/shared/**
  - src/adapters/fs/**
  - src/adapters/git/git.ts
  - src/cli/index.ts
  - tests/helpers/**
  - tests/unit/foundation/**
read_only:
  - docs/GateLane-开发文档.md
contract_refs: []
acceptance:
  - id: AC1
    text: "pnpm build 产出带 shebang 的 dist/cli.js，node dist/cli.js --help 退出码为 0"
    verify: "cmd:2"
  - id: AC2
    text: "GatelaneError 的 code 按 10.3 映射为退出码 2/1/3，未预期异常输出堆栈并以 3 退出"
    verify: "cmd:0"
  - id: AC3
    text: "frontmatter 仅改目标字段时注释与正文逐字节一致；原子写失败不残留半写文件与临时文件"
    verify: "cmd:0"
  - id: AC4
    text: "glob 归一化按 6.1 处理前导 ./、尾部 / 与 Windows 分隔符，冲突判定基础函数返回预期结果"
    verify: "cmd:0"
  - id: AC5
    text: "git 适配层在临时仓库返回 HEAD sha、当前分支与 name-status，非 git 目录抛 GIT 错误"
    verify: "cmd:0"
  - id: AC6
    text: "events.jsonl 追加后逐行解析回原对象，坏行被报告且不中断其余行解析"
    verify: "cmd:0"
verify_commands:
  - pnpm test -- tests/unit/foundation
  - pnpm typecheck
  - pnpm build
estimated_files: 14
out_of_scope:
  - 不实现任何业务子命令，仅提供注册入口
  - 不定义领域数据模型与规则实现
  - 不引入 web 依赖，不修改 web 目录
reviewer: null
plan:
  required: false
  approved_by: null
  approved_at: null
---

## 目标与背景

对应基线 3.1、3.3、10.1、10.3、10.5。搭建可在 Windows/macOS/Linux 运行的 pnpm + TypeScript(ESM) 工程与全部基础适配层，后续所有卡都建在这里。

- `package.json`：`"type": "module"`、`bin.gatelane = "dist/cli.js"`，scripts `build`（tsup）/ `typecheck`（tsc --noEmit）/ `test`（vitest run）；一次性声明运行时依赖 commander、zod、yaml、gray-matter、execa、tinyglobby、picomatch、picocolors，开发依赖 typescript、tsup、vitest、@types/node。
- `src/shared/`：`errors.ts`（`GatelaneError`）、`exitCodes.ts`、`logger.ts`（非 TTY / `--no-color` / `CI` / `GATELANE_NO_COLOR` 禁用颜色）、`ids.ts`（6.8 正则）、`slug.ts`。
- `src/adapters/fs/`：`atomic.ts`（临时文件 + rename）、`frontmatter.ts`（gray-matter 读 + yaml Document API 仅改目标字段）、`glob.ts`（POSIX 归一化、静态前缀与通配符判定）、`events.ts`（jsonl 追加序列化与解析）。
- `src/adapters/git/git.ts`：execa 封装 `headSha` / `currentBranch` / `isRepo` / `topLevel` / `nameStatus` / `diff`，只返回结构化结果；命令执行 Windows 用 `cmd /d /s /c`，其余 `sh -c`。
- `src/cli/index.ts`：commander 骨架、全局 `--json` / `--no-color` / `-v`、统一错误处理、`--json` 外壳 `{ ok, command, data, issues }`、子命令注册入口。
- `tests/helpers/`：临时 git 仓库夹具（`fs.mkdtemp` + `git init`）与 CLI 运行辅助。

## 边界与失败路径

- 原子写失败清理临时文件并抛错；rename 跨盘失败走同目录临时文件。
- 写入 frontmatter 保留 YAML 注释、字段顺序与正文，CRLF 统一识别不破坏原文。
- 非 git 目录调用 git 适配层返回 `GATELANE('GIT')` 语义错误；命令失败带 stderr 摘要。
- `--json` 下 stdout 只允许一个 JSON 对象，人类可读信息一律走 stderr。
