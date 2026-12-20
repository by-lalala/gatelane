export type BugStatus = 'new' | 'confirmed' | 'analyzing' | 'fixing' | 'verifying' | 'closed' | 'rejected' | 'duplicate' | 'wontfix';

export const BUG_STATUSES: BugStatus[] = ['new', 'confirmed', 'analyzing', 'fixing', 'verifying', 'closed', 'rejected', 'duplicate', 'wontfix'];

export const BUG_STATUS_LABELS: Record<BugStatus, string> = {
  new: '待分诊',
  confirmed: '已确认',
  analyzing: '复现定位',
  fixing: '修复中',
  verifying: '待验证',
  closed: '已关闭',
  rejected: '已拒绝',
  duplicate: '重复',
  wontfix: '暂不修复',
};

export const BUG_ACTIVE_STATUSES: BugStatus[] = ['new', 'confirmed', 'analyzing', 'fixing', 'verifying'];

export type BugSeverity = 'S1' | 'S2' | 'S3' | 'S4';

export const BUG_SEVERITIES: BugSeverity[] = ['S1', 'S2', 'S3', 'S4'];

export const BUG_SEVERITY_LABELS: Record<BugSeverity, string> = {
  S1: 'S1 阻塞',
  S2: 'S2 严重',
  S3: 'S3 一般',
  S4: 'S4 轻微',
};

export type BugFixMode = 'standard' | 'hotfix';

export const BUG_FIX_MODES: BugFixMode[] = ['standard', 'hotfix'];

export const BUG_FIX_MODE_LABELS: Record<BugFixMode, string> = {
  standard: '标准修复',
  hotfix: '紧急修复',
};

export type BugRootCauseCategory = 'code' | 'boundary' | 'concurrency' | 'data' | 'config' | 'dependency' | 'regression' | 'other';

export const BUG_ROOT_CAUSE_CATEGORIES: BugRootCauseCategory[] = [
  'code',
  'boundary',
  'concurrency',
  'data',
  'config',
  'dependency',
  'regression',
  'other',
];

export const BUG_ROOT_CAUSE_LABELS: Record<BugRootCauseCategory, string> = {
  code: '代码逻辑',
  boundary: '边界条件',
  concurrency: '并发竞争',
  data: '数据问题',
  config: '配置问题',
  dependency: '依赖问题',
  regression: '回归引入',
  other: '其他',
};

export const BUG_ID_RE = /^bug-\d{4,}$/;

export const BUG_FILES = {
  bug: 'bug.md',
  dag: 'dag.yaml',
  dagLayout: 'dag.layout.json',
} as const;

export const BUG_SECTION_HEADINGS = {
  phenomenon: '现象与影响',
  reproSteps: '复现步骤',
  expectedActual: '期望与实际',
  environmentEvidence: '环境与证据',
  rootCauseAnalysis: '根因分析',
  fixPlan: '修复与回归方案',
} as const;

export interface BugMeta {
  id: string;
  title: string;
  /** Owning project id (workspace folder-based project). */
  project: string;
  status: BugStatus;
  severity: BugSeverity;
  fixMode: BugFixMode;
  owner: string;
  reporter: string;
  environment: string;
  affectedVersion: string;
  fixedVersion: string | null;
  rootCauseCategory: BugRootCauseCategory | null;
  rootCause: string;
  reproVerified: boolean;
  reproCommand: string;
  requirement: string | null;
  branch: string | null;
  branchMergedAt: string | null;
  mergeCommit: string | null;
  acceptedBy: string | null;
  acceptedAt: string | null;
  duplicateOf: string | null;
  closeReason: string;
  linkedCards: string[];
  reopenedCount: number;
  ddl: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  confirmedAt?: string | null;
}

export interface Bug extends BugMeta {
  /** Markdown body (frontmatter excluded). */
  content: string;
  raw: string;
  filePath: string;
  data: Record<string, any>;
}

export interface BugSections {
  phenomenon: string;
  reproSteps: string;
  expectedActual: string;
  environmentEvidence: string;
  rootCauseAnalysis: string;
  fixPlan: string;
  /** Any other headings kept verbatim when sections are rewritten. */
  extra: { heading: string; body: string }[];
}

export function defaultBugContent(title = ''): string {
  return [
    `# ${title || '缺陷单'}`,
    '',
    '## 现象与影响',
    '',
    '（待补充）',
    '',
    '## 复现步骤',
    '',
    '（待补充）',
    '',
    '## 期望与实际',
    '',
    '- 期望：',
    '- 实际：',
    '',
    '## 环境与证据',
    '',
    '（待补充）',
    '',
    '## 根因分析',
    '',
    '（待补充）',
    '',
    '## 修复与回归方案',
    '',
    '（待补充）',
    '',
  ].join('\n');
}

function headingKey(heading: string): keyof typeof BUG_SECTION_HEADINGS | null {
  const h = heading.trim();
  for (const [key, value] of Object.entries(BUG_SECTION_HEADINGS) as [keyof typeof BUG_SECTION_HEADINGS, string][]) {
    if (h === value || h.includes(value)) return key;
  }
  return null;
}

/** Split a bug markdown body into standard sections while keeping unknown sections. */
export function readBugSections(content: string): BugSections {
  const empty: BugSections = {
    phenomenon: '',
    reproSteps: '',
    expectedActual: '',
    environmentEvidence: '',
    rootCauseAnalysis: '',
    fixPlan: '',
    extra: [],
  };
  const text = (content ?? '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const buckets: { heading: string; key: keyof typeof BUG_SECTION_HEADINGS | null; lines: string[] }[] = [];
  let current: { heading: string; key: keyof typeof BUG_SECTION_HEADINGS | null; lines: string[] } | null = null;
  for (const line of lines) {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (m) {
      current = { heading: m[1], key: headingKey(m[1]), lines: [] };
      buckets.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  for (const b of buckets) {
    const body = b.lines.join('\n').trim();
    if (b.key) empty[b.key] = body;
    else empty.extra.push({ heading: b.heading, body });
  }
  return empty;
}

/** Parse "- 期望：xxx" / "- 实际：yyy" lines from the 期望与实际 section. */
export function readExpectedActual(section: string): { expected: string; actual: string; filled: boolean } {
  let expected = '';
  let actual = '';
  for (const line of (section ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const em = /^\s*[-*]?\s*(?:期望(?:结果)?)\s*[:：]\s*(.*)$/.exec(line);
    if (em) expected = em[1].trim();
    const am = /^\s*[-*]?\s*(?:实际(?:结果)?)\s*[:：]\s*(.*)$/.exec(line);
    if (am) actual = am[1].trim();
  }
  return { expected, actual, filled: isSectionFilled(expected) && isSectionFilled(actual) };
}

export function isSectionFilled(text: string | null | undefined): boolean {
  const raw = String(text ?? '').replace(/\r\n/g, '\n');
  const cleaned = raw
    .replace(/[（(]\s*待补充\s*[)）]/g, '')
    .replace(/^[\s\-*#>]+$/gm, '')
    .replace(/^\s*[-*]?\s*(?:期望(?:结果)?|实际(?:结果)?)\s*[:：]\s*$/gm, '')
    .trim();
  return cleaned.length > 0;
}

export function renderExpectedActual(expected: string, actual: string): string {
  return `- 期望：${String(expected ?? '').trim()}\n- 实际：${String(actual ?? '').trim()}`;
}

/** Rewrite selected standard sections of a bug body; other sections and ordering stay untouched. */
export function updateBugSections(
  content: string,
  updates: Partial<Record<keyof typeof BUG_SECTION_HEADINGS, string>>,
): string {
  const text = (content ?? '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  // Find where the intro (before the first ## heading) ends.
  const firstHeading = lines.findIndex((l) => /^##\s+/.test(l));
  const intro = firstHeading < 0 ? lines : lines.slice(0, firstHeading);
  const blocks: { heading: string; key: keyof typeof BUG_SECTION_HEADINGS | null; lines: string[] }[] = [];
  let current: (typeof blocks)[number] | null = null;
  for (const line of firstHeading < 0 ? [] : lines.slice(firstHeading)) {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (m) {
      current = { heading: m[1], key: headingKey(m[1]), lines: [line] };
      blocks.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  for (const [key, heading] of Object.entries(BUG_SECTION_HEADINGS) as [keyof typeof BUG_SECTION_HEADINGS, string][]) {
    if (updates[key] === undefined) continue;
    const existing = blocks.find((b) => b.key === key);
    const rendered = [`## ${heading}`, '', String(updates[key]).replace(/\r\n/g, '\n').trim(), ''];
    if (existing) existing.lines = rendered;
    else blocks.push({ heading, key, lines: rendered });
  }
  const out: string[] = [...intro];
  if (out.length && !/^\s*$/.test(out[out.length - 1])) out.push('');
  for (const b of blocks) {
    if (out.length && out[out.length - 1] !== '') out.push('');
    const body = b.lines.slice();
    while (body.length && body[body.length - 1].trim() === '') body.pop();
    out.push(...body);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
