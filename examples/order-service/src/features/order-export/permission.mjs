const AUDIT = [];

export function canExport(user) {
  return Boolean(user && Array.isArray(user.roles) && user.roles.includes('orders:export'));
}

export function auditExportAttempt({ user, allowed, at = '2026-01-01T00:00:00Z' }) {
  const entry = { user: user?.id ?? 'anonymous', allowed: Boolean(allowed), at };
  AUDIT.push(entry);
  return entry;
}

export function getAuditLog() {
  return [...AUDIT];
}

export function clearAuditLog() {
  AUDIT.length = 0;
}
