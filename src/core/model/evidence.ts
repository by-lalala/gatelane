export interface VerifyCommandResult {
  index: number;
  cmd: string;
  exit_code: number;
  duration_ms: number;
  output_tail: string;
  timed_out?: boolean;
}

export interface VerifyEvidence {
  card: string;
  head_sha: string;
  branch: string;
  started_at: string;
  finished_at: string;
  passed: boolean;
  commands: VerifyCommandResult[];
}

export interface ManualConfirmation {
  ac: string;
  confirmed_by: string;
  confirmed_at: string;
  note?: string;
}

/** Card-level human verification: required before a card can move to done (验收完毕). */
export interface HumanVerification {
  verified_by: string;
  verified_at: string;
  note?: string;
}

export interface ManualEvidence {
  card: string;
  confirmations: ManualConfirmation[];
  /** Written by human verification (gatelane card human-verify / board). */
  verification?: HumanVerification | null;
}
