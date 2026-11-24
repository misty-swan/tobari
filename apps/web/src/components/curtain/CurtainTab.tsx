import {
  BATTERY_LEVEL_OPTIONS,
  formatExpectedReturnLabel,
  getBatteryOption,
  getPresetMessageText,
  PRESET_MESSAGE_OPTIONS,
  REST_DURATION_OPTIONS,
} from '../../lib/curtainData';
import { useAppStore } from '../../stores/appStore';
import { useCurtainStore } from '../../stores/curtainStore';
import { MoonPhaseIcon } from './MoonPhaseIcon';

export function CurtainTab() {
  const curtainState = useCurtainStore((state) => state.curtainState);
  const restDuration = useCurtainStore((state) => state.restDuration);
  const restUntilIso = useCurtainStore((state) => state.restUntilIso);
  const batteryLevel = useCurtainStore((state) => state.batteryLevel);
  const presetMessageCode = useCurtainStore((state) => state.presetMessageCode);

  const lowerCurtain = useCurtainStore((state) => state.lowerCurtain);
  const raiseCurtain = useCurtainStore((state) => state.raiseCurtain);
  const setRestDuration = useCurtainStore((state) => state.setRestDuration);
  const setBatteryLevel = useCurtainStore((state) => state.setBatteryLevel);
  const setPresetMessageCode = useCurtainStore((state) => state.setPresetMessageCode);

  const setActiveTab = useAppStore((state) => state.setActiveTab);

  const isLowered = curtainState === 'lowered';
  const batteryOption = getBatteryOption(batteryLevel);
  const presetText = getPresetMessageText(presetMessageCode);
  const expectedReturnLabel = formatExpectedReturnLabel(restUntilIso, restDuration);

  return (
    <div className="space-y-6">
      {/* Primary Curtain Status Card */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] tracking-[0.2em] text-tobari-text-secondary">
              SANCTUARY · 帳
            </p>
            <h1 className="mt-1.5 font-serif text-2xl font-medium tracking-[0.06em]">
              {isLowered ? '帳が下りています' : '帳は上がっています'}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-tobari-text-secondary">
              {isLowered
                ? `「${presetText}」 · ${expectedReturnLabel}`
                : '上のハンドルを下に引くか、下のボタンから静かに帳を下ろせます。'}
            </p>
          </div>

          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-tobari-border bg-tobari-surface-subtle text-tobari-accent-plus">
            <MoonPhaseIcon level={batteryLevel} className="h-6 w-6" />
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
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
      </section>

      {/* Rest Duration Selection */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-serif text-base font-medium tracking-[0.04em]">
            静養時間の目安
          </h2>
          <span className="text-xs text-tobari-text-secondary">端末ローカル完結</span>
        </div>

        <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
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
                <div className="mt-0.5 text-[11px] opacity-85">{option.sublabel}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Social Battery (Lunar Phases 1-5) */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-serif text-base font-medium tracking-[0.04em]">
            現在の社会的バッテリー
          </h2>
          <span className="text-xs font-medium text-tobari-accent-plus">
            {batteryOption.name} · {batteryOption.caption}
          </span>
        </div>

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
      </section>

      {/* Preset One-Line Status */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-serif text-base font-medium tracking-[0.04em]">
            ひとこと状態メモ
          </h2>
          <span className="text-[11px] text-tobari-text-secondary">
            ログイン後に「結び」へ反映可
          </span>
        </div>

        <div className="mt-3.5 flex flex-wrap gap-2">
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
      </section>

      {/* Shortcut to Filter + Quiet Oitoma Timer Preview */}
      <div className="grid gap-4 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => setActiveTab('filter')}
          className="cursor-pointer rounded-3xl border border-tobari-border bg-tobari-surface p-5 text-left transition-colors hover:border-tobari-accent-plus"
        >
          <p className="text-[11px] tracking-[0.16em] text-tobari-accent-plus">FILTER · 濾過</p>
          <p className="mt-1.5 font-serif text-base font-medium text-tobari-text-primary">
            重たい連絡のトゲを漉す
          </p>
          <p className="mt-1 text-xs leading-relaxed text-tobari-text-secondary">
            スクショや本文を預けて、事実だけの要約と角の立たない返事を整えます。
          </p>
        </button>

        <div className="rounded-3xl border border-tobari-border bg-tobari-surface-subtle p-5">
          <p className="text-[11px] tracking-[0.16em] text-tobari-text-secondary">
            COMING IN WEEK 4
          </p>
          <p className="mt-1.5 font-serif text-base font-medium text-tobari-text-primary">
            お暇の支度（お暇タイマー）
          </p>
          <p className="mt-1 text-xs leading-relaxed text-tobari-text-secondary">
            場から品格を保って抜けるための静かな予定通知は、次回マイルストーンで実装予定です。
          </p>
        </div>
      </div>
    </div>
  );
}
