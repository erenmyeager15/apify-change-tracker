import assert from 'node:assert/strict';
import test from 'node:test';
import { diffSnapshots } from './diff.js';
import type { SnapshotMap } from './types.js';

type Product = Record<string, unknown> & { productId: string; price: number; inStock: boolean };
const config = {
  idField: 'productId' as const,
  watchedFields: ['price', 'inStock'] as Array<keyof Product & string>,
  numericFields: ['price'] as Array<keyof Product & string>,
  completeRun: true,
  removalGuardRatio: 0.5,
};

test('classifies new records', () => {
  const result = diffSnapshots<Product>([{ productId: '1', price: 10, inStock: true }], {}, config, '2026-01-01T00:00:00.000Z');
  assert.equal(result.records[0]?.changeStatus, 'new');
  assert.equal(result.summary.new, 1);
});

test('classifies unchanged records and keeps firstSeenAt', () => {
  const first = diffSnapshots<Product>([{ productId: '1', price: 10, inStock: true }], {}, config, '2026-01-01T00:00:00.000Z');
  const second = diffSnapshots<Product>([{ productId: '1', price: 10, inStock: true }], first.nextSnapshot, config, '2026-01-02T00:00:00.000Z');
  assert.equal(second.records[0]?.changeStatus, 'unchanged');
  assert.equal(second.records[0]?.firstSeenAt, '2026-01-01T00:00:00.000Z');
});

test('reports changed fields and numeric deltas', () => {
  const first = diffSnapshots<Product>([{ productId: '1', price: 10, inStock: true }], {}, config);
  const second = diffSnapshots<Product>([{ productId: '1', price: 8, inStock: false }], first.nextSnapshot, config);
  assert.equal(second.records[0]?.changeStatus, 'updated');
  assert.equal(second.records[0]?.priceChange, -2);
  assert.equal(second.records[0]?.priceChangePct, -20);
  assert.deepEqual(second.records[0]?.changedFields.map((item) => item.field), ['price', 'inStock']);
});

test('detects removals only after a complete healthy run', () => {
  const previous: SnapshotMap = {
    '1': { hash: 'x', watchedValues: { price: 10, inStock: true }, firstSeenAt: 'a', lastSeenAt: 'b' },
    '2': { hash: 'y', watchedValues: { price: 20, inStock: true }, firstSeenAt: 'a', lastSeenAt: 'b' },
  };
  const result = diffSnapshots<Product>([{ productId: '1', price: 10, inStock: true }], previous, config);
  assert.equal(result.removedRecords[0]?.recordId, '2');
});

test('removal guard preserves missing IDs after suspiciously small output', () => {
  const previous: SnapshotMap = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [String(index), {
    hash: String(index), watchedValues: { price: index, inStock: true }, firstSeenAt: 'a', lastSeenAt: 'b',
  }]));
  const result = diffSnapshots<Product>([{ productId: '1', price: 1, inStock: true }], previous, config);
  assert.equal(result.summary.removalDetectionSkipped, true);
  assert.equal(result.removedRecords.length, 0);
  assert.equal(Object.keys(result.nextSnapshot).length, 10);
});

test('partial runs never detect removals', () => {
  const previous: SnapshotMap = {
    '1': { hash: 'x', watchedValues: { price: 10, inStock: true }, firstSeenAt: 'a', lastSeenAt: 'b' },
  };
  const result = diffSnapshots<Product>([], previous, { ...config, completeRun: false });
  assert.equal(result.summary.removalDetectionSkipped, true);
  assert.equal(Object.keys(result.nextSnapshot).length, 1);
});
