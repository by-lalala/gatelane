import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import type { Command } from 'commander';
import { projectPaths } from '../../adapters/fs/project';
import { ensureDir, fileExists, writeFileAtomic } from '../../adapters/fs/atomic';
import { readTemplate, renderTemplateVars, templatesDir, syncPromptTemplates } from '../../adapters/prompts';
import { installHooks } from '../../adapters/git/hooks';
import { renderGatelaneWorkflow } from '../../adapters/ci/githubAction';
import { loadProject } from '../helpers';
import { emit } from '../../shared/output';
import { paint } from '../../shared/logger';
import { GatelaneError } from '../../shared/errors';
import { isGitRepo } from '../../adapters/git/git';

const INIT_DIRS = [
  'specs',
  'cards',
  'bugs',
  'plans',
  'evidence',
  'runtime',
  path.join('runtime', 'agents'),
  path.join('runtime', 'flows'),
  'flows',
  'prompts',
  'generated',
  'metrics',
  'retro',
  'archive',
];

const GITIGNORE_LINES = [
  '.gatelane/generated/',
  '.gatelane/runtime/',
  '.gatelane/evidence/*/verify.json',
  '.gatelane/metrics/snapshot.md',
];

export const AGENTS_BEGIN = '<!-- gatelane:begin -->';
export const AGENTS_END = '<!-- gatelane:end -->';

export function agentsBlock(): string {
  return [
    AGENTS_BEGIN,
    '## gatelane 工作流摘要',
    '',
    '- 命令：`init` · `spec new/check/approve/revise/show` · `card new/check/import/list/show/move` · `plan show/approve` · `dag build/show/check` · `next` · `dispatch` · `verify` · `ac confirm` · `gate pr` · `review record` · `status` · `archive --done` · `metrics` · `retro` · `agent report/list/watch` · `board` · `flow list/check/start/status/advance/abort` · `hooks install` · `ci init` · `prompts sync`',
    '- 目录：`.gatelane/` 下 `specs/`（冻结规格）、`cards/`（任务卡）、`plans/`（人审计划）、`evidence/`（验证证据）、`flows/`（AgentFlow 模板）、`prompts/`（Prompt 模板）、`metrics/events.jsonl`（事件日志，只追加）、`generated/` 与 `runtime/`（生成物与运行态，不提交）',
    '- 约定：先 `spec approve` 冻结规格再拆卡；只改任务卡 `write_scope` 内的文件；`verify` 证据绑定当前 HEAD；不删/不跳过测试；不改契约与依赖；门禁通过前不声称完成',
    '- 门禁：`gatelane verify <id>` → `gatelane gate pr --card <id>`；block 级违反阻断合并，豁免必须 `--override <rule> --reason <text> --by <name>` 留痕',
    AGENTS_END,
  ].join('\n');
}

export function upsertAgentsBlock(existing: string | null): { content: string; action: 'created' | 'appended' | 'updated' } {
  const block = agentsBlock();
  if (existing === null) {
    return { content: `# AGENTS.md\n\n${block}\n`, action: 'created' };
  }
  const re = new RegExp(`${AGENTS_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${AGENTS_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  if (re.test(existing)) {
    return { content: existing.replace(re, block), action: 'updated' };
  }
  const sep = existing.endsWith('\n') ? '\n' : '\n\n';
  return { content: `${existing}${sep}${block}\n`, action: 'appended' };
}

export function appendGitignore(existing: string | null): { content: string; added: string[] } {
  const lines = existing ? existing.split(/\r?\n/) : [];
  const set = new Set(lines.map((l) => l.trim()));
  const added: string[] = [];
  for (const l of GITIGNORE_LINES) {
    if (!set.has(l)) {
      added.push(l);
    }
  }
  if (!added.length) return { content: existing ?? '', added };
  const base = existing && existing.length ? (existing.endsWith('\n') ? existing : existing + '\n') : '';
  const suffix = added.join('\n') + '\n';
  return { content: base + suffix, added };
}

export async function runInit(root: string, opts: { withHooks?: boolean; withAction?: boolean } = {}): Promise<Record<string, unknown>> {
  const paths = projectPaths(root);
  for (const d of INIT_DIRS) await ensureDir(path.join(paths.gatelane, d));

  // config.yaml
  let configCreated = false;
  if (!(await fileExists(paths.config))) {
    const tpl = await readTemplate('config.yaml');
    const content = tpl.replace(/^(\s*name:\s*)order-service\s*$/m, `$1${path.basename(root)}`);
    await writeFileAtomic(paths.config, content);
    configCreated = true;
  }

  // prompts
  const promptsRes = await syncPromptTemplates(paths.prompts);

  // flows
  const flowTemplatesDir = path.join(templatesDir(), 'flows');
  const flowCopied: string[] = [];
  const flowSkipped: string[] = [];
  if (fsSync.existsSync(flowTemplatesDir)) {
    for (const name of (await fs.readdir(flowTemplatesDir)).filter((n) => n.endsWith('.yaml')).sort()) {
      const dest = path.join(paths.flows, name);
      if (fsSync.existsSync(dest)) {
        flowSkipped.push(name);
        continue;
      }
      await fs.writeFile(dest, await fs.readFile(path.join(flowTemplatesDir, name), 'utf8'), 'utf8');
      flowCopied.push(name);
    }
  }

  // events.jsonl (committed, append-only)
  if (!(await fileExists(paths.events))) await writeFileAtomic(paths.events, '');

  // AGENTS.md
  const existingAgents = await fs.readFile(paths.agentsMd, 'utf8').catch(() => null);
  const agentsRes = upsertAgentsBlock(existingAgents);
  if (agentsRes.action !== 'updated' || existingAgents !== agentsRes.content) {
    await writeFileAtomic(paths.agentsMd, agentsRes.content);
  }

  // .gitignore
  const existingGi = await fs.readFile(paths.gitignore, 'utf8').catch(() => null);
  const gi = appendGitignore(existingGi);
  if (gi.added.length) await writeFileAtomic(paths.gitignore, gi.content);

  const result: Record<string, unknown> = {
    root,
    dirs: INIT_DIRS.length,
    configCreated,
    prompts: promptsRes,
    flows: { copied: flowCopied, skipped: flowSkipped },
    agentsMd: existingAgents !== null && agentsRes.action === 'updated' ? 'unchanged' : agentsRes.action,
    gitignoreAdded: gi.added,
  };

  if (opts.withHooks) {
    if (!(await isGitRepo(root))) {
      throw new GatelaneError('GIT', 'init --with-hooks 需要 git 仓库', '先在仓库根目录执行 git init');
    }
    const { config } = await loadProject(root);
    result.hooks = await installHooks(root, config);
  }
  if (opts.withAction) {
    const wfPath = path.join(root, '.github', 'workflows', 'gatelane-gate.yml');
    await writeFileAtomic(wfPath, renderGatelaneWorkflow());
    result.action = path.relative(root, wfPath).replace(/\\/g, '/');
  }
  return result;
}

export function registerInit(program: Command): void {
  program
    .command('init')
    .description('初始化 .gatelane/ 目录、config、Prompt、AGENTS.md 摘要块与 .gitignore')
    .option('--with-hooks', '同时安装 git hooks（pre-commit / pre-push）')
    .option('--with-action', '同时生成 .github/workflows/gatelane-gate.yml')
    .action(async (options, cmd) => {
      const root = process.cwd();
      const res = await runInit(root, { withHooks: !!options.withHooks, withAction: !!options.withAction });
      const lines: string[] = [];
      lines.push(paint.green('✓') + ` 已初始化 gatelane：${root}`);
      lines.push(`  目录：.gatelane/（${res.dirs} 个）`);
      lines.push(`  配置：${(res as any).configCreated ? '新建 .gatelane/config.yaml' : '保留已有 .gatelane/config.yaml'}`);
      lines.push(`  Prompt：复制 ${((res as any).prompts as any).copied.length} 个，跳过 ${((res as any).prompts as any).skipped.length} 个`);
      lines.push(`  Flow 模板：复制 ${((res as any).flows as any).copied.length} 个，跳过 ${((res as any).flows as any).skipped.length} 个`);
      lines.push(`  AGENTS.md：${String(res.agentsMd)}`);
      lines.push(`  .gitignore：追加 ${((res as any).gitignoreAdded as string[]).length} 条`);
      if (res.hooks) lines.push(`  hooks：${JSON.stringify(res.hooks)}`);
      if (res.action) lines.push(`  CI：${String(res.action)}`);
      emit(cmd, 'init', { ok: true, data: res, human: lines.join('\n') });
    });
}
