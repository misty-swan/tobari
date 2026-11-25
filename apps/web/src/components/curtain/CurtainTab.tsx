import {
  AMBIENT_SOUND_OPTIONS,
  BATTERY_LEVEL_OPTIONS,
  CURTAIN_TEXTURE_OPTIONS,
  formatExpectedReturnLabel,
  getBatteryOption,
  getPresetMessageText,
  PRESET_MESSAGE_OPTIONS,
  resolveEffectiveAmbientSound,
  resolveEffectiveCurtainTexture,
  REST_DURATION_OPTIONS,
  type AmbientSoundId,
  type CurtainTextureId,
} from '../../lib/curtainData';
import { useAppStore, type TobariTab } from '../../stores/appStore';
import { useAuthStore } from '../../stores/authStore';
import { useCurtainStore } from '../../stores/curtainStore';
import { OitomaTimerPanel } from '../oitoma/OitomaTimerPanel';
import { MoonPhaseIcon } from './MoonPhaseIcon';
import { WashiTexture } from './WashiTexture';

interface CurtainTabProps {
  onSelectTab?: (tab: TobariTab) => void;
}

export function CurtainTab({ onSelectTab }: CurtainTabProps) {
  const curtainState = useCurtainStore((state) => state.curtainState);
  const restDuration = useCurtainStore((state) => state.restDuration);
  const restUntilIso = useCurtainStore((state) => state.restUntilIso);
  const batteryLevel = useCurtainStore((state) => state.batteryLevel);
  const presetMessageCode = useCurtainStore((state) => state.presetMessageCode);
  const curtainTexture = useCurtainStore((state) => state.curtainTexture);
  const ambientSound = useCurtainStore((state) => state.ambientSound);
  const ambientPlaying = useCurtainStore((state) => state.ambientPlaying);

  const lowerCurtain = useCurtainStore((state) => state.lowerCurtain);
  const raiseCurtain = useCurtainStore((state) => state.raiseCurtain);
  const setRestDuration = useCurtainStore((state) => state.setRestDuration);
  const setBatteryLevel = useCurtainStore((state) => state.setBatteryLevel);
  const setPresetMessageCode = useCurtainStore((state) => state.setPresetMessageCode);
  const setCurtainTexture = useCurtainStore((state) => state.setCurtainTexture);
  const setAmbientSound = useCurtainStore((state) => state.setAmbientSound);
  const setAmbientPlaying = useCurtainStore((state) => state.setAmbientPlaying);

  const setActiveTab = useAppStore((state) => state.setActiveTab);
  const guideDismissed = useAppStore((state) => state.guideDismissed);
  const dismissGuide = useAppStore((state) => state.dismissGuide);
  const reopenGuide = useAppStore((state) => state.reopenGuide);
  const setPendingSampleScenarioId = useAppStore((state) => state.setPendingSampleScenarioId);
  const openPlusSheet = useAppStore((state) => state.openPlusSheet);
  const showToast = useAppStore((state) => state.showToast);
  const isPlus = useAuthStore((state) => state.user?.plan_tier === 'plus');

  const isLowered = curtainState === 'lowered';
  const effectiveTexture = resolveEffectiveCurtainTexture(curtainTexture, isPlus);
  const effectiveSound = resolveEffectiveAmbientSound(ambientSound, isPlus);
  const batteryOption = getBatteryOption(batteryLevel);
  const presetText = getPresetMessageText(presetMessageCode);
  const expectedReturnLabel = formatExpectedReturnLabel(restUntilIso, restDuration);

  const navigateTab = (tab: TobariTab) => {
    if (onSelectTab) {
      onSelectTab(tab);
    } else {
      setActiveTab(tab);
    }
  };

  const handleOpenSampleFilter = () => {
    setPendingSampleScenarioId('boss_urgent');
    navigateTab('filter');
  };

  const handleScrollToOitoma = () => {
    if (typeof document === 'undefined') {
      return;
    }
    const target = document.getElementById('oitoma-section');
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSelectTexture = (nextTexture: CurtainTextureId, plusOnly: boolean) => {
    if (plusOnly && !isPlus) {
      openPlusSheet('feature');
      return;
    }
    setCurtainTexture(nextTexture);
  };

  const handleSelectAmbientSound = (nextSound: AmbientSoundId, plusOnly: boolean) => {
    if (plusOnly && !isPlus) {
      openPlusSheet('feature');
      return;
    }
    setAmbientSound(nextSound);
    if (nextSound === 'none') {
      setAmbientPlaying(false);
    } else if (curtainState === 'lowered') {
      setAmbientPlaying(true);
    } else {
      showToast('帳を下ろすと環境音が再生できます。');
    }
  };

  return (
    <div className="space-y-6">
      {/* First-Visit Orientation Card (dismissible & reopenable) */}
      {!guideDismissed && (
        <section
          aria-labelledby="tobari-first-visit-guide-title"
          className="rounded-3xl border border-tobari-accent-plus/45 bg-tobari-surface p-6"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-medium tracking-[0.18em] text-tobari-accent-plus">
                FIRST GUIDE · はじめての方へ
              </p>
              <h1
                id="tobari-first-visit-guide-title"
                className="mt-1 font-serif text-xl font-medium tracking-[0.05em]"
              >
                いまの気分に合わせて選べます
              </h1>
            </div>
            <button
              type="button"
              onClick={dismissGuide}
              className="shrink-0 cursor-pointer rounded-full border border-tobari-border px-3 py-1 text-[11px] text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
            >
              閉じる
            </button>
          </div>

          <div className="mt-4 space-y-2.5">
            <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-serif text-sm font-medium text-tobari-text-primary">
                    ① 濾過（ろか）：重たい連絡の角を落としたい
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-tobari-text-secondary">
                    スクショや文章を預けて、事実だけの要約と返信案3つを作ります（保存ゼロ・1日3回無料）。
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleOpenSampleFilter}
                    className="cursor-pointer rounded-full border border-tobari-accent-plus/70 bg-tobari-surface px-3 py-1.5 text-[11px] font-medium text-tobari-accent-plus transition-colors hover:border-tobari-accent-plus"
                  >
                    サンプルで試す
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateTab('filter')}
                    className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-3.5 py-1.5 text-[11px] font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
                  >
                    濾過を開く
                  </button>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-serif text-sm font-medium text-tobari-text-primary">
                    ② 帳（とばり）：いまは連絡から離れて休みたい
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-tobari-text-secondary">
                    画面上端のバーを下へ引くかボタンで幕を下ろし、静養モードに入ります。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => lowerCurtain({ expandSanctuary: true })}
                  className="self-start shrink-0 cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-surface px-3.5 py-1.5 text-[11px] font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus sm:self-auto"
                >
                  静養幕を広げる
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-serif text-sm font-medium text-tobari-text-primary">
                    ③ 結び・お暇：距離をやさしく保ちたい
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-tobari-text-secondary">
                    親しい相手へ静養中だけを伝える「結び」と、長引く場から抜ける「お暇タイマー」。
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => navigateTab('musubi')}
                    className="cursor-pointer rounded-full border border-tobari-border bg-tobari-surface px-3 py-1.5 text-[11px] text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
                  >
                    結びを見る
                  </button>
                  <button
                    type="button"
                    onClick={handleScrollToOitoma}
                    className="cursor-pointer rounded-full border border-tobari-border bg-tobari-surface px-3 py-1.5 text-[11px] text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
                  >
                    お暇タイマーへ ↓
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Primary Curtain Status & Rest Duration Card */}
      <section className="relative overflow-hidden rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-14 overflow-hidden border-b border-[var(--tobari-curtain-trim)] bg-[var(--tobari-curtain-hem-bg)]/55"
        >
          <WashiTexture className="text-tobari-text-primary opacity-60" texture={effectiveTexture} />
        </div>

        <div className="relative z-10 flex items-start justify-between gap-4 pt-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[11px] tracking-[0.2em] text-tobari-text-secondary">
                SANCTUARY · 帳
              </p>
              {guideDismissed && (
                <button
                  type="button"
                  onClick={reopenGuide}
                  className="cursor-pointer rounded-full border border-tobari-border bg-tobari-surface-subtle px-2.5 py-0.5 text-[11px] text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
                >
                  使い方ガイドを表示
                </button>
              )}
            </div>
            {guideDismissed ? (
              <h1 className="mt-1.5 font-serif text-2xl font-medium tracking-[0.06em]">
                {isLowered ? '帳が下りています' : '帳は上がっています'}
              </h1>
            ) : (
              <h2 className="mt-1.5 font-serif text-2xl font-medium tracking-[0.06em]">
                {isLowered ? '帳が下りています' : '帳は上がっています'}
              </h2>
            )}
            <p className="mt-2 text-sm leading-relaxed text-tobari-text-secondary">
              {isLowered
                ? `「${presetText}」 · ${expectedReturnLabel}`
                : '自分の気持ちを切り替えるための幕です。下ろしている間も「濾過」や「お暇タイマー」はそのまま使えます。'}
            </p>
          </div>

          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-tobari-border bg-tobari-surface-subtle text-tobari-accent-plus">
            <MoonPhaseIcon level={batteryLevel} className="h-7 w-7" />
          </div>
        </div>

        <div className="relative z-10 mt-5 flex flex-wrap items-center gap-3">
          {isLowered ? (
            <>
              <button
                type="button"
                onClick={raiseCurtain}
                className="cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-surface-subtle px-5 py-2.5 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
              >
                帳を上げる
              </button>
              <button
                type="button"
                onClick={() => lowerCurtain({ expandSanctuary: true })}
                className="cursor-pointer rounded-full border border-tobari-border px-4 py-2.5 text-xs text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
              >
                静養幕を広げる
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => lowerCurtain({ expandSanctuary: true })}
              className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-6 py-2.5 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
            >
              帳を下ろす（静養モードへ）
            </button>
          )}
        </div>

        {/* Integrated Rest Duration Selector */}
        <div className="relative z-10 mt-6 border-t border-tobari-border pt-5">
          <div className="flex items-center justify-between gap-2">
            {guideDismissed ? (
              <h2 className="font-serif text-sm font-medium tracking-[0.04em]">
                静養時間の目安
              </h2>
            ) : (
              <h3 className="font-serif text-sm font-medium tracking-[0.04em]">
                静養時間の目安
              </h3>
            )}
            <span className="text-[11px] text-tobari-text-secondary">端末ローカル完結</span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {REST_DURATION_OPTIONS.map((option) => {
              const active = restDuration === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRestDuration(option.id)}
                  className={`cursor-pointer rounded-2xl border px-3 py-2.5 text-left transition-colors ${
                    active
                      ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                      : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
                  }`}
                >
                  <div className="text-xs font-medium">{option.label}</div>
                  <div className="mt-0.5 text-[11px]">{option.sublabel}</div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* High-priority Shortcut to Filter */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-[11px] tracking-[0.16em] text-tobari-accent-plus">
              FILTER · 濾過（1日3回無料・登録不要）
            </p>
            <h2 className="mt-1 font-serif text-base font-medium text-tobari-text-primary">
              重たい連絡のトゲを漉す
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-tobari-text-secondary">
              スクショや本文を預けて、事実だけの要約と角の立たない返事（3案）を整えます。
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <button
              type="button"
              onClick={handleOpenSampleFilter}
              className="cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-surface-subtle px-3.5 py-2 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
            >
              サンプルを見る
            </button>
            <button
              type="button"
              onClick={() => navigateTab('filter')}
              className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-4 py-2 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
            >
              濾過タブへ
            </button>
          </div>
        </div>
      </section>

      {/* Contextualized Status Memo: Social Battery (Lunar Phases) & Preset One-Line */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif text-base font-medium tracking-[0.04em]">
            自分の状態メモ（月相 ＆ ひとこと）
          </h2>
          <span className="text-xs font-medium text-tobari-accent-plus">
            {batteryOption.name} · {batteryOption.caption}
          </span>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-tobari-text-secondary">
          いまの心の余裕（新月＝休息が必要 〜 満月＝余裕あり）を表すメモです。ログインして「結び」をオンにした時だけ、選んだ相手にも静かに反映されます。
        </p>

        <div className="mt-4 grid grid-cols-5 gap-2">
          {BATTERY_LEVEL_OPTIONS.map((item) => {
            const active = batteryLevel === item.level;
            return (
              <button
                key={item.level}
                type="button"
                aria-pressed={active}
                onClick={() => setBatteryLevel(item.level)}
                className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-2xl border px-2 py-3 transition-colors ${
                  active
                    ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                    : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
                }`}
              >
                <MoonPhaseIcon level={item.level} className="h-5 w-5" />
                <span className="text-[11px] font-medium">{item.name}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-5 border-t border-tobari-border pt-4">
          <p className="text-xs font-medium text-tobari-text-secondary">
            ひとこと状態メモ（静養幕・共有札に表示）
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {PRESET_MESSAGE_OPTIONS.map((option) => {
              const active = presetMessageCode === option.code;
              return (
                <button
                  key={option.code}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPresetMessageCode(option.code)}
                  className={`cursor-pointer rounded-full border px-3.5 py-2 text-xs transition-colors ${
                    active
                      ? 'border-tobari-accent-plus bg-tobari-chip-active-bg font-medium text-tobari-chip-active-text'
                      : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
                  }`}
                >
                  {option.text}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Curtain Texture & Offline Ambient Sound (Tobari Plus Unlock) */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-serif text-base font-medium tracking-[0.04em]">
              静養中の空間づくり（幕の質感 ＆ 環境音）
            </h2>
            <p className="mt-1 text-xs text-tobari-text-secondary">
              帳を下ろした時の手触りと、端末内で鳴らす静かな環境音（オフライン対応）を選べます。
            </p>
          </div>
          <span className="text-[11px] text-tobari-accent-plus">
            {isPlus ? '帳・極 解放済み' : '一部『帳・極』限定'}
          </span>
        </div>

        <div className="mt-4">
          <p className="text-xs font-medium text-tobari-text-secondary">幕のテクスチャ</p>
          <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {CURTAIN_TEXTURE_OPTIONS.map((option) => {
              const active = effectiveTexture === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectTexture(option.id, option.plusOnly)}
                  className={`cursor-pointer rounded-2xl border px-3 py-2.5 text-left transition-colors ${
                    active
                      ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                      : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-xs font-medium">
                    <span>{option.label}</span>
                    {option.plusOnly && !isPlus && (
                      <span className="text-[10px] text-tobari-accent-plus">極</span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px]">{option.description}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-tobari-text-secondary">静養中の環境音</p>
            {isPlus && effectiveSound !== 'none' && isLowered && (
              <button
                type="button"
                onClick={() => setAmbientPlaying(!ambientPlaying)}
                className="cursor-pointer rounded-full border border-tobari-border-strong px-3 py-1 text-[11px] font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
              >
                {ambientPlaying ? '環境音を止める' : '環境音を鳴らす'}
              </button>
            )}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {AMBIENT_SOUND_OPTIONS.map((option) => {
              const active = effectiveSound === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectAmbientSound(option.id, option.plusOnly)}
                  className={`cursor-pointer rounded-2xl border px-3 py-2.5 text-left transition-colors ${
                    active
                      ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                      : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-xs font-medium">
                    <span>{option.label}</span>
                    {option.plusOnly && !isPlus && (
                      <span className="text-[10px] text-tobari-accent-plus">極</span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px]">{option.description}</div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Oitoma Timer */}
      <div id="oitoma-section">
        <OitomaTimerPanel />
      </div>
    </div>
  );
}
