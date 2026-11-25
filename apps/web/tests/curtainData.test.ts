import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computeExpectedReturnIso,
  formatExpectedReturnLabel,
  getBatteryOption,
  getCurtainDragHint,
  getPresetMessageText,
  resolveEffectiveAmbientSound,
  resolveEffectiveCurtainTexture,
  shouldCommitCurtainToggle,
} from '../src/lib/curtainData.ts';

test('shouldCommitCurtainToggle enforces distance and release velocity thresholds', () => {
  // Lowering gestures
  assert.equal(shouldCommitCurtainToggle(0.35, 0, true), true);
  assert.equal(shouldCommitCurtainToggle(0.2, 0.5, true), true);
  assert.equal(shouldCommitCurtainToggle(0.2, 0.1, true), false);
  assert.equal(shouldCommitCurtainToggle(0.05, 0.9, true), false);

  // Raising gestures
  assert.equal(shouldCommitCurtainToggle(0.65, 0, false), true);
  assert.equal(shouldCommitCurtainToggle(0.8, -0.5, false), true);
  assert.equal(shouldCommitCurtainToggle(0.85, -0.1, false), false);
  assert.equal(shouldCommitCurtainToggle(0.95, -0.9, false), false);
});

test('computeExpectedReturnIso and helpers format rest duration, battery, and presets', () => {
  const baseMs = Date.UTC(2026, 10, 25, 1, 0, 0);
  const plus30m = computeExpectedReturnIso('30m', baseMs);
  assert.equal(plus30m, new Date(baseMs + 30 * 60 * 1000).toISOString());

  const undecided = computeExpectedReturnIso('undecided', baseMs);
  assert.equal(undecided, null);
  assert.equal(formatExpectedReturnLabel(null, 'undecided'), '戻る目安：未定（ゆっくり休む）');

  assert.equal(getBatteryOption(1).name, '新月');
  assert.equal(getBatteryOption(5).name, '満月');
  assert.equal(getPresetMessageText('resting'), 'ただいま帳を下ろしています');
  assert.equal(getPresetMessageText('quiet_night'), '今夜は静かに過ごしています');
});

test('Plus-tier texture and ambient sound resolvers fall back cleanly for free users', () => {
  assert.equal(resolveEffectiveCurtainTexture('silk', false), 'washi');
  assert.equal(resolveEffectiveCurtainTexture('rain_glass', true), 'rain_glass');
  assert.equal(resolveEffectiveAmbientSound('night_rain', false), 'none');
  assert.equal(resolveEffectiveAmbientSound('quiet_bowl', true), 'quiet_bowl');
});

test('getCurtainDragHint reflects lowering and raising commit thresholds', () => {
  assert.equal(getCurtainDragHint(0.18, 0, true), 'さらに下へ引く…');
  assert.equal(getCurtainDragHint(0.4, 0, true), '手を離すと帳が下ります');
  assert.equal(getCurtainDragHint(0.85, 0, false), 'さらに上へ押し上げる…');
  assert.equal(getCurtainDragHint(0.55, 0, false), '手を離すと帳が上がります');
});
