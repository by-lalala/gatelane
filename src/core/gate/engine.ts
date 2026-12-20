import type { GateEvidenceSummary, GateLevel, GateReport, GateViolation, GateWaiver } from '../model/gate';
import type { Config } from '../config/schema';
import { GATE_RULES, getGateRuleById, type GateRuleContext } from '../rules/gate/rules';
import { isoNow, isoDate } from '../../shared/time';

export interface EvaluateGateOptions {
  strict?: boolean;
  skipVerifyCheck?: boolean;
  overrides?: GateWaiver[];
  /** Only run these rule ids/keys (e.g. gate staged). */
  onlyRules?: string[];
  now?: Date;
}

export interface EvaluateGateResult {
  report: GateReport;
  block: number;
  warn: number;
  advisory: number;
}

export function effectiveLevel(config: Config, key: string, defaultLevel: GateLevel): GateLevel {
  const configured = (config.gate.rules as Record<string, GateLevel | undefined>)[key];
  return configured ?? defaultLevel ?? config.gate.strictness;
}

function evidenceSummary(ctx: GateRuleContext): GateEvidenceSummary {
  const acCovered: string[] = [];
  const acMissing: string[] = [];
  for (const ac of ctx.card.acceptance) {
    const v = ac.verify.trim();
    let ok = false;
    if (v === 'manual') ok = !!ctx.manual?.confirmations?.some((c) => c.ac === ac.id);
    else {
      const m = /^cmd:(\d+)$/.exec(v);
      if (m && ctx.evidence?.passed) {
        const idx = Number(m[1]);
        ok = idx < ctx.evidence.commands.length && ctx.evidence.commands[idx].exit_code === 0;
      }
    }
    if (ok) acCovered.push(ac.id);
    else acMissing.push(ac.id);
  }
  return {
    verifyPassed: !!ctx.evidence?.passed,
    fresh: !!ctx.evidence && ctx.evidence.head_sha === ctx.head,
    acCovered,
    acMissing,
  };
}

export function evaluateGate(ctx: GateRuleContext, config: Config, opts: EvaluateGateOptions = {}): EvaluateGateResult {
  const now = opts.now ?? new Date();
  const overrides = opts.overrides ?? [];
  const only = opts.onlyRules?.map((r) => getGateRuleById(r)?.id ?? r.toUpperCase());
  const rules = GATE_RULES.filter((r) => !only || only.includes(r.id));
  const violations: GateViolation[] = [];
  const ruleResults: NonNullable<GateReport['ruleResults']> = [];

  for (const rule of rules) {
    const drafts = rule.run(ctx);
    const baseLevel = effectiveLevel(config, rule.key, rule.defaultLevel);
    for (const d of drafts) {
      const level = d.levelOverride ?? baseLevel;
      const waived = overrides.some((w) => {
        const target = getGateRuleById(w.rule);
        return (target?.id ?? w.rule.toUpperCase()) === rule.id;
      });
      violations.push({
        rule: rule.id,
        key: rule.key,
        effectiveLevel: level,
        message: d.message,
        ...(d.target ? { target: d.target } : {}),
        ...(d.hint ? { hint: d.hint } : {}),
        ...(waived ? { waived: true } : {}),
      });
    }
    const active = violations.filter((v) => v.rule === rule.id && !v.waived);
    const allWaived = drafts.length > 0 && active.length === 0;
    ruleResults.push({
      rule: rule.id,
      key: rule.key,
      title: rule.title,
      level: baseLevel,
      ok: active.length === 0,
      ...(allWaived ? { waived: true } : {}),
    });
  }

  const active = violations.filter((v) => !v.waived);
  const block = active.filter((v) => v.effectiveLevel === 'block').length;
  const warn = active.filter((v) => v.effectiveLevel === 'warn').length;
  const advisory = active.filter((v) => v.effectiveLevel === 'advisory').length;
  const pass = block === 0 && (!opts.strict || warn === 0);

  const report: GateReport = {
    card: ctx.card.id,
    head: ctx.head,
    base: ctx.base,
    passed: pass,
    violations,
    evidence: evidenceSummary(ctx),
    generatedAt: isoNow(now),
    ...(overrides.length ? { waivers: overrides } : {}),
    ruleResults,
  };
  return { report, block, warn, advisory };
}

export function reportFileStem(cardId: string, head: string): string {
  const d = new Date();
  return `${cardId}-${head.slice(0, 7)}`;
}

export function reportDateLabel(d: Date): string {
  return isoDate(d);
}
