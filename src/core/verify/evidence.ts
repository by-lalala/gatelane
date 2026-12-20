import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { HumanVerification, ManualConfirmation, ManualEvidence, VerifyEvidence } from '../model/evidence';
import { isoNow } from '../../shared/time';

export function parseVerifyJson(text: string | null | undefined): VerifyEvidence | null {
  if (!text) return null;
  try {
    const obj = JSON.parse(text);
    if (!obj || typeof obj !== 'object') return null;
    return obj as VerifyEvidence;
  } catch {
    return null;
  }
}

export function parseManualYaml(text: string | null | undefined, cardId: string): ManualEvidence | null {
  if (!text) return null;
  try {
    const obj = parseYaml(text);
    if (!obj || typeof obj !== 'object') return null;
    const confs = Array.isArray((obj as any).confirmations) ? (obj as any).confirmations : [];
    const rawVer = (obj as any).verification;
    let verification: HumanVerification | null = null;
    if (rawVer && typeof rawVer === 'object') {
      const by = String((rawVer as any).verified_by ?? '').trim();
      const at = String((rawVer as any).verified_at ?? '').trim();
      if (by && at) {
        verification = {
          verified_by: by,
          verified_at: at,
          ...((rawVer as any).note ? { note: String((rawVer as any).note) } : {}),
        };
      }
    }
    return { card: String((obj as any).card ?? cardId), confirmations: confs as ManualConfirmation[], verification };
  } catch {
    return null;
  }
}

export function serializeManual(manual: ManualEvidence): string {
  return stringifyYaml({
    card: manual.card,
    confirmations: manual.confirmations.map((c) => ({
      ac: c.ac,
      confirmed_by: c.confirmed_by,
      confirmed_at: c.confirmed_at,
      ...(c.note ? { note: c.note } : {}),
    })),
    ...(manual.verification
      ? {
          verification: {
            verified_by: manual.verification.verified_by,
            verified_at: manual.verification.verified_at,
            ...(manual.verification.note ? { note: manual.verification.note } : {}),
          },
        }
      : {}),
  });
}

export function upsertHumanVerification(
  manual: ManualEvidence | null,
  cardId: string,
  by: string,
  note?: string,
  now: Date = new Date(),
): ManualEvidence {
  const base: ManualEvidence = manual ? { ...manual, confirmations: [...manual.confirmations] } : { card: cardId, confirmations: [] };
  base.verification = {
    verified_by: by,
    verified_at: isoNow(now),
    ...(note ? { note } : {}),
  };
  return base;
}

/** True only when a human verification record with verified_by/verified_at exists. */
export function hasHumanVerification(manual: ManualEvidence | null | undefined): boolean {
  const v = manual?.verification;
  return !!v && String(v.verified_by ?? '').trim().length > 0 && String(v.verified_at ?? '').trim().length > 0;
}

export function upsertManualConfirmation(
  manual: ManualEvidence | null,
  cardId: string,
  ac: string,
  by: string,
  note?: string,
  now: Date = new Date(),
): ManualEvidence {
  const base: ManualEvidence = manual ? { ...manual, confirmations: [...manual.confirmations] } : { card: cardId, confirmations: [] };
  const idx = base.confirmations.findIndex((c) => c.ac === ac);
  const entry: ManualConfirmation = {
    ac,
    confirmed_by: by,
    confirmed_at: isoNow(now),
    ...(note ? { note } : {}),
  };
  if (idx >= 0) base.confirmations[idx] = entry;
  else base.confirmations.push(entry);
  return base;
}
