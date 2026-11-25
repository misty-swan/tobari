import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildShareUrl,
  extractShareSlug,
  formatRelativeUpdatedLabel,
  validateEmailInput,
  validateNickname,
} from '../src/lib/musubiData.ts';

test('extractShareSlug accepts raw slug, full URL, and relative /share path', () => {
  const slug = 'AbCdEfGhIjKlMnOpQrStUvWx';
  assert.equal(extractShareSlug(slug), slug);
  assert.equal(extractShareSlug(`  https://tobari.app/share/${slug}  `), slug);
  assert.equal(extractShareSlug(`https://tobari.app/share/${slug}/`), slug);
  assert.equal(extractShareSlug(`/share/${slug}`), slug);

  assert.equal(extractShareSlug('too_short'), null);
  assert.equal(extractShareSlug('https://tobari.app/share/short'), null);
  assert.equal(extractShareSlug('https://tobari.app/other/AbCdEfGhIjKlMnOpQrStUvWx'), null);
});

test('buildShareUrl and formatRelativeUpdatedLabel format cleanly', () => {
  assert.equal(
    buildShareUrl('AbCdEfGhIjKlMnOp', 'https://tobari.app/'),
    'https://tobari.app/share/AbCdEfGhIjKlMnOp',
  );

  const now = Date.parse('2026-11-25T12:00:00Z');
  assert.equal(formatRelativeUpdatedLabel('2026-11-25T11:59:30Z', now), 'たった今更新');
  assert.equal(formatRelativeUpdatedLabel('2026-11-25T11:45:00Z', now), '15分前に更新');
  assert.equal(formatRelativeUpdatedLabel('2026-11-25T09:00:00Z', now), '3時間前に更新');
  assert.equal(formatRelativeUpdatedLabel('2026-11-23T12:00:00Z', now), '2日前に更新');
});

test('validateNickname and validateEmailInput enforce boundaries', () => {
  assert.equal(validateNickname('   ').ok, false);
  assert.equal(validateNickname('あ'.repeat(31)).ok, false);
  assert.deepEqual(validateNickname(' パートナー '), { ok: true, value: 'パートナー' });

  assert.equal(validateEmailInput('bad').ok, false);
  assert.equal(validateEmailInput('user..name@example.com').ok, false);
  assert.deepEqual(validateEmailInput('  Calm@Example.COM '), {
    ok: true,
    value: 'calm@example.com',
  });
});
