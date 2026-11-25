import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computeOitomaTargetMs,
  formatCountdown,
  formatTargetClock,
  sanitizeCustomLabel,
  upsertCustomLabels,
} from '../src/lib/oitomaData.ts';

test('computeOitomaTargetMs computes preset offsets and custom HH:MM rollover', () => {
  const base = new Date(2026, 10, 25, 20, 30, 0, 0).getTime();

  assert.equal(computeOitomaTargetMs('5m', '', base), base + 5 * 60 * 1000);
  assert.equal(computeOitomaTargetMs('15m', '', base), base + 15 * 60 * 1000);
  assert.equal(computeOitomaTargetMs('30m', '', base), base + 30 * 60 * 1000);

  // Same-day future time
  const sameDay = computeOitomaTargetMs('custom_time', '21:15', base);
  assert.equal(sameDay, new Date(2026, 10, 25, 21, 15, 0, 0).getTime());

  // Past time rolls over to next day
  const nextDay = computeOitomaTargetMs('custom_time', '20:30', base);
  assert.equal(nextDay, new Date(2026, 10, 26, 20, 30, 0, 0).getTime());

  // Invalid format returns null
  assert.equal(computeOitomaTargetMs('custom_time', '25:99', base), null);
});

test('formatCountdown and formatTargetClock format reliably', () => {
  assert.equal(formatCountdown(0), '00:00');
  assert.equal(formatCountdown(5 * 60 * 1000 - 400), '05:00');
  assert.equal(formatCountdown(65_000), '01:05');
  assert.equal(formatCountdown(3661_000), '01:01:01');

  const ts = new Date(2026, 10, 25, 9, 5, 0, 0).getTime();
  assert.equal(formatTargetClock(ts), '09:05');
});

test('sanitizeCustomLabel and upsertCustomLabels deduplicate and enforce max 8 labels', () => {
  assert.equal(sanitizeCustomLabel('   ').ok, false);
  assert.equal(sanitizeCustomLabel('あ'.repeat(25)).ok, false);
  assert.deepEqual(sanitizeCustomLabel(' 家族の連絡確認 '), {
    ok: true,
    value: '家族の連絡確認',
  });

  const existing = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const updated = upsertCustomLabels(existing, 'C');
  assert.deepEqual(updated, ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H']);

  const capped = upsertCustomLabels(existing, 'NEW');
  assert.equal(capped.length, 8);
  assert.equal(capped[0], 'NEW');
  assert.equal(capped.includes('H'), false);
});
