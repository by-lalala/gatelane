import test from 'node:test';
import assert from 'node:assert/strict';
import { createExportButtonState, applyPermission, onClickExport, onExportDone } from './exportButton.mjs';

test('AC1 button is disabled without orders:export permission', () => {
  const base = createExportButtonState();
  assert.equal(applyPermission(base, false).disabled, true);
  assert.equal(applyPermission(base, true).disabled, false);
});

test('AC2 click sets loading and clears error; done clears loading', () => {
  let triggered = 0;
  const state = applyPermission(createExportButtonState(), true);
  const res = onClickExport({ ...state, error: 'old' }, { canExport: true, trigger: () => (triggered += 1) });
  assert.equal(res.triggered, true);
  assert.equal(triggered, 1);
  assert.equal(res.state.loading, true);
  assert.equal(res.state.error, null);
  const again = onClickExport(res.state, { canExport: true, trigger: () => (triggered += 1) });
  assert.equal(again.triggered, false);
  const done = onExportDone(res.state);
  assert.equal(done.loading, false);
  assert.equal(done.error, null);
});
