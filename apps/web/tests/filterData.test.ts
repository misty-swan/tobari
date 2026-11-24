import assert from 'node:assert/strict';
import test from 'node:test';

import {
  formatJstResetTime,
  MAX_FILTER_IMAGE_BYTES,
  RELATIONSHIP_CHIPS,
  REFINEMENT_CHIPS,
  validateFilterImage,
} from '../src/lib/filterData.ts';

test('validateFilterImage accepts valid PNG/JPEG/WebP up to 10MB and rejects oversized or invalid MIME', () => {
  const validPng = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], {
    type: 'image/png',
  });
  assert.deepEqual(validateFilterImage(validPng, 'shot.png'), { ok: true });

  const emptyBlob = new Blob([], { type: 'image/png' });
  assert.equal(validateFilterImage(emptyBlob, 'empty.png').ok, false);

  const gifBlob = new Blob([new Uint8Array([0x47, 0x49, 0x46])], {
    type: 'image/gif',
  });
  assert.equal(validateFilterImage(gifBlob, 'anim.gif').ok, false);

  const oversized = {
    size: MAX_FILTER_IMAGE_BYTES + 1,
    type: 'image/jpeg',
  } as Blob;
  assert.equal(validateFilterImage(oversized, 'huge.jpg').ok, false);
});

test('filterData defines all 6 relationships + auto, 5 refinement chips, and formats JST reset timestamp', () => {
  assert.equal(RELATIONSHIP_CHIPS.length, 7);
  assert.equal(RELATIONSHIP_CHIPS[0].id, 'auto');
  assert.equal(REFINEMENT_CHIPS.length, 5);
  assert.equal(formatJstResetTime('2026-11-25T15:00:00Z'), '11/26 00:00（JST）');
});
