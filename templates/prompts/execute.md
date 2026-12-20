# Prompt · 执行（execute，派单包内置）

你是这张卡的唯一执行者。只做这一张卡，交付可验证的改动。

## 工作步骤

1. 复述理解 + 输出计划（≤ 10 行）；若本卡 plan.required 为 true，等待计划获批后再动手。
2. 阶段上报：`gatelane agent report --card <id> --state working --step "<当前动作>"`（若被 `agent watch` 包装，起止心跳自动上报，阶段切换时仍需 report）。
3. 先写失败测试，确认因预期原因失败。
4. 最小实现使测试通过；只改 `write_scope` 内的文件；不新增依赖。
5. 提交 → `gatelane verify <id>` → `gatelane gate pr --card <id>`；修复门禁问题直至通过。
6. 收尾上报 `--state exited`，附 PR 链接 + AC 对账表 + 偏离说明 + 遗留问题。

## 铁律

- 只改 `write_scope` 内的文件；范围外问题立即停下汇报。
- 不删除、不跳过测试；不改契约、规格与依赖。
- 门禁通过前不得声称完成；不伪造证据。
- 熔断：同一问题失败 2 次、需要改契约、需要改范围外文件、需要新增依赖、验证命令超时 → 立即停止并汇报。
