import { parse as parseYaml } from 'yaml';
import { normalizeSkillTags } from './model';

export interface SkillSourceExcerpt {
  kind: 'requirement' | 'card';
  id: string;
  title: string;
  markdown: string;
}

export interface SkillAiContext {
  mode: 'optimize' | 'distill';
  id?: string;
  name?: string;
  description?: string;
  tags?: string[];
  body?: string;
  instruction?: string;
  sources?: SkillSourceExcerpt[];
  projectName?: string;
  workspaceName?: string;
}

export interface SkillAiDraft {
  name: string;
  description: string;
  tags: string[];
  body: string;
}

export interface SkillAiBuiltinResult extends SkillAiDraft {
  note: string;
}

const MAX_SOURCE_CHARS = 6000;

function excerpt(text: string, max = MAX_SOURCE_CHARS): string {
  const t = String(text ?? '').replace(/\r\n/g, '\n').trim();
  return t.length > max ? `${t.slice(0, max)}\n…（已截断）` : t;
}

function stripFrontmatter(markdown: string): { data: any; body: string } {
  const text = String(markdown ?? '').replace(/\r\n/g, '\n');
  const m = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!m) return { data: {}, body: text };
  let data: any = {};
  try {
    data = parseYaml(m[1] ?? '') ?? {};
  } catch {
    data = {};
  }
  return { data: data && typeof data === 'object' && !Array.isArray(data) ? data : {}, body: text.slice(m[0].length) };
}

/** Extract headings / bullets from a requirement document. */
function requirementHighlights(content: string, maxLines = 10): string[] {
  const out: string[] = [];
  for (const raw of String(content ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const l = raw.trim();
    if (!l) continue;
    if (/^#{1,4}\s+/.test(l) || /^[-*]\s+/.test(l) || /^\d+[.)]\s+/.test(l)) {
      if (l.startsWith('|')) continue;
      out.push(l.slice(0, 160));
      if (out.length >= maxLines) break;
    }
  }
  return out;
}

/** Extract practical constraints from a task card file (frontmatter + body). */
function cardHighlights(markdown: string): string[] {
  const { data, body } = stripFrontmatter(markdown);
  const out: string[] = [];
  const type = String(data.type ?? '').trim();
  const risk = String(data.risk ?? '').trim();
  const size = String(data.size ?? '').trim();
  if (type || risk || size) out.push(`- 卡片属性：类型 ${type || '—'} · 风险 ${risk || '—'} · 规模 ${size || '—'}`);
  if (Array.isArray(data.write_scope) && data.write_scope.length) {
    out.push(`- 写入范围：${data.write_scope.map(String).join('、')}`);
  }
  if (Array.isArray(data.acceptance)) {
    for (const ac of data.acceptance.slice(0, 6)) {
      if (ac && typeof ac === 'object' && ac.text) out.push(`- [ ] ${String(ac.id ?? 'AC')}：${String(ac.text)}`);
    }
  }
  if (Array.isArray(data.verify_commands) && data.verify_commands.length) {
    out.push(`- 验证命令：${data.verify_commands.map(String).join('；')}`);
  }
  if (Array.isArray(data.out_of_scope) && data.out_of_scope.length) {
    out.push(`- 不做清单：${data.out_of_scope.map(String).join('、')}`);
  }
  let bodyPoints = 0;
  for (const raw of body.split('\n')) {
    const l = raw.trim();
    if (!l) continue;
    if (/^#{1,4}\s+/.test(l) || /^[-*]\s+/.test(l)) {
      out.push(l.slice(0, 160));
      bodyPoints++;
      if (bodyPoints >= 4) break;
    }
  }
  return out;
}

/** Prompt for external AI command: ask for a complete SKILL.md (frontmatter + markdown body). */
export function buildSkillAiPrompt(ctx: SkillAiContext): string {
  const lines: string[] = [];
  lines.push('# GateLane Skill 生成 / 优化任务', '');
  if (ctx.mode === 'distill') {
    lines.push('请从下面的需求文档与任务卡中蒸馏出一个可复用的 Skill（面向 Agent 的操作指南）：提炼目标、流程步骤、约束、验收标准与检查清单，不要照抄大段原文。');
  } else {
    lines.push('请补充优化现有 Skill：保留有效内容，补全缺失章节，让步骤可执行、检查清单可判定，语言简洁。');
  }
  lines.push(
    '',
    '## 输出格式要求',
    '只输出一份完整的 SKILL.md Markdown（可放在 ```markdown 代码块中），不要输出额外解释：',
    '---',
    'id: <小写字母开头，仅含小写字母/数字/-，≤48 字符>',
    'name: <显示名称>',
    'description: <一句话说明适用场景>',
    'tags: [tag1, tag2]',
    '---',
    '',
    '# <标题>',
    '## 何时使用',
    '## 输入',
    '## 步骤',
    '## 检查清单',
    '## 注意事项',
    '',
  );
  if (ctx.instruction?.trim()) {
    lines.push('## 用户补充要求', ctx.instruction.trim(), '');
  }
  if (ctx.mode === 'optimize') {
    lines.push(
      '## 当前 Skill',
      `id: ${ctx.id ?? ''}`,
      `name: ${ctx.name ?? ''}`,
      `description: ${ctx.description ?? ''}`,
      `tags: ${(ctx.tags ?? []).join(', ')}`,
      '',
      '```markdown',
      excerpt(ctx.body ?? '', 12000),
      '```',
      '',
    );
  }
  if (ctx.mode === 'distill') {
    lines.push('## 来源材料');
    if (ctx.workspaceName || ctx.projectName) {
      lines.push(`工作台：${ctx.workspaceName ?? '—'} · 项目：${ctx.projectName ?? '—'}`);
    }
    for (const s of ctx.sources ?? []) {
      lines.push('', `### [${s.kind === 'requirement' ? '需求' : '任务卡'}] ${s.id} · ${s.title}`, '', excerpt(s.markdown));
    }
    lines.push('');
  }
  return lines.join('\n') + '\n';
}

/** Deterministic offline distillation draft (used when workspace.ai.command is not configured). */
export function distillSkillBuiltin(ctx: SkillAiContext): SkillAiBuiltinResult {
  const sources = ctx.sources ?? [];
  const reqSources = sources.filter((s) => s.kind === 'requirement');
  const cardSources = sources.filter((s) => s.kind === 'card');
  const name =
    (ctx.name ?? '').trim() ||
    (reqSources[0]?.title ? `${reqSources[0].title} · Skill` : cardSources[0]?.title ? `${cardSources[0].title} · Skill` : '蒸馏 Skill');
  const ids = sources.map((s) => s.id);
  const description =
    (ctx.description ?? '').trim() ||
    `从 ${sources.length} 个来源蒸馏（${ids.slice(0, 4).join('、')}${ids.length > 4 ? ' 等' : ''}）的可复用流程与约束。`;
  const tags = normalizeSkillTags([...(ctx.tags ?? []).filter((t) => t !== 'distilled'), 'distilled']);
  const lines: string[] = [];
  lines.push(`# ${name}`, '');
  lines.push('> 由 GateLane 从所选需求 / 任务卡蒸馏生成的内置草稿，请人工审阅、修改后保存；可在 workspace.yaml 配置 ai.command 接入外部 AI 获得更精细的结果。', '');
  if (ctx.instruction?.trim()) {
    lines.push('## 用户要求', ctx.instruction.trim(), '');
  }
  lines.push('## 何时使用');
  if (reqSources.length) lines.push(`- 涉及需求：${reqSources.map((s) => `${s.id} ${s.title}`).join('；')}`);
  if (cardSources.length) lines.push(`- 涉及任务卡：${cardSources.map((s) => `${s.id} ${s.title}`).join('；')}`);
  lines.push('');
  lines.push('## 来源清单');
  for (const s of sources) lines.push(`- ${s.kind === 'requirement' ? '需求' : '任务卡'} \`${s.id}\` · ${s.title}`);
  lines.push('');
  if (reqSources.length) {
    lines.push('## 需求要点');
    for (const s of reqSources) {
      lines.push(`### ${s.id} · ${s.title}`);
      const hi = requirementHighlights(s.markdown);
      if (hi.length) {
        for (const l of hi) lines.push(l.startsWith('#') || l.startsWith('-') || /^\d+[.)]/.test(l) ? l : `- ${l}`);
      } else {
        lines.push('- （需求内容为空或无可提取要点）');
      }
      lines.push('');
    }
  }
  if (cardSources.length) {
    lines.push('## 任务卡经验');
    for (const s of cardSources) {
      lines.push(`### ${s.id} · ${s.title}`);
      const hi = cardHighlights(s.markdown);
      if (hi.length) {
        for (const l of hi) lines.push(l.startsWith('#') || l.startsWith('-') ? l : `- ${l}`);
      } else {
        lines.push('- （任务卡正文无可提取要点）');
      }
      lines.push('');
    }
  }
  lines.push('## 步骤');
  lines.push('1. 阅读上述来源需求与任务卡，确认目标、写入范围与不做清单。');
  lines.push('2. 按任务卡验收标准逐项实现并补充测试，不超出约定写入范围。');
  lines.push('3. 运行验证命令并保留真实证据，确认所有验收项通过后再交付。');
  lines.push('');
  lines.push('## 检查清单');
  lines.push('- [ ] 改动未超出约定写入范围');
  lines.push('- [ ] 验收标准逐条可判定且有验证证据');
  lines.push('- [ ] 覆盖失败与边界场景，未跳过测试');
  lines.push('');
  lines.push('## 注意事项');
  if (ctx.instruction?.trim()) lines.push(`- ${ctx.instruction.trim()}`);
  lines.push('- 本文件为离线内置草稿，建议人工补充项目专属约定。');
  lines.push('');
  return { name, description, tags, body: lines.join('\n'), note: '内置模板蒸馏（未配置 workspace.ai.command）' };
}

/** Deterministic offline optimization: preserves the original body and fills missing sections. */
export function optimizeSkillBuiltin(ctx: SkillAiContext): SkillAiBuiltinResult {
  const name = (ctx.name ?? '').trim() || 'AI 优化 Skill';
  const description = (ctx.description ?? '').trim() || `围绕「${name}」的可复用操作指南。`;
  const tags = normalizeSkillTags(ctx.tags ?? []);
  const original = String(ctx.body ?? '').replace(/\r\n/g, '\n').trim();
  const parts: string[] = [];
  parts.push(original || `# ${name}`);
  const has = (re: RegExp) => re.test(original);
  const additions: string[] = [];
  if (original && !has(/^#\s+/m)) additions.push(`# ${name}`, '');
  if (!has(/何时使用|适用场景|使用场景/)) additions.push('## 何时使用', `- ${description}`, '');
  if (!has(/##\s*输入/)) additions.push('## 输入', '- 相关需求 / 任务卡 / 代码上下文', '- 约束与验收标准', '');
  if (!has(/##\s*步骤|##\s*执行步骤|##\s*流程/)) {
    additions.push('## 步骤', '1. 明确目标与边界（范围、不做清单）。', '2. 按最小改动实现并补充测试。', '3. 运行验证命令并检查验收标准。', '');
  }
  if (!has(/检查清单|验收|自检/)) {
    additions.push('## 检查清单', '- [ ] 每项验收标准都有证据', '- [ ] 未超出写入范围', '- [ ] 测试通过且未跳过', '');
  }
  if (!has(/注意事项|注意/)) additions.push('## 注意事项', '- 只信真实证据，不伪造验证结果。', '');
  if (ctx.instruction?.trim()) additions.push('## 补充优化说明（AI 建议）', `- ${ctx.instruction.trim()}`, '');
  if (!additions.length) additions.push('## 补充优化说明（AI 建议）', '- 未发现缺失章节；请人工核对步骤与检查清单是否可执行。', '');
  const body = [parts.join('\n'), '', ...additions].join('\n').trimEnd() + '\n';
  return { name, description, tags, body, note: '内置模板补充（未配置 workspace.ai.command）' };
}
