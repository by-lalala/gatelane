/**
 * Requirement AI optimization helpers.
 * Pure, deterministic built-in template enhancer + prompt builder for external AI commands.
 */

export interface OptimizeInput {
  title: string;
  project: string;
  projectName?: string;
  content: string;
}

interface Section {
  title: string;
  content: string;
}

interface ParsedDoc {
  preamble: string;
  sections: Section[];
}

function splitSections(md: string): ParsedDoc {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const preamble: string[] = [];
  const sections: Section[] = [];
  let cur: Section | null = null;
  for (const line of lines) {
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    if (h2) {
      if (cur) sections.push(cur);
      cur = { title: h2[1].replace(/^\d+[.、]\s*/, '').trim(), content: '' };
      continue;
    }
    if (line.match(/^#\s+/)) {
      // drop top-level title; meta.title is the source of truth
      continue;
    }
    if (cur) cur.content += line + '\n';
    else preamble.push(line);
  }
  if (cur) sections.push(cur);
  return { preamble: preamble.join('\n').trim(), sections };
}

function bulletsOf(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const b = line.match(/^(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (b) {
      const item = b[1].trim();
      if (item) out.push(item);
    }
  }
  return out;
}

function plainLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('>') && !l.startsWith('|') && !l.startsWith('<!--'));
}

function isEmptyOrPlaceholder(content: string): boolean {
  const t = content.replace(/\s+/g, '');
  if (!t) return true;
  if (/^(\.\.\.|…+|待补充|待填写|todo|tbd|（.*）|\(.*\))+$/i.test(t)) return true;
  return false;
}

type Kind = 'background' | 'goal' | 'nonGoal' | 'scope' | 'acceptance' | 'boundary' | 'questions';

function classify(title: string): Kind | null {
  if (/非目标|不做什么|范围之外/.test(title)) return 'nonGoal';
  if (/背景|现状|痛点/.test(title)) return 'background';
  if (/验收/.test(title)) return 'acceptance';
  if (/待确认|未决|风险|假设|开放问题/.test(title)) return 'questions';
  if (/目标/.test(title)) return 'goal';
  if (/功能|范围|用户故事|场景|需求详情/.test(title)) return 'scope';
  if (/边界|异常|错误|兼容/.test(title)) return 'boundary';
  return null;
}

const CANONICAL: { kind: Kind; title: string }[] = [
  { kind: 'background', title: '背景与问题' },
  { kind: 'goal', title: '目标' },
  { kind: 'nonGoal', title: '非目标' },
  { kind: 'scope', title: '功能范围（用户故事）' },
  { kind: 'acceptance', title: '验收标准' },
  { kind: 'boundary', title: '边界与异常' },
  { kind: 'questions', title: '待确认问题' },
];

/**
 * Deterministic local optimizer: keeps the user's existing sections, fills missing / placeholder
 * sections with reviewable drafts derived from the requirement content. The result is always a
 * draft awaiting human review (not auto-confirmed).
 */
export function optimizeRequirementBuiltin(input: OptimizeInput): string {
  const { title, project } = input;
  const projectLabel = input.projectName ? `${input.projectName}（${project}）` : project;
  const doc = splitSections(input.content ?? '');
  const existing = new Map<Kind, Section>();
  const extras: Section[] = [];
  for (const s of doc.sections) {
    const k = classify(s.title);
    if (k && !existing.has(k)) {
      existing.set(k, { title: s.title, content: s.content.trim() });
    } else {
      extras.push(s);
    }
  }
  const sourceLines = [...bulletsOf(doc.preamble), ...bulletsOf(input.content ?? '')].filter((l) => l.length >= 2);
  const plain = [...plainLines(doc.preamble), ...plainLines(doc.sections.map((s) => s.content).join('\n'))];
  const unique = (arr: string[], max: number): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of arr) {
      const k = s.replace(/\s+/g, ' ').slice(0, 80);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(s);
      if (out.length >= max) break;
    }
    return out;
  };
  const keywords = unique(sourceLines, 4);
  const summaryLine = unique(plain, 1)[0] ?? title;

  const fill: Record<Kind, () => string> = {
    background: () => {
      return [
        `- ${summaryLine}（请补充：当前痛点、发生频率、影响范围，以及不做这件事的代价）`,
        `- 目标项目：${projectLabel}`,
      ].join('\n');
    },
    goal: () => {
      const items = keywords.length ? keywords.slice(0, 4) : [`完成「${title}」并通过下方验收标准`];
      return items.map((l) => `- ${l}`).join('\n');
    },
    nonGoal: () =>
      ['- 与「' + title + '」没有直接关系的功能扩展', '- 不在本次目标项目中的其他模块改造', '- （请确认：明确不做的事项）'].join('\n'),
    scope: () => {
      const items = keywords.length ? keywords.slice(0, 3) : [title];
      const lines: string[] = [];
      for (const it of items) {
        lines.push(`- 作为目标用户，我希望能够：${it}（请改写为「作为…我希望…以便…」）`);
      }
      if (!lines.length) lines.push(`- 作为目标用户，我希望完成：${title}`);
      return lines.join('\n');
    },
    acceptance: () => {
      const items = keywords.length ? keywords.slice(0, 3) : [title];
      const lines = items.map(
        (it) => `- Given 前置条件（请补充） When ${it.replace(/[。.]$/, '')} Then 结果可被观察和验证（请细化为可判定描述）`,
      );
      lines.push('- Given 输入缺失或非法 When 用户提交 Then 返回明确错误提示且不破坏已有数据');
      return lines.join('\n');
    },
    boundary: () =>
      [
        '- 空输入 / 超长内容 / 非法格式：给出明确提示，不写入脏数据',
        '- 无权限或未登录：拒绝操作并提示所需角色',
        '- 重复提交 / 并发操作：保持幂等或给出冲突提示',
        '- 依赖服务失败或超时：失败可恢复，保留原有数据',
      ].join('\n'),
    questions: () =>
      [
        `- 目标项目「${projectLabel}」的现状、接口与数据约束是否已确认？`,
        `- 「${title}」的验收标准是否全部可判定、无主观词？`,
        '- 是否需要兼容旧数据或旧接口？是否有限期要求？',
      ].join('\n'),
  };

  const lines: string[] = [];
  lines.push(`# ${title}`);
  lines.push('');
  lines.push('> AI 优化补充（内置模板增强）：请人工审阅、修改并确认后再提交拆卡。');
  lines.push('');
  let added = 0;
  for (const c of CANONICAL) {
    const found = existing.get(c.kind);
    const heading = found ? found.title : c.title;
    let content = found && !isEmptyOrPlaceholder(found.content) ? found.content : '';
    if (!content) {
      content = fill[c.kind]();
      added++;
    }
    lines.push(`## ${heading}`);
    lines.push('');
    lines.push(content);
    lines.push('');
  }
  for (const ex of extras) {
    lines.push(`## ${ex.title}`);
    lines.push('');
    lines.push(ex.content || '（待补充）');
    lines.push('');
  }
  if (added === 0) {
    // still note that nothing structural was added; keeps output deterministic & informative
    lines.push('> 说明：原有章节结构完整，本次未新增章节；请人工复核目标、验收标准与边界描述。');
    lines.push('');
  }
  return lines.join('\n').trimEnd() + '\n';
}

/** Prompt for an external AI command / host agent to optimize the requirement document. */
export function buildOptimizePrompt(input: OptimizeInput): string {
  const { title, project } = input;
  return [
    '# 任务：优化开发需求文档',
    '',
    `请把下面的需求草稿补充完善为一份可直接进入评审的开发需求文档，目标项目为「${project}」，标题为「${title}」。`,
    '',
    '## 硬性要求',
    '- 保留原始需求中的全部业务意图，不得删减或编造未给出的业务规则；不确定处标注「待确认」。',
    '- 按以下章节输出：背景与问题、目标、非目标、功能范围（用户故事）、验收标准、边界与异常、待确认问题。',
    '- 验收标准必须可判定（Given/When/Then 或可观察结果），禁止主观词（良好、快速、稳定、友好等）。',
    '- 只输出优化后的 Markdown 文档正文（以 `# 标题` 开头），不要输出解释过程。',
    '',
    '## 原始需求草稿',
    '',
    input.content?.trim() || `# ${title}\n\n（原始草稿为空，请基于标题补充需求文档草案，并标注待确认问题。）`,
    '',
  ].join('\n');
}

export function aiOptimizerLabel(optimizer: string | null | undefined): string {
  if (optimizer === 'command') return '外部 AI 命令';
  if (optimizer === 'builtin') return '内置模板增强';
  return optimizer ?? '';
}
