import { parseFrontmatter, updateFrontmatterFields } from '../../adapters/fs/frontmatter';
import { isoNow } from '../../shared/time';

export interface ApprovedSpecResult {
  raw: string;
  version: number;
  approvedBy: string;
  approvedAt: string;
}

/** Returns updated raw markdown for a frozen spec. Caller must have run checkSpec first. */
export function buildApprovedSpec(raw: string, by: string, now: Date = new Date()): ApprovedSpecResult {
  const { data } = parseFrontmatter(raw);
  const approvedAt = isoNow(now);
  const version = 1;
  const updated = updateFrontmatterFields(raw, {
    approved_by: by,
    approved_at: approvedAt,
    version,
    status: 'frozen',
  });
  return { raw: updated, version, approvedBy: by, approvedAt };
}

export function canApprove(status: string): boolean {
  return status === 'draft' || status === 'reviewed';
}
