import fs from 'node:fs/promises';
import path from 'node:path';
import { execa } from 'execa';
import { buildOptimizePrompt, optimizeRequirementBuiltin } from '../../core/requirement/optimize';
import type { WorkspaceConfig } from '../../core/workspace/schema';

export interface OptimizeRunInput {
  workspaceRoot: string;
  ai: WorkspaceConfig['ai'];
  requirementId: string;
  title: string;
  project: string;
  content: string;
}

export interface OptimizeRunResult {
  ok: boolean;
  optimizer: 'builtin' | 'command';
  content?: string;
  error?: string;
}

/**
 * Run requirement optimization:
 * - No `workspace.ai.command` configured → deterministic built-in template enhancer (offline, reviewable draft).
 * - Command configured → writes prompt to `.gatelane/runtime/ai/<id>.input.md`, runs the command with
 *   `{input}` / `{output}` / `{title}` / `{project}` / `{id}` placeholders (also exposed as GATELANE_REQ_* env vars),
 *   and reads `.gatelane/runtime/ai/<id>.output.md` as the optimized document.
 */
export async function runRequirementOptimizer(input: OptimizeRunInput): Promise<OptimizeRunResult> {
  const command = (input.ai.command ?? '').trim();
  if (!command) {
    return {
      ok: true,
      optimizer: 'builtin',
      content: optimizeRequirementBuiltin({ title: input.title, project: input.project, content: input.content }),
    };
  }
  const tmpDir = path.join(input.workspaceRoot, '.gatelane', 'runtime', 'ai');
  const inputPath = path.join(tmpDir, `${input.requirementId}.input.md`);
  const outputPath = path.join(tmpDir, `${input.requirementId}.output.md`);
  try {
    await fs.mkdir(tmpDir, { recursive: true });
    await fs.writeFile(inputPath, buildOptimizePrompt({ title: input.title, project: input.project, content: input.content }), 'utf8');
    await fs.rm(outputPath, { force: true });
    const cmd = command
      .replace(/\{input\}/g, `"${inputPath}"`)
      .replace(/\{output\}/g, `"${outputPath}"`)
      .replace(/\{title\}/g, input.title.replace(/"/g, '\\"'))
      .replace(/\{project\}/g, input.project)
      .replace(/\{id\}/g, input.requirementId);
    const res = await execa(cmd, {
      shell: true,
      cwd: input.workspaceRoot,
      timeout: Math.max(5, input.ai.timeoutSeconds) * 1000,
      reject: false,
      env: {
        ...process.env,
        GATELANE_REQ_ID: input.requirementId,
        GATELANE_REQ_TITLE: input.title,
        GATELANE_REQ_PROJECT: input.project,
        GATELANE_REQ_INPUT: inputPath,
        GATELANE_REQ_OUTPUT: outputPath,
      },
    });
    if (res.exitCode !== 0) {
      const detail = String(res.stderr || res.stdout || '').trim().slice(0, 300);
      return { ok: false, optimizer: 'command', error: `AI 优化命令退出码 ${res.exitCode}${detail ? `：${detail}` : ''}` };
    }
    const out = await fs.readFile(outputPath, 'utf8').catch(() => null);
    if (!out || !out.trim()) {
      return { ok: false, optimizer: 'command', error: `AI 优化命令未产出内容（需要写入 ${outputPath}）` };
    }
    return { ok: true, optimizer: 'command', content: out.replace(/\r\n/g, '\n').trimEnd() + '\n' };
  } catch (e: any) {
    return { ok: false, optimizer: 'command', error: `AI 优化命令执行失败：${e?.message ?? String(e)}` };
  }
}
