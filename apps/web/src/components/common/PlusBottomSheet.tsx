import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

import {
  ApiRequestError,
  createBillingCheckout,
  createBillingPortal,
} from '../../api/client';
import type { PlanInterval } from '../../api/types';
import {
  BILLING_PLAN_OPTIONS,
  buildBillingCancelUrl,
  buildBillingPortalReturnUrl,
  buildBillingSuccessUrl,
  isSafeStripeRedirectUrl,
  isWebBillingAllowed,
  isWebBillingCheckoutEnabled,
} from '../../lib/billingData';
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
  const user = useAuthStore((state) => state.user);
  const openAuthModal = useAuthStore((state) => state.openAuthModal);

  const [selectedInterval, setSelectedInterval] = useState<PlanInterval>('yearly');
  const [submitting, setSubmitting] = useState(false);
  const [billingError, setBillingError] = useState<string | null>(null);

  const handleClose = () => {
    setBillingError(null);
    setSubmitting(false);
    closePlusSheet();
  };

  useEffect(() => {
    if (!plusSheet.open) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setBillingError(null);
        setSubmitting(false);
        closePlusSheet();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [plusSheet.open, closePlusSheet]);

  const copy = REASON_HEADLINES[plusSheet.reason];
  const isAuthenticated = authStatus === 'authenticated' && user !== null;
  const isPlus = user?.plan_tier === 'plus';
  const webBillingAllowed = isWebBillingAllowed();
  const webCheckoutEnabled = isWebBillingCheckoutEnabled();

  const handleStartCheckout = async () => {
    if (submitting || typeof window === 'undefined') {
      return;
    }
    setSubmitting(true);
    setBillingError(null);
    try {
      const origin = window.location.origin;
      const res = await createBillingCheckout({
        plan_interval: selectedInterval,
        success_url: buildBillingSuccessUrl(origin),
        cancel_url: buildBillingCancelUrl(origin),
      });
      if (!isSafeStripeRedirectUrl(res.checkout_url)) {
        throw new Error('UNSAFE_BILLING_REDIRECT_URL');
      }
      window.location.assign(res.checkout_url);
    } catch (err) {
      setSubmitting(false);
      setBillingError(
        err instanceof ApiRequestError
          ? err.message
          : '決済ページを開けませんでした。少し時間をおいてお試しください。',
      );
    }
  };

  const handleOpenPortal = async () => {
    if (submitting || typeof window === 'undefined') {
      return;
    }
    setSubmitting(true);
    setBillingError(null);
    try {
      const res = await createBillingPortal({
        return_url: buildBillingPortalReturnUrl(window.location.origin),
      });
      if (!isSafeStripeRedirectUrl(res.portal_url)) {
        throw new Error('UNSAFE_BILLING_REDIRECT_URL');
      }
      window.location.assign(res.portal_url);
    } catch (err) {
      setSubmitting(false);
      setBillingError(
        err instanceof ApiRequestError
          ? err.message
          : 'カスタマーポータルを開けませんでした。少し時間をおいてお試しください。',
      );
    }
  };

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
            onClick={handleClose}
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
                {isPlus ? (
                  <span className="rounded-full border border-tobari-accent-plus px-2.5 py-0.5 text-[11px] font-medium text-tobari-accent-plus">
                    ご契約中
                  </span>
                ) : (
                  <span className="text-xs font-medium text-tobari-accent-plus">
                    月額 580円 / 年額 4,800円
                  </span>
                )}
              </div>
              <ul className="mt-3 space-y-1.5 text-xs leading-relaxed text-tobari-text-secondary">
                <li>・AI 濾過 ＆ 上位日本語モデルによる返信案が無制限（フェアユース規定あり）</li>
                <li>・5種類のトーン微調整（短く／やんわり断る／さらに丁寧に等）が使い放題</li>
                <li>・幕の質感（絹織り・宵霞・雨硝子）と静かな環境音（夜雨・深風・静鈴）</li>
                <li>・状態共有「結び」最大5名・着信風お暇タイマー（カスタムラベル保存対応）</li>
              </ul>
            </div>

            {webBillingAllowed && webCheckoutEnabled && !isPlus && (
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                {BILLING_PLAN_OPTIONS.map((option) => {
                  const active = selectedInterval === option.interval;
                  return (
                    <button
                      key={option.interval}
                      type="button"
                      aria-pressed={active}
                      disabled={submitting}
                      onClick={() => setSelectedInterval(option.interval)}
                      className={`cursor-pointer rounded-2xl border px-3.5 py-3 text-left transition-colors ${
                        active
                          ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                          : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-medium">{option.title}</span>
                        {option.badge && (
                          <span className="rounded-full border border-tobari-accent-plus/60 px-1.5 py-0.5 text-[10px] text-tobari-accent-plus">
                            {option.badge}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs font-medium">{option.priceLabel}</p>
                      <p className="mt-0.5 text-[11px]">{option.sublabel}</p>
                    </button>
                  );
                })}
              </div>
            )}

            {!isAuthenticated ? (
              <p className="mt-3 text-xs leading-relaxed text-tobari-text-secondary">
                {webCheckoutEnabled
                  ? '※ まずは無料アカウント登録いただくと、上位モデル『極』濾過3回＋トーン微調整3回のお試しと「結び」（1名）をすぐにお使いいただけます。ご契約もアカウント登録後に進めます。'
                  : '※ まずは無料アカウント登録いただくと、上位モデル『極』濾過3回＋トーン微調整3回のお試しと「結び」（1名）をすぐにお使いいただけます。有料プラン『帳・極』のお申し込みは現在準備中です。'}
              </p>
            ) : !webBillingAllowed ? (
              <p className="mt-3 text-xs leading-relaxed text-tobari-text-secondary">
                ※ アプリ内でのお手続き、または Web 版で契約済みのアカウント同期に対応しています。
              </p>
            ) : isPlus ? (
              <p className="mt-3 text-xs leading-relaxed text-tobari-text-secondary">
                『帳・極』のすべての機能が解放されています。プラン変更や解約は下のポータルから行えます。
              </p>
            ) : !webCheckoutEnabled ? (
              <p className="mt-3 text-xs leading-relaxed text-tobari-text-secondary">
                ※ 有料プラン『帳・極』のお申し込みは現在準備中です。公開準備が整い次第、こちらからご利用いただけるようになります。
              </p>
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-tobari-text-secondary">
                ※ 決済は Stripe の安全なページで行われます。解約は「結びと設定」のポータルからいつでも可能です。
              </p>
            )}

            {billingError && (
              <p role="alert" className="mt-3 text-xs text-tobari-urgency-high">
                {billingError}
              </p>
            )}

            <div className="mt-5 flex flex-wrap justify-end gap-2.5">
              {!isAuthenticated ? (
                <button
                  type="button"
                  onClick={() => {
                    handleClose();
                    openAuthModal();
                  }}
                  className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-4 py-2.5 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
                >
                  無料でアカウント登録（お試し3回）
                </button>
              ) : webBillingAllowed && isPlus ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleOpenPortal()}
                  className="cursor-pointer rounded-full border border-tobari-accent-plus/80 px-4 py-2.5 text-xs font-medium text-tobari-accent-plus transition-colors hover:border-tobari-accent-plus disabled:opacity-50"
                >
                  {submitting ? '移動中…' : '契約の確認・解約（ポータル）'}
                </button>
              ) : webBillingAllowed && webCheckoutEnabled ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleStartCheckout()}
                  className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-5 py-2.5 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {submitting ? '決済画面を準備中…' : '帳・極をはじめる（Web 決済へ）'}
                </button>
              ) : null}

              <button
                type="button"
                disabled={submitting}
                onClick={handleClose}
                className="cursor-pointer rounded-full border border-tobari-border px-4 py-2.5 text-xs text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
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
