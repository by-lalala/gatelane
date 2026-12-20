import { z } from 'zod';
import { parse as parseYaml } from 'yaml';
import { finding, type RuleFinding } from '../rules/registry';

export interface WorkspaceProjectEntry {
  id: string;
  path: string;
  name?: string;
}

export interface WorkspaceConfig {
  version: number;
  name: string;
  projectsRoot: string[];
  includeSelf: boolean;
  ai: { command: string; timeoutSeconds: number };
  projects: WorkspaceProjectEntry[];
}

export function defaultWorkspaceConfig(name: string): WorkspaceConfig {
  return {
    version: 1,
    name,
    projectsRoot: [],
    includeSelf: true,
    ai: { command: '', timeoutSeconds: 180 },
    projects: [],
  };
}

const schema = z
  .object({
    version: z.number().int().default(1),
    name: z.string().optional(),
    projects_root: z.union([z.string(), z.array(z.string())]).optional(),
    include_self: z.boolean().default(true),
    ai: z
      .object({
        command: z.string().default(''),
        timeout_seconds: z.number().int().min(5).max(3600).default(180),
      })
      .strict()
      .default({}),
    projects: z
      .array(
        z
          .object({
            id: z.string().optional(),
            path: z.string(),
            name: z.string().optional(),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

export interface WorkspaceConfigParseResult {
  ok: boolean;
  config: WorkspaceConfig;
  issues: RuleFinding[];
}

/** Parse `.gatelane/workspace.yaml`. A missing/blank file yields defaults named after the folder. */
export function parseWorkspaceConfig(raw: string | null, fallbackName: string): WorkspaceConfigParseResult {
  if (raw === null || !raw.trim()) {
    return { ok: true, config: defaultWorkspaceConfig(fallbackName), issues: [] };
  }
  let obj: unknown;
  try {
    obj = parseYaml(raw) ?? {};
  } catch (e: any) {
    return {
      ok: false,
      config: defaultWorkspaceConfig(fallbackName),
      issues: [
        finding('WORKSPACE', 'error', `workspace.yaml 解析失败：${e?.message ?? String(e)}`, {
          target: '.gatelane/workspace.yaml',
          hint: '检查 YAML 语法后重试',
        }),
      ],
    };
  }
  const res = schema.safeParse(obj);
  if (!res.success) {
    const issues = res.error.issues.map((i) => {
      const p = i.path.join('.') || '(root)';
      return finding('WORKSPACE', 'error', `${p}: ${i.message}`, {
        target: 'workspace.yaml',
        hint: '按 workspace.yaml 示例修正该字段',
      });
    });
    return { ok: false, config: defaultWorkspaceConfig(fallbackName), issues };
  }
  const d = res.data;
  const roots =
    d.projects_root === undefined ? [] : Array.isArray(d.projects_root) ? d.projects_root : [d.projects_root];
  const config: WorkspaceConfig = {
    version: d.version,
    name: (d.name ?? '').trim() || fallbackName,
    projectsRoot: roots.map((s) => s.trim()).filter(Boolean),
    includeSelf: d.include_self,
    ai: { command: (d.ai.command ?? '').trim(), timeoutSeconds: d.ai.timeout_seconds ?? 180 },
    projects: d.projects.map((p) => ({
      id: (p.id ?? '').trim(),
      path: p.path.trim(),
      ...(p.name ? { name: p.name } : {}),
    })),
  };
  return { ok: true, config, issues: [] };
}
