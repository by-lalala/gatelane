export type GateLevel = 'advisory' | 'warn' | 'block';

export interface GateViolation {
  rule: string;
  key: string;
  effectiveLevel: GateLevel;
  message: string;
  target?: string;
  hint?: string;
  waived?: boolean;
}

export interface GateWaiver {
  rule: string;
  reason: string;
  by: string;
}

export interface GateEvidenceSummary {
  verifyPassed: boolean;
  fresh: boolean;
  acCovered: string[];
  acMissing: string[];
}

export interface GateReport {
  card: string;
  head: string;
  base: string;
  passed: boolean;
  violations: GateViolation[];
  evidence: GateEvidenceSummary;
  generatedAt: string;
  waivers?: GateWaiver[];
  ruleResults?: { rule: string; key: string; title: string; level: GateLevel; ok: boolean; waived?: boolean }[];
}
