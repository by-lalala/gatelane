export function createExportButtonState() {
  return { disabled: false, loading: false, error: null };
}

export function applyPermission(state, canExport) {
  return { ...state, disabled: !canExport };
}

export function onClickExport(state, { canExport, trigger }) {
  if (!canExport || state.disabled) return { state: { ...state, error: 'forbidden' }, triggered: false };
  if (state.loading) return { state, triggered: false };
  trigger();
  return { state: { ...state, loading: true, error: null }, triggered: true };
}

export function onExportDone(state, error = null) {
  return { ...state, loading: false, error };
}
