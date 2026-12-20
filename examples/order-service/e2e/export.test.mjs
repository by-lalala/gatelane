import test from 'node:test';
import assert from 'node:assert/strict';
import { createExportHandler } from '../src/server/routes/order-export.mjs';
import { createRouteTable, registerRoutes } from '../src/server/routes/index.mjs';
import { EXPORT_ERRORS } from '../src/types/orderExport.mjs';

const orders = [{ id: 1, customer: 'Ada', amount: 10, status: 'paid', createdAt: '2026-01-01' }];

test('AC1 route table mounts GET /orders/export', () => {
  const handler = createExportHandler({ listOrders: async () => orders });
  const table = registerRoutes(createRouteTable(), { exportHandler: handler });
  assert.equal(typeof table.get('GET /orders/export'), 'function');
});

test('AC2 allowed user gets 200 CSV, anonymous user gets 403 FORBIDDEN', async () => {
  const handler = createExportHandler({ listOrders: async () => orders });
  const ok = await handler({ user: { id: 'u2', roles: ['orders:export'] } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.split('\n')[0], 'id,customer,amount,status,createdAt');
  const denied = await handler({ user: { id: 'u1', roles: [] } });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.code, EXPORT_ERRORS.FORBIDDEN);
  assert.equal(JSON.stringify(denied.body).includes('Ada'), false);
});
