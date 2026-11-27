import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

import { ApiRequestError } from '../../api/client';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useAppStore } from '../../stores/appStore';
import { useAuthStore } from '../../stores/authStore';
import { useFilterStore } from '../../stores/filterStore';
import { useMusubiStore } from '../../stores/musubiStore';

const SILK_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function AccountDeletionModal() {
  const reducedMotion = useReducedMotion();
  const deleteModalOpen = useAuthStore((state) => state.deleteModalOpen);
  const user = useAuthStore((state) => state.user);
  const closeDeleteModal = useAuthStore((state) => state.closeDeleteModal);
  const deleteAccountAndReset = useAuthStore((state) => state.deleteAccountAndReset);
  const resetMusubi = useMusubiStore((state) => state.reset);
  const resetVolatileSession = useFilterStore((state) => state.resetVolatileSession);
  const showToast = useAppStore((state) => state.showToast);

  const [step, setStep] = useState<1 | 2>(1);
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleClose = () => {
    if (submitting) {
      return;
    }
    setStep(1);
    setConfirmed(false);
    setErrorMsg(null);
    closeDeleteModal();
  };

  useEffect(() => {
    if (!deleteModalOpen) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        setStep(1);
        setConfirmed(false);
        setErrorMsg(null);
        closeDeleteModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [deleteModalOpen, submitting, closeDeleteModal]);

  const handleExecuteDelete = async () => {
    if (!confirmed || submitting) {
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await deleteAccountAndReset();
      resetMusubi();
      resetVolatileSession({ clearQuota: true });
      setStep(1);
      setConfirmed(false);
      showToast('アカウントと関連データを完全に削除しました。');
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError
          ? err.message
          : 'アカウント削除処理に失敗しました。時間をおいて再度お試しください。',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {deleteModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-delete-title"
          className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.25, ease: SILK_EASE }}
            onClick={handleClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-xs"
          />

          <motion.div
            initial={{ opacity: 0, y: reducedMotion ? 0 : 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reducedMotion ? 0 : 16 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.32, ease: SILK_EASE }}
            className="relative z-10 w-full max-w-md rounded-t-3xl border border-tobari-border-strong bg-tobari-surface px-6 pt-5 pb-[max(1.75rem,env(safe-area-inset-bottom))] text-tobari-text-primary shadow-2xl sm:rounded-3xl"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-tobari-border-strong sm:hidden" />

            <p className="text-[11px] font-medium tracking-[0.18em] text-tobari-urgency-high">
              ACCOUNT DELETION · ステップ {step} / 2
            </p>
            <h2
              id="account-delete-title"
              className="mt-1.5 font-serif text-xl font-medium tracking-[0.04em]"
            >
              アカウントの完全削除
            </h2>

            {step === 1 ? (
              <div className="mt-3 space-y-4">
                <p className="text-xs leading-relaxed text-tobari-text-secondary">
                  削除を実行すると、以下のサーバー上データが即時に物理削除され、元に戻すことはできません。
                </p>

                <ul className="space-y-1.5 rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-3.5 text-xs leading-relaxed text-tobari-text-secondary">
                  <li>・アカウント識別情報、リフレッシュトークン、お試し残数</li>
                  <li>・帳の公開状態、共有リンク（「結び」フォロワー含む）、利用回数カウンタ</li>
                  {user?.auth_provider === 'apple' && (
                    <li>・Sign in with Apple の外部連携トークン失効（/auth/revoke）</li>
                  )}
                </ul>

                <div
                  role="note"
                  className="rounded-2xl border border-tobari-urgency-high bg-tobari-bg p-3.5 text-xs leading-relaxed"
                >
                  <p className="font-medium text-tobari-urgency-high">
                    重要：定期購読（サブスクリプション）は自動解約されません
                  </p>
                  <p className="mt-1 text-tobari-text-secondary">
                    アカウントを削除しても、Apple App Store・Google Play・Stripe の有料プラン定期購読は自動停止されません。ご契約中の場合は、必ず各ストアまたは決済ポータルから解約手続きを行ってください。
                  </p>
                </div>

                <div className="flex flex-wrap justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={handleClose}
                    className="cursor-pointer rounded-full border border-tobari-border px-4 py-2 text-xs text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
                  >
                    キャンセル
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="cursor-pointer rounded-full border border-tobari-urgency-high bg-tobari-surface-subtle px-5 py-2 text-xs font-medium text-tobari-urgency-high transition-colors hover:bg-tobari-bg"
                  >
                    削除の確認へ進む
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-4">
                <p className="text-xs leading-relaxed text-tobari-text-secondary">
                  最後の確認です。削除後は現在の共有リンク（「結び」）も即座に無効になります。
                </p>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-3.5 text-xs leading-relaxed text-tobari-text-primary">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    disabled={submitting}
                    className="mt-0.5 h-4 w-4 accent-tobari-urgency-high"
                  />
                  <span>
                    定期購読が自動解約されないこと、およびアカウントと全データの即時物理削除に同意します。
                  </span>
                </label>

                {errorMsg && (
                  <p role="alert" className="text-xs font-medium text-tobari-urgency-high">
                    {errorMsg}
                  </p>
                )}

                <div className="flex flex-wrap justify-between gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    disabled={submitting}
                    className="cursor-pointer rounded-full border border-tobari-border px-4 py-2 text-xs text-tobari-text-secondary transition-colors hover:text-tobari-text-primary disabled:opacity-50"
                  >
                    戻る
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExecuteDelete()}
                    disabled={!confirmed || submitting}
                    className="cursor-pointer rounded-full border border-tobari-urgency-high bg-tobari-urgency-high px-5 py-2 text-xs font-medium text-tobari-bg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {submitting ? '削除しています…' : 'アカウントを完全に削除する'}
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
