export const SPEC_ID_RE = /^[a-z][a-z0-9-]{0,47}$/;
export const CARD_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
export const FLOW_ID_RE = /^[a-z][a-z0-9-]{1,39}$/;
export const FLOW_STEP_ID_RE = /^[a-z][a-z0-9_]{0,31}$/;
export const ARCHIVE_ID_RE = /^arch-(\d{4,})$/;

export function isValidSpecId(id: string): boolean {
  return SPEC_ID_RE.test(id);
}

export function isValidCardId(id: string): boolean {
  return CARD_ID_RE.test(id);
}
