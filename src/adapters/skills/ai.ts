import fs from 'node:fs/promises';
import path from 'node:path';
import { execa } from 'execa';
import {
  buildSkillAiPrompt,
  distillSkillBuiltin,
  optimizeSkillBuiltin,
  type SkillAiContext,
} from '../../core/skills/ai';
import { defaultSkillBody, normalizeSkillTags, parseSkillMarkdown, slugifySkillId } from '../../core/skills/model';
import type { WorkspaceConfig } from '../../core/workspace/schema';

export interface SkillAiDraftResult {
  id?: string;
  name: string;
  description: string;
  tags: string[];
  body: string;
}

export interface SkillAiRunResult {
  ok: boolean;
  optimizer: 'builtin' | 'command';
  draft?: SkillAiDraftResult;
  note: string;
  error?: string;
}

function stripFence(text: string): string {
  const t = String(text ?? '').replace(/\r\n/g, '\n').trim();
  const m = t.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i);
  return m ? m[1].trim() : t;
}

/**
 * Run skill AI optimize / distill:
 * - No `workspace.ai.command` configured → deterministic built-in template (offline, reviewable draft).
 * - Command configured → writes prompt to `.gatelane/runtime/ai/skill-<id>.input.md`, runs the command with
 *   `{input}` / `{output}` / `{title}` / `{project}` / `{id}` placeholders (also env `GATELANE_SKILL_*`),
 *   and reads `.gatelane/runtime/ai/skill-<id>.output.md` as a SKILL.md (frontmatter optional).
 */
export async function runSkillAi(input: {
  workspaceRoot: string;
  ai: WorkspaceConfig['ai'];
  context: SkillAiContext;
}): Promise<SkillAiRunResult> {
  const command = (input.ai.command ?? '').trim();
  if (!command) {
    const d = input.context.mode === 'distill' ? distillSkillBuiltin(input.context) : optimizeSkillBuiltin(input.context);
    return {
      ok: true,
      optimizer: 'builtin',
      draft: { name: d.name, description: d.description, tags: d.tags, body: d.body },
      note: d.note,
    };
  }
  const tmpDir = path.join(input.workspaceRoot, '.gatelane', 'runtime', 'ai');
  const safeId = String(input.context.id ?? input.context.mode).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40) || 'draft';
  const inputPath = path.join(tmpDir, `skill-${safeId}.input.md`);
  const outputPath = path.join(tmpDir, `skill-${safeId}.output.md`);
  try {
    await fs.mkdir(tmpDir, { recursive: true });
    await fs.writeFile(inputPath, buildSkillAiPrompt(input.context), 'utf8');
    await fs.rm(outputPath, { force: true });
    const cmd = command
      .replace(/\{input\}/g, `"${inputPath}"`)
      .replace(/\{output\}/g, `"${outputPath}"`)
      .replace(/\{title\}/g, String(input.context.name ?? input.context.id ?? 'skill').replace(/"/g, '\\"'))
      .replace(/\{project\}/g, String(input.context.projectName ?? '').replace(/"/g, '\\"'))
      .replace(/\{id\}/g, safeId);
    const res = await execa(cmd, {
      shell: true,
      cwd: input.workspaceRoot,
      timeout: Math.max(5, input.ai.timeoutSeconds) * 1000,
      reject: false,
      env: {
        ...process.env,
        GATELANE_SKILL_MODE: input.context.mode,
        GATELANE_SKILL_ID: safeId,
        GATELANE_SKILL_TITLE: String(input.context.name ?? ''),
        GATELANE_SKILL_INPUT: inputPath,
        GATELANE_SKILL_OUTPUT: outputPath,
      },
    });
    if (res.exitCode !== 0) {
      const detail = String(res.stderr || res.stdout || '').trim().slice(0, 300);
      return { ok: false, optimizer: 'command', note: '', error: `AI 命令退出码 ${res.exitCode}${detail ? `：${detail}` : ''}` };
    }
    const outRaw = await fs.readFile(outputPath, 'utf8').catch(() => null);
    if (!outRaw || !outRaw.trim()) {
      return { ok: false, optimizer: 'command', note: '', error: `AI 命令未产出内容（需要写入 ${outputPath}）` };
    }
    const clean = stripFence(outRaw);
    let draft: SkillAiDraftResult;
    if (clean.startsWith('---')) {
      const parsed = parseSkillMarkdown(clean, {
        fallbackId: input.context.id || slugifySkillId(input.context.name || 'skill'),
      });
      if (!parsed.ok) {
        return { ok: false, optimizer: 'command', note: '', error: `AI 输出 SKILL.md 解析失败：${parsed.error}` };
      }
      draft = {
        id: parsed.skill.id,
        name: parsed.skill.name,
        description: parsed.skill.description,
        tags: parsed.skill.tags,
        body: parsed.skill.body,
      };
    } else {
      const name = String(input.context.name ?? '').trim() || 'AI 生成 Skill';
      const description = String(input.context.description ?? '').trim();
      draft = {
        name,
        description,
        tags: normalizeSkillTags(input.context.tags ?? []),
        body: clean.endsWith('\n') ? clean + '' : clean + '\n',
      };
    }
    if (!draft.body.trim()) draft.body = defaultSkillBody(draft.name, draft.description);
    return { ok: true, optimizer: 'command', draft, note: '外部 AI 命令生成' };
  } catch (e: any) {
    return { ok: false, optimizer: 'command', note: '', error: `AI 命令执行失败：${e?.message ?? String(e)}` };
  }
}
