import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

import { useAppStore, type PlusSheetReason } from '../../stores/appStore';
import { useAuthStore } from '../../stores/authStore';

const SILK_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const REASON_HEADLINES: Record<PlusSheetReason, { title: string; subtitle: string }> = {
  refine: {
    title: 'トーンの微調整は『帳・極』でご利用いただけます',
    subtitle:
      '「もっと短く」「やんわり断る」などの細やかな再調整は、無料アカウント登録（お試し3回）または『帳・極』で解放されます。',
  },
  quota: {
    title: '本日の無料濾過（3回）を使い切りました',
    subtitle:
      '明日（JST 0:00）になると再び3回分が戻ります。回数を気にせず続けたいときは『帳・極』をご検討ください。',
  },
  feature: {
    title: '帳・極（Tobari Plus）のご案内',
    subtitle:
      '広告は一切入れず、繊細な日本語表現と静かな余白のためのシンプルなプランです。',
  },
};

export function PlusBottomSheet() {
  const plusSheet = useAppStore((state) => state.plusSheet);
  const closePlusSheet = useAppStore((state) => state.closePlusSheet);
  const authStatus = useAuthStore((state) => state.status);
  const openAuthModal = useAuthStore((state) => state.openAuthModal);

  useEffect(() => {
    if (!plusSheet.open) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closePlusSheet();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [plusSheet.open, closePlusSheet]);

  const copy = REASON_HEADLINES[plusSheet.reason];

  return (
    <AnimatePresence>
      {plusSheet.open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="plus-sheet-title"
          className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25, ease: SILK_EASE }}
            onClick={closePlusSheet}
            className="absolute inset-0 bg-black/55 backdrop-blur-xs"
          />

          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ duration: 0.34, ease: SILK_EASE }}
            className="relative z-10 w-full max-w-md rounded-t-3xl border border-tobari-border-strong bg-tobari-surface px-6 pt-5 pb-[max(1.75rem,env(safe-area-inset-bottom))] text-tobari-text-primary shadow-2xl sm:rounded-3xl"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-tobari-border-strong sm:hidden" />

            <p className="text-[11px] font-medium tracking-[0.18em] text-tobari-accent-plus">
              TOBARI PLUS · 帳・極
            </p>
            <h2
              id="plus-sheet-title"
              className="mt-2 font-serif text-xl font-medium tracking-[0.04em]"
            >
              {copy.title}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-tobari-text-secondary">
              {copy.subtitle}
            </p>

            <div className="mt-5 rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-4">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-serif text-base font-medium">帳・極（Tobari Plus）</span>
                <span className="text-sm font-medium text-tobari-accent-plus">
                  月額 580円 <span className="text-xs text-tobari-text-secondary">/ 年額 4,800円</span>
                </span>
              </div>
              <ul className="mt-3 space-y-1.5 text-xs leading-relaxed text-tobari-text-secondary">
                <li>・AI 濾過 ＆ 上位日本語モデルによる返信案が無制限（フェアユース規定あり）</li>
                <li>・5種類のトーン微調整（短く／やんわり断る／さらに丁寧に等）が使い放題</li>
                <li>・状態共有「結び」最大5名・着信風お暇タイマー（カスタムラベル保存対応）</li>
              </ul>
            </div>

            {authStatus !== 'authenticated' ? (
              <p className="mt-3 text-xs leading-relaxed text-tobari-text-secondary">
                ※ まずは無料アカウント登録いただくと、上位モデル『極』濾過3回＋トーン微調整3回のお試しと「結び」（1名）をすぐにお使いいただけます。Web 決済は次フェーズ（Week 5）で接続予定です。
              </p>
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-tobari-text-secondary">
                ※ Web サブスクリプション決済（月額 580円 / 年額 4,800円）は次フェーズ（Week 5）で接続予定です。
              </p>
            )}

            <div className="mt-5 flex flex-wrap justify-end gap-2.5">
              {authStatus !== 'authenticated' && (
                <button
                  type="button"
                  onClick={() => {
                    closePlusSheet();
                    openAuthModal();
                  }}
                  className="cursor-pointer rounded-full border border-tobari-accent-plus/70 px-4 py-2.5 text-xs font-medium text-tobari-accent-plus transition-colors hover:border-tobari-accent-plus"
                >
                  無料でアカウント登録（お試し3回）
                </button>
              )}
              <button
                type="button"
                onClick={closePlusSheet}
                className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-5 py-2.5 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
              >
                静かに閉じる
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
