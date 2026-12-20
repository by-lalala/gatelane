import { EXPORT_ERRORS } from '../../types/orderExport.mjs';
import { exportOrders } from '../../features/order-export/exportCsv.mjs';
import { canExport, auditExportAttempt } from '../../features/order-export/permission.mjs';

export function createExportHandler({ listOrders }) {
  return async function handleExport(req = {}) {
    const allowed = canExport(req.user);
    auditExportAttempt({ user: req.user, allowed });
    if (!allowed) {
      return { status: 403, body: { code: EXPORT_ERRORS.FORBIDDEN, message: 'forbidden' } };
    }
    try {
      const orders = await listOrders(req.filters ?? {});
      const csv = await exportOrders(orders);
      return { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8' }, body: csv };
    } catch (e) {
      return { status: 500, body: { code: e?.code ?? EXPORT_ERRORS.EXPORT_FAILED, message: 'export failed' } };
    }
  };
}
