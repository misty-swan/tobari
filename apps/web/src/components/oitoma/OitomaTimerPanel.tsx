import { useEffect, useState, type FormEvent } from 'react';

import {
  computeOitomaTargetMs,
  defaultCustomTimeInput,
  formatCountdown,
  formatTargetClock,
  getDefaultLabelsForMode,
  OITOMA_TIMING_OPTIONS,
  type OitomaMode,
  type OitomaTimingPreset,
} from '../../lib/oitomaData';
import { useAppStore } from '../../stores/appStore';
import { useAuthStore } from '../../stores/authStore';
import { useOitomaStore } from '../../stores/oitomaStore';

export function OitomaTimerPanel() {
  const user = useAuthStore((state) => state.user);
  const openPlusSheet = useAppStore((state) => state.openPlusSheet);
  const showToast = useAppStore((state) => state.showToast);

  const status = useOitomaStore((state) => state.status);
  const activeMode = useOitomaStore((state) => state.mode);
  const activeLabel = useOitomaStore((state) => state.label);
  const targetAtMs = useOitomaStore((state) => state.targetAtMs);
  const soundEnabled = useOitomaStore((state) => state.soundEnabled);
  const customLabels = useOitomaStore((state) => state.customLabels);
  const armTimer = useOitomaStore((state) => state.armTimer);
  const cancelTimer = useOitomaStore((state) => state.cancelTimer);
  const triggerTimer = useOitomaStore((state) => state.triggerTimer);
  const addCustomLabel = useOitomaStore((state) => state.addCustomLabel);
  const removeCustomLabel = useOitomaStore((state) => state.removeCustomLabel);
  const setSoundEnabled = useOitomaStore((state) => state.setSoundEnabled);

  const isPlus = user?.plan_tier === 'plus';

  const [selectedMode, setSelectedMode] = useState<OitomaMode>('quiet_reminder');
  const [selectedPreset, setSelectedPreset] = useState<OitomaTimingPreset>('15m');
  const [customTime, setCustomTime] = useState<string>(() => defaultCustomTimeInput());
  const [selectedLabel, setSelectedLabel] = useState<string>(
    () => getDefaultLabelsForMode('quiet_reminder')[0],
  );
  const [newCustomLabel, setNewCustomLabel] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (status !== 'armed') {
      return undefined;
    }
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => {
      window.clearInterval(timer);
    };
  }, [status]);

  const effectiveMode: OitomaMode =
    isPlus && selectedMode === 'call_simulation' ? 'call_simulation' : 'quiet_reminder';

  const presetLabels = getDefaultLabelsForMode(effectiveMode);
  const allLabels = isPlus
    ? [...customLabels, ...presetLabels.filter((l) => !customLabels.includes(l))]
    : presetLabels;

  const handleSelectMode = (nextMode: OitomaMode) => {
    if (nextMode === 'call_simulation' && !isPlus) {
      openPlusSheet('feature');
      return;
    }
    setSelectedMode(nextMode);
    const nextDefaults = getDefaultLabelsForMode(nextMode);
    if (!customLabels.includes(selectedLabel)) {
      setSelectedLabel(nextDefaults[0]);
    }
  };

  const handleSaveCustomLabel = (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (!isPlus) {
      openPlusSheet('feature');
      return;
    }
    const result = addCustomLabel(newCustomLabel);
    if (!result.ok) {
      setFormError(result.message);
      return;
    }
    setSelectedLabel(result.value);
    setNewCustomLabel('');
    showToast('お暇ラベルを端末に保存しました。');
  };

  const handleArmTimer = () => {
    setFormError(null);
    const currentNow = Date.now();
    const targetMs = computeOitomaTargetMs(selectedPreset, customTime, currentNow);
    if (targetMs === null) {
      setFormError('時刻を HH:MM 形式で指定してください。');
      return;
    }
    setNowMs(currentNow);
    armTimer({
      mode: effectiveMode,
      label: selectedLabel,
      targetAtMs: targetMs,
    });
    showToast(`${formatTargetClock(targetMs)} に「お暇タイマー」をセットしました。`);
  };

  return (
    <section
      aria-labelledby="oitoma-panel-title"
      className="rounded-3xl border border-tobari-border bg-tobari-surface p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] tracking-[0.18em] text-tobari-accent-plus">
            OITOMA TIMER · お暇の支度
          </p>
          <h2
            id="oitoma-panel-title"
            className="mt-1 font-serif text-lg font-medium tracking-[0.04em]"
          >
            品格を保って抜けるための静かな合図
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-tobari-text-secondary">
            「お暇（おいとま）」は、長引く会話・会議・飲み会から角を立てずに席を立つための自分用リマインダーです。指定時刻になると、自然な予定確認画面を表示します。
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={soundEnabled}
          onClick={() => setSoundEnabled(!soundEnabled)}
          className={`cursor-pointer rounded-full border px-3 py-1 text-[11px] transition-colors ${
            soundEnabled
              ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
              : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary'
          }`}
        >
          控えめな音：{soundEnabled ? 'オン' : 'オフ'}
        </button>
      </div>

      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-3 py-2 text-[11px] text-tobari-text-secondary">
          <strong className="font-medium text-tobari-accent-plus">① 選ぶ</strong> 合図・時間・用件を設定
        </div>
        <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-3 py-2 text-[11px] text-tobari-text-secondary">
          <strong className="font-medium text-tobari-accent-plus">② 待つ</strong> この画面を開いて待機
        </div>
        <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-3 py-2 text-[11px] text-tobari-text-secondary">
          <strong className="font-medium text-tobari-accent-plus">③ 退席</strong> 時間になると画面でお知らせ
        </div>
      </div>

      {status === 'armed' && targetAtMs !== null ? (
        <div className="mt-5 space-y-4 rounded-2xl border border-tobari-accent-plus/60 bg-tobari-surface-subtle p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full border border-tobari-border bg-tobari-surface px-3 py-1 text-[11px] font-medium text-tobari-accent-plus">
              {activeMode === 'call_simulation'
                ? '着信風シミュレーション待機中'
                : '静かな予定通知待機中'}
            </span>
            <span className="text-xs text-tobari-text-secondary">
              予定時刻 {formatTargetClock(targetAtMs)}
            </span>
          </div>

          <div className="text-center">
            <p className="font-mono text-3xl font-medium tracking-[0.08em] text-tobari-text-primary">
              {formatCountdown(targetAtMs - nowMs)}
            </p>
            <p className="mt-1.5 text-xs text-tobari-text-secondary">「{activeLabel}」</p>
          </div>

          <div className="flex flex-wrap justify-center gap-2.5">
            <button
              type="button"
              onClick={triggerTimer}
              className="cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-surface px-4 py-2 text-xs text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
            >
              今すぐ表示を確かめる
            </button>
            <button
              type="button"
              onClick={() => {
                cancelTimer();
                showToast('お暇タイマーを解除しました。');
              }}
              className="cursor-pointer rounded-full border border-tobari-border px-4 py-2 text-xs text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
            >
              タイマーを解除
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-5 space-y-5">
          {/* Mode selector */}
          <div>
            <p className="text-xs font-medium text-tobari-text-secondary">合図のかたち</p>
            <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={effectiveMode === 'quiet_reminder'}
                onClick={() => handleSelectMode('quiet_reminder')}
                className={`cursor-pointer rounded-2xl border px-4 py-3 text-left transition-colors ${
                  effectiveMode === 'quiet_reminder'
                    ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                    : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs font-medium">
                  <span>静かな予定通知</span>
                  <span className="text-[11px] opacity-80">無料</span>
                </div>
                <p className="mt-1 text-[11px] opacity-85">
                  落ち着いたリマインダー画面でそっと時刻をお知らせします
                </p>
              </button>

              <button
                type="button"
                aria-pressed={effectiveMode === 'call_simulation'}
                onClick={() => handleSelectMode('call_simulation')}
                className={`cursor-pointer rounded-2xl border px-4 py-3 text-left transition-colors ${
                  effectiveMode === 'call_simulation'
                    ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                    : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs font-medium">
                  <span>着信風シミュレーション</span>
                  <span className="rounded-full border border-tobari-accent-plus/60 px-2 py-0.5 text-[10px] text-tobari-accent-plus">
                    帳・極
                  </span>
                </div>
                <p className="mt-1 text-[11px] opacity-85">
                  『帳』独自の落ち着いた連絡確認シミュレーション画面を開きます
                </p>
              </button>
            </div>
          </div>

          {/* Timing selector */}
          <div>
            <p className="text-xs font-medium text-tobari-text-secondary">お知らせする時間</p>
            <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {OITOMA_TIMING_OPTIONS.map((option) => {
                const active = selectedPreset === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedPreset(option.id)}
                    className={`cursor-pointer rounded-2xl border px-3 py-2.5 text-left transition-colors ${
                      active
                        ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                        : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
                    }`}
                  >
                    <div className="text-xs font-medium">{option.label}</div>
                    <div className="mt-0.5 text-[11px] opacity-85">{option.sublabel}</div>
                  </button>
                );
              })}
            </div>

            {selectedPreset === 'custom_time' && (
              <div className="mt-3 flex items-center gap-3">
                <label
                  htmlFor="oitoma-custom-time"
                  className="text-xs text-tobari-text-secondary"
                >
                  予定時刻：
                </label>
                <input
                  id="oitoma-custom-time"
                  type="time"
                  value={customTime}
                  onChange={(e) => setCustomTime(e.target.value)}
                  className="rounded-xl border border-tobari-border bg-tobari-surface-subtle px-3 py-1.5 text-xs text-tobari-text-primary focus:border-tobari-accent-plus focus:outline-none"
                />
              </div>
            )}
          </div>

          {/* Display label chips */}
          <div>
            <p className="text-xs font-medium text-tobari-text-secondary">画面に表示する用件</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {allLabels.map((label) => {
                const active = selectedLabel === label;
                const isCustom = customLabels.includes(label);
                return (
                  <div key={label} className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedLabel(label)}
                      className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs transition-colors ${
                        active
                          ? 'border-tobari-accent-plus bg-tobari-chip-active-bg font-medium text-tobari-chip-active-text'
                          : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
                      }`}
                    >
                      {label}
                    </button>
                    {isCustom && isPlus && (
                      <button
                        type="button"
                        aria-label={`${label}を削除`}
                        onClick={() => removeCustomLabel(label)}
                        className="cursor-pointer rounded-full px-1.5 py-1 text-[11px] text-tobari-text-secondary hover:text-tobari-urgency-high"
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {isPlus && (
              <form onSubmit={handleSaveCustomLabel} className="mt-3 flex gap-2">
                <input
                  type="text"
                  maxLength={24}
                  placeholder="カスタムラベルを端末に保存（24文字まで）"
                  value={newCustomLabel}
                  onChange={(e) => setNewCustomLabel(e.target.value)}
                  className="flex-1 rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-3.5 py-2 text-xs text-tobari-text-primary placeholder:text-tobari-text-secondary/60 focus:border-tobari-accent-plus focus:outline-none"
                />
                <button
                  type="submit"
                  className="cursor-pointer rounded-full border border-tobari-border-strong px-4 py-2 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
                >
                  保存
                </button>
              </form>
            )}
          </div>

          {formError && (
            <p role="alert" className="text-xs text-tobari-urgency-high">
              {formError}
            </p>
          )}

          <button
            type="button"
            onClick={handleArmTimer}
            className="w-full cursor-pointer rounded-full bg-tobari-btn-primary-bg px-5 py-2.5 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
          >
            お暇タイマーをセットする
          </button>
        </div>
      )}

      {/* PWA foreground-wait specification notice */}
      <div className="mt-5 rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-3.5 text-[11px] leading-relaxed text-tobari-text-secondary">
        <p className="font-medium text-tobari-text-primary">
          PWA 版での待機仕様について
        </p>
        <p className="mt-1">
          Web / PWA 版ではブラウザの仕様により、アプリ画面を前面で開いたまま待機すると時刻どおりに動作します（オフラインでも利用可能）。画面消灯中・バックグラウンドでの通知発火は Phase 2 ネイティブアプリ版で対応予定です。
        </p>
      </div>
    </section>
  );
}
