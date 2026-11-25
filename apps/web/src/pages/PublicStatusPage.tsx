import { useEffect, useState, type FormEvent } from 'react';

import { ApiRequestError, fetchPublicStatus } from '../api/client';
import type { PublicStatusResponse } from '../api/types';
import { MoonPhaseIcon } from '../components/curtain/MoonPhaseIcon';
import { getBatteryOption, getPresetMessageText, type BatteryLevel } from '../lib/curtainData';
import {
  formatOptionalReturnIsoLabel,
  formatRelativeUpdatedLabel,
  validateNickname,
} from '../lib/musubiData';
import { useAppStore } from '../stores/appStore';
import { useAuthStore } from '../stores/authStore';
import { useMusubiStore } from '../stores/musubiStore';

interface PublicStatusPageProps {
  shareSlug: string;
  onNavigatePath: (path: string) => void;
}

export function PublicStatusPage({ shareSlug, onNavigatePath }: PublicStatusPageProps) {
  const authStatus = useAuthStore((state) => state.status);
  const openAuthModal = useAuthStore((state) => state.openAuthModal);
  const addFollowing = useMusubiStore((state) => state.addFollowing);
  const showToast = useAppStore((state) => state.showToast);

  const [fetchResult, setFetchResult] = useState<{
    slug: string;
    statusData: PublicStatusResponse | null;
    notFound: boolean;
  }>({
    slug: '',
    statusData: null,
    notFound: false,
  });

  const [nickname, setNickname] = useState('');
  const [savingFollow, setSavingFollow] = useState(false);
  const [savedFollow, setSavedFollow] = useState(false);
  const [followError, setFollowError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    fetchPublicStatus(shareSlug, { signal: controller.signal })
      .then((data) => {
        setFetchResult({ slug: shareSlug, statusData: data, notFound: false });
        setNickname((prev) => (prev === '' ? (data.display_name ?? '') : prev));
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setFetchResult({ slug: shareSlug, statusData: null, notFound: true });
      });

    return () => {
      controller.abort();
    };
  }, [shareSlug]);

  const loading = fetchResult.slug !== shareSlug;
  const statusData = loading ? null : fetchResult.statusData;
  const notFound = !loading && fetchResult.notFound;

  const handleSaveToMusubi = async (event: FormEvent) => {
    event.preventDefault();
    setFollowError(null);

    const check = validateNickname(nickname);
    if (!check.ok) {
      setFollowError(check.message);
      return;
    }

    setSavingFollow(true);
    try {
      await addFollowing(shareSlug, check.value);
      setSavedFollow(true);
      showToast('「結び」に登録しました。');
    } catch (err) {
      setFollowError(
        err instanceof ApiRequestError
          ? err.message
          : '「結び」への登録に失敗しました。',
      );
    } finally {
      setSavingFollow(false);
    }
  };

  const level = Math.min(5, Math.max(1, statusData?.battery_level ?? 3)) as BatteryLevel;
  const battery = getBatteryOption(level);
  const presetText = statusData ? getPresetMessageText(statusData.preset_message_code) : '';
  const returnLabel = formatOptionalReturnIsoLabel(statusData?.expected_return_at);

  return (
    <div className="min-h-dvh bg-tobari-bg px-4 py-10 text-tobari-text-primary sm:px-6">
      <div className="mx-auto max-w-md space-y-6">
        <header className="text-center">
          <p className="text-[11px] tracking-[0.22em] text-tobari-text-secondary">
            TOBARI · 帳の札
          </p>
          <h1 className="mt-2 font-serif text-2xl font-medium tracking-[0.08em]">
            静養のおしらせ
          </h1>
        </header>

        {loading ? (
          <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-8 text-center">
            <p className="font-serif text-sm text-tobari-text-secondary">
              静かに状態を読み込んでいます…
            </p>
          </section>
        ) : notFound || !statusData ? (
          <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-7 text-center">
            <p className="font-serif text-base font-medium">
              この共有リンクは現在ご覧いただけません
            </p>
            <p className="mt-2.5 text-xs leading-relaxed text-tobari-text-secondary">
              共有が停止されたか、リンクが新しく発行された可能性があります。
            </p>
            <button
              type="button"
              onClick={() => onNavigatePath('/')}
              className="mt-5 cursor-pointer rounded-full bg-tobari-btn-primary-bg px-5 py-2.5 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
            >
              帳 - tobari を開く
            </button>
          </section>
        ) : (
          <>
            <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-7 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-tobari-border-strong bg-tobari-surface-subtle text-tobari-accent-plus">
                <MoonPhaseIcon level={level} className="h-7 w-7" />
              </div>

              <p className="mt-4 text-xs text-tobari-text-secondary">
                {statusData.display_name ? `${statusData.display_name} さん` : '親しい相手'}
              </p>

              <p className="mt-2 inline-block rounded-full border border-tobari-border bg-tobari-surface-subtle px-3.5 py-1 text-xs font-medium text-tobari-accent-plus">
                {statusData.curtain_state === 'lowered' ? '帳が下りています' : '帳は上がっています'}
              </p>

              <p className="mt-4 font-serif text-lg font-medium leading-relaxed">
                「{presetText}」
              </p>

              <div className="mt-4 space-y-1 text-xs text-tobari-text-secondary">
                <p>
                  社会的バッテリー：{battery.name}（{battery.caption}）
                </p>
                {returnLabel && <p>{returnLabel}</p>}
                <p>{formatRelativeUpdatedLabel(statusData.updated_at)}</p>
              </div>
            </section>

            {authStatus === 'authenticated' ? (
              <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
                <h2 className="font-serif text-base font-medium">「結び」に登録する</h2>
                {savedFollow ? (
                  <div className="mt-3 space-y-3">
                    <p className="text-xs leading-relaxed text-tobari-urgency-low">
                      「結び」タブに登録しました。いつでも静かに状態を確認できます。
                    </p>
                    <button
                      type="button"
                      onClick={() => onNavigatePath('/musubi')}
                      className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-4 py-2 text-xs font-medium text-tobari-btn-primary-text"
                    >
                      結びタブを開く
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSaveToMusubi} className="mt-3 space-y-3">
                    <input
                      type="text"
                      maxLength={30}
                      placeholder="あなたの画面上の呼び名（例：あおい）"
                      value={nickname}
                      onChange={(e) => setNickname(e.target.value)}
                      disabled={savingFollow}
                      className="w-full rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-4 py-2.5 text-xs text-tobari-text-primary placeholder:text-tobari-text-secondary/60 focus:border-tobari-accent-plus focus:outline-none"
                    />
                    {followError && (
                      <p role="alert" className="text-xs text-tobari-urgency-high">
                        {followError}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={savingFollow}
                      className="w-full cursor-pointer rounded-full bg-tobari-btn-primary-bg px-4 py-2.5 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {savingFollow ? '登録中…' : '「結び」へ追加する'}
                    </button>
                  </form>
                )}
              </section>
            ) : (
              <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-5 text-center">
                <p className="text-xs leading-relaxed text-tobari-text-secondary">
                  アカウント登録すると、この相手を「結び」タブに登録して後から静かに見返せます。
                </p>
                <div className="mt-3.5 flex flex-wrap justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={openAuthModal}
                    className="cursor-pointer rounded-full border border-tobari-accent-plus/70 px-4 py-2 text-xs font-medium text-tobari-accent-plus transition-colors hover:border-tobari-accent-plus"
                  >
                    ログインして登録する
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigatePath('/')}
                    className="cursor-pointer rounded-full border border-tobari-border px-4 py-2 text-xs text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
                  >
                    帳 - tobari トップへ
                  </button>
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
