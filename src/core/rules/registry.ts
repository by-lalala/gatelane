export type RuleScope = 'spec' | 'card' | 'dag' | 'gate' | 'flow' | 'bug';
export type RuleLevel = 'error' | 'warn';

export interface RuleFinding {
  rule: string;
  level: RuleLevel | string;
  message: string;
  target?: string;
  hint?: string;
}

export interface Rule<Ctx = any> {
  id: string;
  scope: RuleScope;
  level: RuleLevel;
  title: string;
  check(ctx: Ctx): RuleFinding[] | RuleFinding | null;
}

export class RuleRegistry {
  private rules = new Map<string, Rule>();

  register(rule: Rule): void {
    this.rules.set(rule.id, rule);
  }

  registerAll(rules: Rule[]): void {
    for (const r of rules) this.register(r);
  }

  get(id: string): Rule | undefined {
    return this.rules.get(id);
  }

  list(scope?: RuleScope): Rule[] {
    const all = [...this.rules.values()].filter((r) => !scope || r.scope === scope);
    return all.sort((a, b) => a.id.localeCompare(b.id));
  }

  has(id: string): boolean {
    return this.rules.has(id);
  }
}

export const registry = new RuleRegistry();

export function finding(
  rule: string,
  level: RuleLevel | string,
  message: string,
  extra: Partial<RuleFinding> = {},
): RuleFinding {
  return { rule, level, message, ...extra };
}

export function runRule<Ctx>(rule: Rule<Ctx>, ctx: Ctx): RuleFinding[] {
  const out = rule.check(ctx);
  if (!out) return [];
  return Array.isArray(out) ? out : [out];
}
