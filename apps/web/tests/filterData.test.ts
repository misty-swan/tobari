import assert from 'node:assert/strict';
import test from 'node:test';

import {
  formatJstResetTime,
  getSampleFilterScenario,
  MAX_FILTER_IMAGE_BYTES,
  RELATIONSHIP_CHIPS,
  REFINEMENT_CHIPS,
  SAMPLE_FILTER_SCENARIOS,
  validateFilterImage,
} from '../src/lib/filterData.ts';
import { useFilterStore } from '../src/stores/filterStore.ts';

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

test('SAMPLE_FILTER_SCENARIOS provides 3 complete zero-quota preview scenarios', () => {
  assert.equal(SAMPLE_FILTER_SCENARIOS.length, 3);
  for (const scenario of SAMPLE_FILTER_SCENARIOS) {
    assert.ok(scenario.sampleText.trim().length > 0);
    assert.ok(scenario.filterResult.summary.trim().length > 0);
    assert.ok(scenario.filterResult.comfort_note.trim().length > 0);
    assert.deepEqual(
      scenario.replyResult.replies.map((r) => r.style),
      ['polite', 'soft', 'hold'],
    );
    assert.equal(getSampleFilterScenario(scenario.id)?.id, scenario.id);
  }
});

test('useFilterStore loadSampleScenario revokes active image ObjectURL and resets cleanly', () => {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const revoked: string[] = [];

  URL.createObjectURL = () => 'blob:tobari-sample-test/1';
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url);
  };

  try {
    const store = useFilterStore.getState();
    store.resetVolatileSession();
    store.setImage(new Blob(['img'], { type: 'image/png' }), 'shot.png');

    const loaded = store.loadSampleScenario('friend_decline');
    assert.equal(loaded, true);
    assert.deepEqual(revoked, ['blob:tobari-sample-test/1']);

    const afterLoad = useFilterStore.getState();
    assert.equal(afterLoad.isSamplePreview, true);
    assert.equal(afterLoad.activeSampleId, 'friend_decline');
    assert.equal(afterLoad.phase, 'done');
    assert.equal(afterLoad.imagePreviewUrl, null);
    assert.equal(afterLoad.replyResult?.replies.length, 3);

    afterLoad.setText('自分で入力した文章');
    assert.equal(useFilterStore.getState().isSamplePreview, false);
    assert.equal(useFilterStore.getState().activeSampleId, null);

    afterLoad.clearSamplePreview();
    assert.equal(useFilterStore.getState().phase, 'idle');
    assert.equal(useFilterStore.getState().filterResult, null);
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    useFilterStore.getState().resetVolatileSession();
  }
});
