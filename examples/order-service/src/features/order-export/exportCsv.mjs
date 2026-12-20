import { EXPORT_ERRORS, ExportError } from '../../types/orderExport.mjs';
import { headerRow, formatRow } from './columns.mjs';

export function toCsv(orders) {
  const lines = [headerRow()];
  for (const o of orders) lines.push(formatRow(o));
  return lines.join('\n') + '\n';
}

/**
 * Export orders as CSV in batches (default 1000 rows per batch) so large result sets
 * are not materialized as one huge string.
 */
export async function exportOrders(orders, { batchSize = 1000 } = {}) {
  try {
    if (!Array.isArray(orders)) throw new Error('orders must be an array');
    if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error('batchSize must be a positive integer');
    const chunks = [headerRow()];
    let batch = [];
    for (let i = 0; i < orders.length; i++) {
      batch.push(formatRow(orders[i]));
      if (batch.length >= batchSize) {
        chunks.push(batch.join('\n'));
        batch = [];
      }
    }
    if (batch.length) chunks.push(batch.join('\n'));
    return chunks.join('\n') + '\n';
  } catch (e) {
    throw new ExportError(EXPORT_ERRORS.EXPORT_FAILED, 'CSV export failed');
  }
}

export function createExporter({ listOrders }) {
  return async (filters = {}) => {
    const orders = await listOrders(filters);
    return exportOrders(orders);
  };
}
