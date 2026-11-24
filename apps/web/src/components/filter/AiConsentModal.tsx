import { useEffect, type MouseEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

import { useReducedMotion } from '../../hooks/useReducedMotion';

interface AiConsentModalProps {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onOpenPrivacy: () => void;
}

const SILK_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function AiConsentModal({
  open,
  onConfirm,
  onCancel,
  onOpenPrivacy,
}: AiConsentModalProps) {
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onCancel]);

  const handlePrivacyClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    onOpenPrivacy();
  };

  return (
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-consent-title"
          className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.25, ease: SILK_EASE }}
            onClick={onCancel}
            className="absolute inset-0 bg-black/60 backdrop-blur-xs"
          />

          <motion.div
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.32, ease: SILK_EASE }}
            className="relative z-10 w-full max-w-md rounded-t-3xl border border-tobari-border-strong bg-tobari-surface px-6 pt-6 pb-[max(1.75rem,env(safe-area-inset-bottom))] text-tobari-text-primary shadow-2xl sm:rounded-3xl"
          >
            <p className="text-[11px] font-medium tracking-[0.18em] text-tobari-accent-plus">
              ZERO-RETENTION · 初回のご案内
            </p>
            <h2
              id="ai-consent-title"
              className="mt-2 font-serif text-xl font-medium tracking-[0.04em]"
            >
              外部 AI への一時送信について
            </h2>

            <div className="mt-3 space-y-2.5 text-sm leading-relaxed text-tobari-text-secondary">
              <p>
                選択した画像・テキストは、要約と返信案を作成するため外部 AI（Google Gemini Paid Tier）へ一時送信されます。
              </p>
              <p>
                預けた内容は<strong className="font-medium text-tobari-text-primary">当社サーバー・データベースおよび AI 学習には一切残らず</strong>、処理完了と同時にメモリから破棄されます。
              </p>
              <p className="text-xs">
                詳しくは{' '}
                <a
                  href="/legal/privacy"
                  onClick={handlePrivacyClick}
                  className="text-tobari-text-primary underline decoration-tobari-border-strong underline-offset-4 hover:text-tobari-accent-plus"
                >
                  プライバシーポリシー
                </a>{' '}
                をご確認ください。
              </p>
            </div>

            <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={onCancel}
                className="cursor-pointer rounded-full border border-tobari-border px-5 py-2.5 text-xs font-medium text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
              >
                やめておく
              </button>
              <button
                type="button"
                onClick={onConfirm}
                className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-6 py-2.5 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
              >
                理解して濾過をはじめる
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
