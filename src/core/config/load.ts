import { parse as parseYaml } from 'yaml';
import { configSchema, defaultConfig, type Config } from './schema';
import { finding, type RuleFinding } from '../rules/registry';

export interface ConfigParseResult {
  ok: boolean;
  config: Config;
  issues: RuleFinding[];
}

export function parseConfigText(raw: string): ConfigParseResult {
  let obj: unknown;
  try {
    obj = parseYaml(raw || '') ?? {};
  } catch (e: any) {
    return {
      ok: false,
      config: defaultConfig(),
      issues: [
        finding('CONFIG', 'error', `config.yaml 解析失败: ${e?.message ?? String(e)}`, {
          target: 'config.yaml',
          hint: '检查 YAML 缩进与语法后重试',
        }),
      ],
    };
  }
  const res = configSchema.safeParse(obj);
  if (!res.success) {
    const issues: RuleFinding[] = res.error.issues.map((i) => {
      const p = i.path.join('.') || '(root)';
      return finding('CONFIG', 'error', `${p}: ${i.message}`, {
        target: p,
        hint: '对照附录 A 的 config.yaml 示例修正该字段',
      });
    });
    return { ok: false, config: defaultConfig(), issues };
  }
  return { ok: true, config: res.data, issues: [] };
}
