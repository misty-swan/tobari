import { motion } from 'framer-motion';

import type {
  RefineAdjustment,
  ReplyOption,
  ReplyStyle,
  SseReplyResultEvent,
} from '../../api/types';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { REFINEMENT_CHIPS } from '../../lib/filterData';

interface FilterReplyCardsProps {
  isWaitingStage2: boolean;
  replyResult: SseReplyResultEvent | null;
  selectedStyle: ReplyStyle;
  refiningAdjustment: RefineAdjustment | null;
  onSelectStyle: (style: ReplyStyle) => void;
  onCopyReply: (option: ReplyOption) => void;
  onTapAdjustment: (adjustment: RefineAdjustment) => void;
}

const SILK_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function FilterReplyCards({
  isWaitingStage2,
  replyResult,
  selectedStyle,
  refiningAdjustment,
  onSelectStyle,
  onCopyReply,
  onTapAdjustment,
}: FilterReplyCardsProps) {
  const reducedMotion = useReducedMotion();

  if (isWaitingStage2 && !replyResult) {
    return (
      <section
        aria-live="polite"
        className="rounded-3xl border border-tobari-border bg-tobari-surface p-6"
      >
        <p className="font-serif text-sm text-tobari-text-secondary">
          関係性に合わせた角の立たない返事を整えています…
        </p>
        <div className="mt-4 space-y-3">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-24 animate-pulse rounded-2xl border border-tobari-border bg-tobari-surface-subtle"
            />
          ))}
        </div>
      </section>
    );
  }

  if (!replyResult) {
    return null;
  }

  const activeReply =
    replyResult.replies.find((item) => item.style === selectedStyle) ??
    replyResult.replies[0];

  return (
    <motion.section
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0.01 : 0.45, ease: SILK_EASE }}
      aria-label="第2段階：返信案"
      className="space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h2 className="font-serif text-base font-medium tracking-[0.04em]">
          選べる返信案（3パターン）
        </h2>
        <span className="text-[11px] text-tobari-text-secondary">
          {replyResult.model_tier === 'hydrogen'
            ? '極モデル生成'
            : replyResult.fallback
              ? '標準モデルへ自動切替'
              : '標準モデル生成'}
        </span>
      </div>

      <div className="space-y-3">
        {replyResult.replies.map((option, index) => {
          const isSelected = option.style === (activeReply?.style ?? selectedStyle);
          return (
            <motion.article
              key={option.style}
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: reducedMotion ? 0.01 : 0.36,
                delay: reducedMotion ? 0 : index * 0.07,
                ease: SILK_EASE,
              }}
              onClick={() => onSelectStyle(option.style)}
              className={`rounded-3xl border bg-tobari-surface p-5 transition-colors ${
                isSelected
                  ? 'border-tobari-accent-plus'
                  : 'border-tobari-border hover:border-tobari-border-strong'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <span
                  className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium ${
                    isSelected
                      ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                      : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary'
                  }`}
                >
                  {option.label}
                </span>

                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelectStyle(option.style);
                    onCopyReply(option);
                  }}
                  className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-4 py-1.5 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
                >
                  コピー
                </button>
              </div>

              <p className="mt-3.5 whitespace-pre-wrap text-sm leading-relaxed text-tobari-text-primary">
                {option.text}
              </p>

              <p className="mt-2.5 text-xs leading-relaxed text-tobari-text-secondary">
                {option.note}
              </p>
            </motion.article>
          );
        })}
      </div>

      {/* Tone Refinement 5 Chips */}
      <div className="rounded-3xl border border-tobari-border bg-tobari-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-tobari-text-primary">
            トーンを微調整する
            {activeReply && (
              <span className="ml-2 font-normal text-tobari-text-secondary">
                （対象：{activeReply.label}）
              </span>
            )}
          </p>
          <span className="text-[11px] text-tobari-accent-plus">帳・極 / お試し対象</span>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {REFINEMENT_CHIPS.map((chip) => {
            const busy = refiningAdjustment === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                disabled={refiningAdjustment !== null}
                onClick={() => onTapAdjustment(chip.id)}
                className="cursor-pointer rounded-full border border-tobari-border bg-tobari-surface-subtle px-3.5 py-1.5 text-xs text-tobari-text-primary transition-colors hover:border-tobari-accent-plus disabled:opacity-50"
              >
                {busy ? '調整中…' : chip.label}
              </button>
            );
          })}
        </div>
      </div>
    </motion.section>
  );
}
