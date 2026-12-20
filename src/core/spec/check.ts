import type { Spec } from '../model/spec';
import type { Config } from '../config/schema';
import type { RuleFinding } from '../rules/registry';
import { runSpecRules } from '../rules/spec/rules';

export interface SpecCheckResult {
  ok: boolean;
  spec: Spec;
  issues: RuleFinding[];
}

export function checkSpec(spec: Spec, config: Config): SpecCheckResult {
  const issues = runSpecRules(spec, config);
  return { ok: !issues.some((i) => i.level === 'error'), spec, issues };
}
