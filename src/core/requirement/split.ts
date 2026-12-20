import type { RequirementMeta } from './model';

export const BUILTIN_SPLIT_INSTRUCTIONS = [
  '你是 GateLane 的 Tech Lead。请把下方「需求文档（已确认）」拆解为可直接导入 GateLane 的多张任务卡（Markdown）。',
  '',
  '## 输入与边界',
  '- 输入就是本指令包中「需求文档（已确认）」的完整内容；不需要也不要去读取 `.gatelane/specs/`（需求拆卡不依赖 spec 文件）。',
  '- 只输出拆卡结果，不修改代码、不修改需求文档、不修改规格；不要执行 git 或测试命令。',
  '- 不要照抄本文件里的任何示例或占位 ID；必须使用与「项目已有任务卡 ID」不冲突的新 ID（例如 F1、F2… 或 R10…）。',
  '- 不要用代码围栏包裹整份拆卡结果；每张卡的 frontmatter 必须以独立一行 `---` 开始。',
  '',
  '## 卡片格式（每张卡 = frontmatter + Markdown 正文）',
  'frontmatter 必须包含以下字段：',
  '- `id`: 新卡 ID（字母开头，仅字母数字下划线连字符，不超过 32 字符）',
  '- `title`: 卡片标题',
  '- `type`: 只用 contract / feature / refactor / docs / integration（本需求是开发需求，不要用 bugfix）',
  '- `status`: backlog',
  '- `risk`: low / medium / high（risk=high 时必须填写 `reviewer`）',
  '- `size`: S / M / L（size=S 时 AC ≤ 3 且 write_scope ≤ 3）',
  '- `depends_on`: 依赖的卡 ID 数组（只能依赖本项目已有卡或本次拆出的卡；无依赖写 []）',
  '- `write_scope`: 允许修改的文件/glob 数组（实现类卡必填，不能为空）',
  '- `read_only`: []',
  '- `contract_refs`: []',
  '- `acceptance`: 验收标准数组（1–7 条），每条为 `{ id: AC1, text: 可判定的结果, verify: "cmd:<下标>" 或 "manual" }`；不要用 `acceptance_criteria` 字段名；text 不能含主观词（良好、流畅、合理、稳定、快速、友好、完善、清晰、灵活、美观等）',
  '- `verify_commands`: 验证命令数组（实现类卡至少 1 条，必须真实可执行，例如 pnpm test / pnpm typecheck / pnpm --dir web build）；`cmd:<下标>` 必须指向该数组中的有效下标',
  '- `out_of_scope`: 至少 1 条明确不做的事项',
  '- `estimated_files`: 预估改动文件数（不超过 10，过大请拆卡）',
  '- `requirement`: 可省略（提交时系统会自动写入当前需求 ID；若填写必须是当前需求 ID）',
  '- 不要设置 `bug` 字段（`bug` 字段仅用于缺陷修复卡，需求拆卡不要使用 type: bugfix）',
  '',
  '## 拆分约束',
  '- 若需求涉及接口/共享类型/路由/错误码，第一张卡应为 `type: contract` 的契约卡（放第 1 波）。',
  '- 垂直切片：每张卡是一个可独立合并、可独立验证的垂直切片，不要按「先库、再接口、再前端」横切。',
  '- 同波（同层）并行卡的 `write_scope` 不得相交；共享文件（如路由总表、package.json、CHANGELOG.md）归契约卡或最后的集成卡。',
  '- 每卡单一目的；AC 与正文中的验收标准一致；正文建议包含：目标与背景、实现要点、边界与失败路径、验证方式。',
  '- 依赖关系必须无环；不要依赖不存在的卡 ID。',
  '',
  '## 输出与提交方式（必须按此执行，否则需求页会一直等待）',
  '- 把多卡 Markdown 直接写入 `.gatelane/requirements/<需求ID>/split-result.md`（推荐）；或先写入临时文件再执行 `gatelane requirement submit-split <需求ID> <file>`。',
  '- **不要**直接执行 `gatelane card import ...` / `--requirement` 把卡片写进任务卡目录：那样不会出现在需求页的「拆卡结果」中，看板会一直显示等待。',
  '- split-result.md 中只放多卡 Markdown（可带总标题与末尾依赖分层说明；每张卡之间用空行分隔）。',
  '- 提交后看板需求页每 1.5 秒自动检查，也可点「刷新」立即读取。',
].join('\n');

export interface SplitPacketInput {
  meta: Pick<RequirementMeta, 'id' | 'title' | 'project'>;
  content: string;
  projectFolder: string;
  projectName?: string;
  /** Instructions text (requirement-specific template) overriding the builtin constraints. */
  promptTemplate?: string | null;
  /** Existing project card ids that generated cards must not collide with. */
  existingCardIds?: string[];
  now?: Date;
}

export function buildSplitPacket(input: SplitPacketInput): string {
  const { meta } = input;
  const projectLabel = input.projectName ? `${input.projectName}（${meta.project}）` : meta.project;
  const instructions = (input.promptTemplate ?? '').trim() || BUILTIN_SPLIT_INSTRUCTIONS;
  const lines: string[] = [];
  lines.push(`# 拆卡指令包 · ${meta.title}（${meta.id}）`);
  lines.push('');
  lines.push('> 把本文件交给 Agent（例如 TRAE），要求其按下方约束输出可直接导入的多卡 Markdown；由人工审阅修改后再导入。');
  lines.push('');
  lines.push('## 需求信息');
  lines.push('');
  lines.push(`- 需求 ID：${meta.id}`);
  lines.push(`- 需求标题：${meta.title}`);
  lines.push(`- 目标项目：${projectLabel}`);
  lines.push(`- 项目文件夹：${input.projectFolder}`);
  lines.push(`- 需求文档：.gatelane/requirements/${meta.id}/requirement.md`);
  lines.push('');
  lines.push('## 需求文档（已确认）');
  lines.push('');
  lines.push(input.content.trim() || '（空）');
  lines.push('');
  lines.push('## 拆卡约束');
  lines.push('');
  lines.push(instructions);
  lines.push('');
  if (input.existingCardIds && input.existingCardIds.length) {
    lines.push('## 项目已有任务卡 ID（新卡 ID 必须避开，不可复用）');
    lines.push('');
    lines.push(`- ${input.existingCardIds.join('、')}`);
    lines.push('- 本次拆出的所有卡片 ID 不得与上述 ID 重复，也不得照抄指令包中的任何示例 ID。');
    lines.push('');
  }
  lines.push('## 输出与导入方式');
  lines.push('');
  lines.push(`- 输出：多卡 Markdown，每张卡以 \`---\` frontmatter 开头；frontmatter 的 \`requirement\` 可省略（系统提交时会自动写入 \`requirement: ${meta.id}\`），若填写必须等于 \`${meta.id}\`。`);
  lines.push(`- **不要照抄本指令包里的示例骨架**；正式卡片必须使用与目标项目已有卡不冲突的 ID。`);
  lines.push(`- 方式 A（推荐，无需复制粘贴）：把拆卡结果写入 \`.gatelane/requirements/${meta.id}/split-result.md\`（或执行 \`gatelane requirement submit-split ${meta.id} <file.md>\`），看板需求页会自动列出候选任务卡，直接勾选并审核后导入。`);
  lines.push(`- 方式 B：\`gatelane requirement import-cards ${meta.id} --select <卡ID,...>\` 只导入拆卡结果中被选中的卡片。`);
  lines.push(`- **不要直接执行 \`gatelane card import\` 导入卡片文件**（请只提交 split-result.md）；人工勾选导入后系统才会把卡片文件写入：${input.projectFolder}/.gatelane/cards/<id>-<slug>.md。`);
  lines.push('- 导入后：在看板里审阅/编辑任务卡 → 编辑 DAG → 点击「开始执行」。');
  return lines.join('\n') + '\n';
}
