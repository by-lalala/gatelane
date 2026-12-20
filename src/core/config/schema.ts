import { z } from 'zod';
import { DEFAULT_VAGUE_WORDS } from '../rules/text';

export const gateLevelSchema = z.enum(['advisory', 'warn', 'block']);

export const GATE_RULE_KEYS = [
  'scope',
  'test_integrity',
  'contract_integrity',
  'evidence',
  'secrets',
  'debug_residue',
  'protected_paths',
  'docs_sync',
  'pr_size',
  'conflict_markers',
  'contract_consistency',
  'bugfix_regression',
] as const;

const gateRulesSchema = z
  .object({
    scope: gateLevelSchema.optional(),
    test_integrity: gateLevelSchema.optional(),
    contract_integrity: gateLevelSchema.optional(),
    evidence: gateLevelSchema.optional(),
    secrets: gateLevelSchema.optional(),
    debug_residue: gateLevelSchema.optional(),
    protected_paths: gateLevelSchema.optional(),
    docs_sync: gateLevelSchema.optional(),
    pr_size: gateLevelSchema.optional(),
    conflict_markers: gateLevelSchema.optional(),
    contract_consistency: gateLevelSchema.optional(),
    bugfix_regression: gateLevelSchema.optional(),
  })
  .strict()
  .default({});

export const configSchema = z
  .object({
    version: z.number().int().default(1),
    project: z
      .object({
        name: z.string().default('project'),
        language: z.string().default('zh-CN'),
        /** Optional basics shown at the top of the project requirements page. */
        description: z.string().default(''),
        git_url: z.string().default(''),
        /** HTTPS auth username (password / access token is stored separately in runtime credentials). */
        git_username: z.string().default(''),
        push_account: z.string().default(''),
        agents_doc: z.string().default(''),
      })
      .strict()
      .default({}),
    spec: z
      .object({
        vague_words: z.array(z.string()).default([...DEFAULT_VAGUE_WORDS]),
      })
      .strict()
      .default({}),
    cards: z
      .object({
        min_ac: z.number().int().min(1).default(1),
        max_ac: z.number().int().min(1).default(7),
        max_changed_files: z.number().int().min(1).default(10),
        max_changed_lines: z.number().int().min(1).default(500),
      })
      .strict()
      .default({}),
    plan: z
      .object({
        mode: z.enum(['first-and-risk', 'always', 'never']).default('first-and-risk'),
      })
      .strict()
      .default({}),
    dag: z
      .object({
        weights: z
          .object({
            S: z.number().default(1),
            M: z.number().default(2),
            L: z.number().default(3),
          })
          .strict()
          .default({}),
      })
      .strict()
      .default({}),
    wip: z
      .object({
        in_progress: z.number().int().min(0).default(3),
        in_review: z.number().int().min(0).default(3),
      })
      .strict()
      .default({}),
    align: z
      .object({
        max_size_gap: z.number().int().min(0).default(1),
        max_file_ratio: z.number().min(1).default(3),
      })
      .strict()
      .default({}),
    git: z
      .object({
        base_branch: z.string().default('main'),
        branch_pattern: z.string().default('feat/{id}-{slug}'),
        worktree_root: z.string().default('../{repo}-wt'),
      })
      .strict()
      .default({}),
    verify: z
      .object({
        timeout_seconds: z.number().int().min(1).default(600),
        output_tail_lines: z.number().int().min(1).default(80),
      })
      .strict()
      .default({}),
    gate: z
      .object({
        strictness: gateLevelSchema.default('warn'),
        rules: gateRulesSchema,
        protected_paths: z
          .array(z.string())
          .default(['.github/workflows/**', '.gatelane/**', 'src/legacy/**']),
        shared_files: z
          .array(z.string())
          .default(['src/server/routes/index.ts', 'package.json', 'CHANGELOG.md']),
        contract_paths: z.array(z.string()).default(['.gatelane/specs/**', 'src/types/**']),
        test_patterns: z
          .array(z.string())
          .default(['**/*.test.*', '**/*.spec.*', '**/__tests__/**', 'e2e/**']),
        test_config_files: z
          .array(z.string())
          .default(['vitest.config.*', 'jest.config.*', 'pyproject.toml']),
        skip_markers: z
          .array(z.string())
          .default(['.skip(', '.only(', 'xit(', 'xdescribe(', '@pytest.mark.skip']),
        debug_patterns: z
          .array(z.string())
          .default(['console.log(', 'debugger', 'print("DEBUG']),
        docs_paths: z.array(z.string()).default(['docs/**', 'README.md', 'CHANGELOG.md']),
        pr_size: z
          .object({
            max_files: z.number().int().min(1).default(10),
            max_lines: z.number().int().min(1).default(500),
          })
          .strict()
          .default({}),
        secret_allowlist: z.array(z.string()).default([]),
        allowed_extra: z
          .array(z.string())
          .default(['.gatelane/evidence/{id}/manual.yaml', '.gatelane/plans/{id}.md']),
      })
      .strict()
      .default({}),
    agents: z
      .object({
        worktree: z.boolean().default(true),
        default_launch: z.string().default(''),
        max_total: z.number().int().min(1).default(3),
        max_per_card: z.number().int().min(1).default(1),
        heartbeat_interval_seconds: z.number().int().min(1).default(15),
      })
      .strict()
      .default({}),
    board: z
      .object({
        port: z.number().int().min(1).max(65535).default(4173),
        host: z.string().default('127.0.0.1'),
        open: z.boolean().default(true),
        heartbeat_ttl_seconds: z.number().int().min(1).default(120),
        snapshot_debounce_ms: z.number().int().min(0).default(150),
      })
      .strict()
      .default({}),
    hooks: z
      .object({
        pre_push: z.boolean().default(true),
      })
      .strict()
      .default({}),
  })
  .strict();

export type Config = z.output<typeof configSchema>;
export type ConfigInput = z.input<typeof configSchema>;

export function defaultConfig(overrides: { projectName?: string } = {}): Config {
  const base = configSchema.parse({
    project: overrides.projectName ? { name: overrides.projectName } : {},
  });
  return base;
}
