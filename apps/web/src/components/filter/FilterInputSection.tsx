import { useRef, useState } from 'react';

import {
  formatJstResetTime,
  MAX_FILTER_TEXT_CHARS,
  RELATIONSHIP_CHIPS,
  SAMPLE_FILTER_SCENARIOS,
  STANCE_OPTIONS,
} from '../../lib/filterData';
import { useAppStore } from '../../stores/appStore';
import { useFilterStore } from '../../stores/filterStore';

interface FilterInputSectionProps {
  isStreaming: boolean;
  canSubmit: boolean;
  clipboardHint: string | null;
  onSelectImageFile: (file: File) => void;
  onPasteFromClipboard: () => void;
  onSubmit: () => void;
  onAbort: () => void;
}

export function FilterInputSection({
  isStreaming,
  canSubmit,
  clipboardHint,
  onSelectImageFile,
  onPasteFromClipboard,
  onSubmit,
  onAbort,
}: FilterInputSectionProps) {
  const imageName = useFilterStore((state) => state.imageName);
  const imagePreviewUrl = useFilterStore((state) => state.imagePreviewUrl);
  const text = useFilterStore((state) => state.text);
  const relationship = useFilterStore((state) => state.relationship);
  const stance = useFilterStore((state) => state.stance);
  const quota = useFilterStore((state) => state.quota);
  const quotaStatus = useFilterStore((state) => state.quotaStatus);
  const isSamplePreview = useFilterStore((state) => state.isSamplePreview);
  const activeSampleId = useFilterStore((state) => state.activeSampleId);

  const setText = useFilterStore((state) => state.setText);
  const setRelationship = useFilterStore((state) => state.setRelationship);
  const setStance = useFilterStore((state) => state.setStance);
  const revokeImageOnly = useFilterStore((state) => state.revokeImageOnly);
  const loadSampleScenario = useFilterStore((state) => state.loadSampleScenario);
  const clearSamplePreview = useFilterStore((state) => state.clearSamplePreview);
  const openPlusSheet = useAppStore((state) => state.openPlusSheet);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragActive, setIsDragActive] = useState(false);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onSelectImageFile(file);
    }
    event.target.value = '';
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragActive(false);
    if (isStreaming) {
      return;
    }
    const file = event.dataTransfer.files?.[0];
    if (file) {
      onSelectImageFile(file);
    }
  };

  return (
    <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] tracking-[0.2em] text-tobari-text-secondary">
            FILTER · 濾過
          </p>
          <h1 className="mt-1 font-serif text-2xl font-medium tracking-[0.06em]">
            言葉のトゲをそっと漉す
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-tobari-text-secondary">
            気が重い連絡のスクショや本文を預けると、①緊急度と事実だけの要約、②そのまま使える返信案3つに整えます（登録不要・保存ゼロ）。
          </p>
        </div>

        <div className="rounded-full border border-tobari-border bg-tobari-surface-subtle px-3.5 py-1.5 text-[11px] text-tobari-text-secondary">
          {quotaStatus === 'ready' && quota ? (
            quota.tier === 'plus' ? (
              <span className="font-medium text-tobari-accent-plus">帳・極（無制限）</span>
            ) : (
              <span>
                本日の残り{' '}
                <strong className="font-medium text-tobari-text-primary">
                  {quota.remaining_today ?? 0} / {quota.daily_limit ?? 3}
                </strong>{' '}
                回
              </span>
            )
          ) : quotaStatus === 'offline' ? (
            <span>オフライン / API 未接続</span>
          ) : (
            <span>利用枠を確認中…</span>
          )}
        </div>
      </div>

      {quotaStatus === 'ready' && quota && quota.remaining_today === 0 && quota.tier !== 'plus' && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-tobari-urgency-medium/45 bg-tobari-surface-subtle px-4 py-2.5 text-xs leading-relaxed text-tobari-text-secondary">
          <span>
            本日の無料濾過（3回）を使い切りました。{formatJstResetTime(quota.reset_at)} にリセットされます。
          </span>
          <button
            type="button"
            onClick={() => openPlusSheet('quota')}
            className="shrink-0 cursor-pointer rounded-full border border-tobari-accent-plus/70 px-3 py-1 text-[11px] font-medium text-tobari-accent-plus transition-colors hover:border-tobari-accent-plus"
          >
            帳・極を見る
          </button>
        </div>
      )}

      {/* 1 -> 2 -> 3 Step Orientation Strip */}
      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-3 py-2 text-[11px]">
          <span className="font-medium text-tobari-accent-plus">STEP 1</span>
          <span className="ml-1.5 text-tobari-text-primary">スクショ貼付 / 本文入力</span>
        </div>
        <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-3 py-2 text-[11px]">
          <span className="font-medium text-tobari-accent-plus">STEP 2</span>
          <span className="ml-1.5 text-tobari-text-primary">相手との関係を選ぶ</span>
        </div>
        <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-3 py-2 text-[11px]">
          <span className="font-medium text-tobari-accent-plus">STEP 3</span>
          <span className="ml-1.5 text-tobari-text-primary">要約と返信案をコピー</span>
        </div>
      </div>

      {/* Zero-quota 1-tap sample scenarios */}
      <div className="mt-3 rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-medium text-tobari-text-primary">
            まずはサンプルで雰囲気を見る（回数消費なし）
          </p>
          {isSamplePreview && (
            <button
              type="button"
              disabled={isStreaming}
              onClick={clearSamplePreview}
              className="cursor-pointer text-[11px] text-tobari-accent-plus underline underline-offset-4 hover:opacity-85 disabled:opacity-50"
            >
              サンプルをクリアして自分の文を入れる
            </button>
          )}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {SAMPLE_FILTER_SCENARIOS.map((scenario) => {
            const active = isSamplePreview && activeSampleId === scenario.id;
            return (
              <button
                key={scenario.id}
                type="button"
                disabled={isStreaming}
                aria-pressed={active}
                onClick={() => loadSampleScenario(scenario.id)}
                className={`cursor-pointer rounded-full border px-3 py-1 text-[11px] transition-colors disabled:opacity-50 ${
                  active
                    ? 'border-tobari-accent-plus bg-tobari-chip-active-bg font-medium text-tobari-chip-active-text'
                    : 'border-tobari-border bg-tobari-surface text-tobari-text-secondary hover:border-tobari-accent-plus hover:text-tobari-text-primary'
                }`}
              >
                {scenario.chipLabel}
              </button>
            );
          })}
        </div>
      </div>

      {/* Quick Input Actions: Clipboard 1-tap + Image Picker / Dropzone */}
      <div
        onDragOver={(event) => {
          event.preventDefault();
          if (!isStreaming) {
            setIsDragActive(true);
          }
        }}
        onDragLeave={() => setIsDragActive(false)}
        onDrop={handleDrop}
        className={`mt-5 rounded-2xl border border-dashed p-4 transition-colors ${
          isDragActive
            ? 'border-tobari-accent-plus bg-tobari-chip-active-bg/60'
            : 'border-tobari-border-strong bg-tobari-surface-subtle'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={handleFileChange}
          className="sr-only"
          aria-label="スクリーンショット画像を選択"
        />

        <div className="grid gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            disabled={isStreaming}
            onClick={onPasteFromClipboard}
            className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl bg-tobari-btn-primary-bg px-4 py-3 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>クリップボードから貼り付け</span>
          </button>

          <button
            type="button"
            disabled={isStreaming}
            onClick={() => fileInputRef.current?.click()}
            className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl border border-tobari-border-strong bg-tobari-surface px-4 py-3 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>スクショ画像を選ぶ</span>
          </button>
        </div>

        <p className="mt-2.5 text-center text-[11px] text-tobari-text-secondary">
          PNG / JPEG / WebP（10MB まで） · ドラッグ＆ドロップまたは Cmd/Ctrl+V にも対応
        </p>

        {clipboardHint && (
          <p className="mt-2 text-center text-xs text-tobari-urgency-medium">
            {clipboardHint}
          </p>
        )}
      </div>

      {/* Selected Image Ephemeral Preview */}
      {imagePreviewUrl && (
        <div className="mt-4 flex items-center justify-between gap-4 rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-3">
          <div className="flex min-w-0 items-center gap-3">
            <img
              src={imagePreviewUrl}
              alt="濾過対象スクリーンショットのプレビュー"
              className="h-14 w-14 shrink-0 rounded-xl border border-tobari-border object-cover"
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-tobari-text-primary">
                {imageName ?? '選択中の画像'}
              </p>
              <p className="mt-0.5 text-[11px] text-tobari-text-secondary">
                端末メモリ上のみ · 濾過完了またはコピー時に破棄されます
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isStreaming}
            onClick={revokeImageOnly}
            className="shrink-0 cursor-pointer rounded-full border border-tobari-border px-3 py-1.5 text-[11px] text-tobari-text-secondary transition-colors hover:text-tobari-text-primary disabled:opacity-50"
          >
            外す
          </button>
        </div>
      )}

      {/* Message Text Input */}
      <div className="mt-4">
        <div className="flex items-center justify-between">
          <label
            htmlFor="filter-message-text"
            className="text-xs font-medium text-tobari-text-secondary"
          >
            メッセージ本文（画像なしでも実行できます）
          </label>
          <span className="text-[11px] text-tobari-text-secondary">
            {text.length} / {MAX_FILTER_TEXT_CHARS}
          </span>
        </div>
        <textarea
          id="filter-message-text"
          rows={4}
          maxLength={MAX_FILTER_TEXT_CHARS}
          disabled={isStreaming}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="気が重いメッセージや長文をそのまま貼り付けてください。"
          className="mt-2 w-full resize-y rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-4 py-3 text-sm leading-relaxed text-tobari-text-primary placeholder:text-tobari-text-secondary/75 focus:border-tobari-accent-plus focus:outline-none disabled:opacity-60"
        />
      </div>

      {/* Relationship 6 Chips + Auto */}
      <div className="mt-5">
        <p className="text-xs font-medium text-tobari-text-secondary">相手との関係性</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {RELATIONSHIP_CHIPS.map((chip) => {
            const active = relationship === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                disabled={isStreaming}
                aria-pressed={active}
                onClick={() => setRelationship(chip.id)}
                className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs transition-colors disabled:opacity-50 ${
                  active
                    ? 'border-tobari-accent-plus bg-tobari-chip-active-bg font-medium text-tobari-chip-active-text'
                    : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Stance Chips */}
      <div className="mt-4">
        <p className="text-xs font-medium text-tobari-text-secondary">返事の方向性</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {STANCE_OPTIONS.map((option) => {
            const active = stance === option.id;
            return (
              <button
                key={option.id}
                type="button"
                disabled={isStreaming}
                aria-pressed={active}
                onClick={() => setStance(option.id)}
                className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs transition-colors disabled:opacity-50 ${
                  active
                    ? 'border-tobari-accent-plus bg-tobari-chip-active-bg font-medium text-tobari-chip-active-text'
                    : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Primary Submit / Abort Action */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <span className="text-[11px] text-tobari-text-secondary">
          預けた画像と文面はサーバーに保存されません
        </span>

        {isStreaming ? (
          <button
            type="button"
            onClick={onAbort}
            className="cursor-pointer rounded-full border border-tobari-urgency-high/70 bg-tobari-surface-subtle px-5 py-2.5 text-xs font-medium text-tobari-urgency-high transition-colors hover:border-tobari-urgency-high"
          >
            濾過を中断する
          </button>
        ) : (
          <button
            type="button"
            disabled={!canSubmit}
            onClick={onSubmit}
            className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-6 py-2.5 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            言葉を濾過する
          </button>
        )}
      </div>
    </section>
  );
}
