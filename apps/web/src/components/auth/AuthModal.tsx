import { useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

import { ApiRequestError, requestMagicLink } from '../../api/client';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { validateEmailInput } from '../../lib/musubiData';
import { useAppStore } from '../../stores/appStore';
import { useAuthStore } from '../../stores/authStore';

const SILK_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const APPLE_CLIENT_ID = import.meta.env.VITE_APPLE_CLIENT_ID?.trim() ?? '';
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() ?? '';
const WEB_OAUTH_ENABLED =
  import.meta.env.VITE_WEB_OAUTH_ENABLED?.trim().toLowerCase() === 'true' &&
  Boolean(APPLE_CLIENT_ID || GOOGLE_CLIENT_ID);

export function AuthModal() {
  const reducedMotion = useReducedMotion();
  const authModalOpen = useAuthStore((state) => state.authModalOpen);
  const closeAuthModal = useAuthStore((state) => state.closeAuthModal);
  const signInWithSessionRequest = useAuthStore((state) => state.signInWithSessionRequest);
  const showToast = useAppStore((state) => state.showToast);

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [manualToken, setManualToken] = useState('');
  const [showManualToken, setShowManualToken] = useState(false);
  const [linkSent, setLinkSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [oauthNotice, setOauthNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!authModalOpen) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeAuthModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [authModalOpen, closeAuthModal]);

  const resetLocalState = () => {
    setErrorMsg(null);
    setOauthNotice(null);
  };

  const handleRequestMagicLink = async (event: FormEvent) => {
    event.preventDefault();
    resetLocalState();

    const checked = validateEmailInput(email);
    if (!checked.ok) {
      setErrorMsg(checked.message);
      return;
    }

    setSubmitting(true);
    try {
      await requestMagicLink({ email: checked.value });
      setLinkSent(true);
      setShowManualToken(true);
      showToast('ログイン用リンクを送信しました。');
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError
          ? err.message
          : 'メール送信の受付に失敗しました。時間をおいてお試しください。',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitManualToken = async (event: FormEvent) => {
    event.preventDefault();
    resetLocalState();

    const trimmedToken = manualToken.trim();
    if (trimmedToken === '') {
      setErrorMsg('メールに記載されたトークン（認証コード）を入力してください。');
      return;
    }

    setSubmitting(true);
    try {
      const trimmedName = displayName.trim();
      await signInWithSessionRequest({
        provider: 'email',
        token: trimmedToken,
        display_name: trimmedName === '' ? null : trimmedName,
      });
      setEmail('');
      setDisplayName('');
      setManualToken('');
      setLinkSent(false);
      showToast('ログインしました。初回特典と「結び」がご利用いただけます。');
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError
          ? err.message
          : '認証トークンの確認に失敗しました。',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleAppleButton = () => {
    resetLocalState();
    if (!APPLE_CLIENT_ID) {
      setOauthNotice(
        'Sign in with Apple の Web クライアント設定が未完了のため、現在は「メールリンクで続ける」をご利用いただけます。',
      );
      return;
    }
    setOauthNotice(
      'Apple 認証はネイティブアプリ（iOS）または設定済み本番ドメインからご利用いただけます。',
    );
  };

  const handleGoogleButton = () => {
    resetLocalState();
    if (!GOOGLE_CLIENT_ID) {
      setOauthNotice(
        'Google ログインの Web クライアント設定が未完了のため、現在は「メールリンクで続ける」をご利用いただけます。',
      );
      return;
    }
    setOauthNotice(
      'Google 認証は設定済み本番ドメインまたはネイティブアプリからご利用いただけます。',
    );
  };

  return (
    <AnimatePresence>
      {authModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
          className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.25, ease: SILK_EASE }}
            onClick={closeAuthModal}
            className="absolute inset-0 bg-black/60 backdrop-blur-xs"
          />

          <motion.div
            initial={{ opacity: 0, y: reducedMotion ? 0 : 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reducedMotion ? 0 : 16 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.32, ease: SILK_EASE }}
            className="relative z-10 max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-tobari-border-strong bg-tobari-surface px-6 pt-5 pb-[max(1.75rem,env(safe-area-inset-bottom))] text-tobari-text-primary shadow-2xl sm:rounded-3xl"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-tobari-border-strong sm:hidden" />

            <p className="text-[11px] font-medium tracking-[0.18em] text-tobari-accent-plus">
              ACCOUNT · 帳の記録と結び
            </p>
            <h2
              id="auth-modal-title"
              className="mt-1.5 font-serif text-xl font-medium tracking-[0.04em]"
            >
              無料アカウント登録・ログイン
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-tobari-text-secondary">
              初回登録で上位モデル『極』濾過3回＋トーン微調整3回のお試しと、親しい相手への「結び」状態共有が解放されます。メッセージ本文や画像は登録後も一切保存されません。
            </p>

            {WEB_OAUTH_ENABLED ? (
              <>
                {/* Guideline 4.8: Equal visual prominence for Apple & Google sign-in */}
                <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={handleAppleButton}
                    className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-tobari-border-strong bg-tobari-surface-subtle px-4 py-2.5 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
                  >
                    <span aria-hidden="true" className="text-sm font-semibold">
                      
                    </span>
                    <span>Apple で続ける</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleGoogleButton}
                    className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-tobari-border-strong bg-tobari-surface-subtle px-4 py-2.5 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
                  >
                    <span aria-hidden="true" className="font-serif text-sm font-semibold">
                      G
                    </span>
                    <span>Google で続ける</span>
                  </button>
                </div>

                {oauthNotice && (
                  <p className="mt-2.5 rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-3.5 py-2.5 text-xs leading-relaxed text-tobari-text-secondary">
                    {oauthNotice}
                  </p>
                )}

                <div className="my-5 flex items-center gap-3 text-[11px] text-tobari-text-secondary">
                  <div className="h-px flex-1 bg-tobari-border" />
                  <span>または メールリンク（パスワード不要）</span>
                  <div className="h-px flex-1 bg-tobari-border" />
                </div>
              </>
            ) : (
              <p className="mt-4 mb-4 rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-3.5 py-2.5 text-xs leading-relaxed text-tobari-text-secondary">
                パスワード不要・メールに届くログイン用リンクで安全に始められます。
              </p>
            )}

            <form onSubmit={handleRequestMagicLink} className="space-y-3">
              <div>
                <label
                  htmlFor="tobari-auth-email"
                  className="block text-xs font-medium text-tobari-text-secondary"
                >
                  メールアドレス
                </label>
                <input
                  id="tobari-auth-email"
                  type="email"
                  autoComplete="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={submitting}
                  className="mt-1.5 w-full rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-4 py-2.5 text-sm text-tobari-text-primary placeholder:text-tobari-text-secondary/60 focus:border-tobari-accent-plus focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="tobari-auth-name"
                  className="block text-xs font-medium text-tobari-text-secondary"
                >
                  呼び名・表示名（任意・30文字まで）
                </label>
                <input
                  id="tobari-auth-name"
                  type="text"
                  maxLength={30}
                  placeholder="例：あおい（「結び」で表示されます）"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  disabled={submitting}
                  className="mt-1.5 w-full rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-4 py-2.5 text-sm text-tobari-text-primary placeholder:text-tobari-text-secondary/60 focus:border-tobari-accent-plus focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full cursor-pointer rounded-full bg-tobari-btn-primary-bg px-5 py-2.5 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? '送信中…' : 'ログイン用リンクを送信する'}
              </button>
            </form>

            {linkSent && (
              <div className="mt-3 rounded-2xl border border-tobari-urgency-low/50 bg-tobari-surface-subtle p-3.5 text-xs leading-relaxed text-tobari-text-primary">
                入力されたメールアドレス宛に認証リンクを受け付けました。届いたリンクを開くか、下の欄からトークンを入力して完了できます。
              </div>
            )}

            <div className="mt-4 border-t border-tobari-border pt-3">
              <button
                type="button"
                onClick={() => setShowManualToken((prev) => !prev)}
                className="cursor-pointer text-xs text-tobari-text-secondary underline underline-offset-4 hover:text-tobari-text-primary"
              >
                {showManualToken
                  ? '認証トークン直接入力を閉じる'
                  : 'メール内の認証トークンを直接入力する'}
              </button>

              {showManualToken && (
                <form onSubmit={handleSubmitManualToken} className="mt-3 space-y-2.5">
                  <input
                    type="text"
                    placeholder="メールリンクの token 文字列を貼り付け"
                    value={manualToken}
                    onChange={(e) => setManualToken(e.target.value)}
                    disabled={submitting}
                    className="w-full rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-4 py-2 text-xs text-tobari-text-primary placeholder:text-tobari-text-secondary/60 focus:border-tobari-accent-plus focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full cursor-pointer rounded-full border border-tobari-border-strong px-4 py-2 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus disabled:opacity-50"
                  >
                    トークンでログインを完了する
                  </button>
                </form>
              )}
            </div>

            {errorMsg && (
              <p role="alert" className="mt-3 text-xs font-medium text-tobari-urgency-high">
                {errorMsg}
              </p>
            )}

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={closeAuthModal}
                className="cursor-pointer rounded-full border border-tobari-border px-4 py-2 text-xs text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
              >
                今はゲストのまま使う
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
