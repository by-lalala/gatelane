import test from 'node:test';
import assert from 'node:assert/strict';
import { exportOrders, toCsv } from './exportCsv.mjs';
import { columns } from './columns.mjs';

const sample = [{ id: 1, customer: 'Ada', amount: 10, status: 'paid', createdAt: '2026-01-01' }];

test('AC1 header matches columns order', () => {
  const csv = toCsv(sample);
  assert.equal(csv.split('\n')[0], columns.join(','));
  assert.match(csv.split('\n')[1], /^1,Ada,10,paid,2026-01-01$/);
});

test('AC2 large result is generated in batches', async () => {
  const orders = Array.from({ length: 12000 }, (_, i) => ({
    id: i,
    customer: 'c' + i,
    amount: i,
    status: 'paid',
    createdAt: '2026-01-01',
  }));
  const csv = await exportOrders(orders, { batchSize: 1000 });
  assert.equal(csv.trimEnd().split('\n').length, 12001);
});

test('AC3 empty result exports header only', async () => {
  const csv = await exportOrders([]);
  assert.equal(csv, columns.join(',') + '\n');
});

test('AC4 export failure maps to EXPORT_FAILED without stack', async () => {
  await assert.rejects(
    () => exportOrders(null),
    (err) => err.code === 'EXPORT_FAILED' && !/\bat\s/.test(err.message),
  );
});
