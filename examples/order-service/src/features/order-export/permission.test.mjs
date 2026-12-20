import test from 'node:test';
import assert from 'node:assert/strict';
import { canExport, auditExportAttempt, clearAuditLog, getAuditLog } from './permission.mjs';

test('AC1 user without orders:export is denied and audited', () => {
  clearAuditLog();
  const user = { id: 'u1', roles: ['orders:read'] };
  assert.equal(canExport(user), false);
  const entry = auditExportAttempt({ user, allowed: canExport(user) });
  assert.equal(entry.allowed, false);
  assert.equal(getAuditLog().length, 1);
});

test('AC2 user with orders:export is allowed and audited', () => {
  clearAuditLog();
  const user = { id: 'u2', roles: ['orders:export'] };
  assert.equal(canExport(user), true);
  const entry = auditExportAttempt({ user, allowed: canExport(user) });
  assert.equal(entry.allowed, true);
  assert.equal(getAuditLog()[0].user, 'u2');
});
