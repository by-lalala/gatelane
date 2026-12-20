import { EXPORT_COLUMNS } from '../../types/orderExport.mjs';

export const columns = [...EXPORT_COLUMNS];

function escapeCell(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function headerRow() {
  return columns.join(',');
}

export function formatRow(order) {
  return columns.map((c) => escapeCell(order[c])).join(',');
}
