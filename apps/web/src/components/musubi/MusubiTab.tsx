import { useState, type FormEvent, type MouseEvent } from 'react';

import { ApiRequestError, createBillingPortal, fetchHealth } from '../../api/client';
import type { HealthResponse } from '../../api/types';
import {
  buildBillingPortalReturnUrl,
  isSafeStripeRedirectUrl,
  isWebBillingAllowed,
} from '../../lib/billingData';
import { getBatteryOption, getPresetMessageText, type BatteryLevel } from '../../lib/curtainData';
import { copyTextToClipboard } from '../../lib/filterData';
import {
  buildShareUrl,
  extractShareSlug,
  formatOptionalReturnIsoLabel,
  formatRelativeUpdatedLabel,
  validateNickname,
} from '../../lib/musubiData';
import { LEGAL_LINKS } from '../../pages/legal/legalData';
import { useAppStore } from '../../stores/appStore';
import { useAuthStore } from '../../stores/authStore';
import { useCurtainStore } from '../../stores/curtainStore';
import { useFilterStore } from '../../stores/filterStore';
import { useMusubiStore } from '../../stores/musubiStore';
import { useThemeStore } from '../../stores/themeStore';
import { MoonPhaseIcon } from '../curtain/MoonPhaseIcon';

interface MusubiTabProps {
  onNavigatePath: (path: string) => void;
}

type HealthCheckState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'ok'; payload: HealthResponse }
  | { status: 'unreachable' };

function isModifiedClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

function providerLabel(provider: string): string {
  switch (provider) {
    case 'apple':
      return 'Sign in with Apple';
    case 'google':
      return 'Google';
    case 'email':
      return 'メールリンク';
    default:
      return provider;
  }
}

export function MusubiTab({ onNavigatePath }: MusubiTabProps) {
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);

  const aiConsentGranted = useAppStore((state) => state.aiConsentGranted);
  const revokeAiConsent = useAppStore((state) => state.revokeAiConsent);
  const openOnboardingReplay = useAppStore((state) => state.openOnboardingReplay);
  const openPlusSheet = useAppStore((state) => state.openPlusSheet);
  const showToast = useAppStore((state) => state.showToast);

  const authStatus = useAuthStore((state) => state.status);
  const user = useAuthStore((state) => state.user);
  const openAuthModal = useAuthStore((state) => state.openAuthModal);
  const openDeleteModal = useAuthStore((state) => state.openDeleteModal);
  const logout = useAuthStore((state) => state.logout);

  const curtainState = useCurtainStore((state) => state.curtainState);
  const batteryLevel = useCurtainStore((state) => state.batteryLevel);
  const presetMessageCode = useCurtainStore((state) => state.presetMessageCode);
  const restUntilIso = useCurtainStore((state) => state.restUntilIso);

  const myStatus = useMusubiStore((state) => state.myStatus);
  const following = useMusubiStore((state) => state.following);
  const maxFollowing = useMusubiStore((state) => state.maxFollowing);
  const musubiLoading = useMusubiStore((state) => state.loading);
  const musubiSyncing = useMusubiStore((state) => state.syncing);
  const musubiError = useMusubiStore((state) => state.error);
  const toggleSharing = useMusubiStore((state) => state.toggleSharing);
  const rotateLink = useMusubiStore((state) => state.rotateLink);
  const addFollowing = useMusubiStore((state) => state.addFollowing);
  const removeFollowing = useMusubiStore((state) => state.removeFollowing);
  const resetMusubi = useMusubiStore((state) => state.reset);

  const [healthState, setHealthState] = useState<HealthCheckState>({ status: 'idle' });
  const [confirmRotateOpen, setConfirmRotateOpen] = useState(false);
  const [followSlugInput, setFollowSlugInput] = useState('');
  const [followNicknameInput, setFollowNicknameInput] = useState('');
  const [followFormError, setFollowFormError] = useState<string | null>(null);
  const [openingPortal, setOpeningPortal] = useState(false);

  const isAuthenticated = authStatus === 'authenticated' && user !== null;
  const shareUrl = myStatus ? buildShareUrl(myStatus.share_slug) : '';

  const handleCheckHealth = async () => {
    setHealthState({ status: 'checking' });
    try {
      const payload = await fetchHealth();
      setHealthState({ status: 'ok', payload });
    } catch {
      setHealthState({ status: 'unreachable' });
    }
  };

  const handleLegalLinkClick = (event: MouseEvent<HTMLAnchorElement>, path: string) => {
    if (isModifiedClick(event)) {
      return;
    }
    event.preventDefault();
    onNavigatePath(path);
  };

  const handleToggleSharing = async () => {
    if (!myStatus || musubiSyncing) {
      return;
    }
    try {
      const updated = await toggleSharing(!myStatus.is_sharing_enabled, {
        curtain_state: curtainState,
        battery_level: batteryLevel,
        preset_message_code: presetMessageCode,
        expected_return_at: restUntilIso,
      });
      showToast(
        updated.is_sharing_enabled
          ? '「結び」での状態共有をオンにしました。'
          : '状態共有をオフにしました。',
      );
    } catch (err) {
      showToast(
        err instanceof ApiRequestError ? err.message : '共有設定を更新できませんでした。',
      );
    }
  };

  const handleCopyShareLink = async () => {
    if (!shareUrl) {
      return;
    }
    const ok = await copyTextToClipboard(shareUrl);
    showToast(
      ok
        ? '共有リンクをコピーしました。'
        : 'コピーに失敗しました。リンクを選択してコピーしてください。',
    );
  };

  const handleNativeShare = async () => {
    if (!shareUrl || typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      return;
    }
    try {
      await navigator.share({
        title: '帳 - tobari｜静養のおしらせ',
        text: 'いまの帳の開き具合を静かに共有します。',
        url: shareUrl,
      });
    } catch {
      // User dismissed share sheet.
    }
  };

  const handleConfirmRotateLink = async () => {
    try {
      const res = await rotateLink();
      setConfirmRotateOpen(false);
      showToast(
        res.revoked_follower_count > 0
          ? `共有リンクを再発行し、${res.revoked_follower_count}名の接続を静かに解除しました。`
          : '共有リンクを新しく再発行しました。',
      );
    } catch (err) {
      showToast(
        err instanceof ApiRequestError ? err.message : 'リンクの再発行に失敗しました。',
      );
    }
  };

  const handleAddFollowing = async (event: FormEvent) => {
    event.preventDefault();
    setFollowFormError(null);

    if (following.length >= maxFollowing && user?.plan_tier !== 'plus') {
      openPlusSheet('feature');
      setFollowFormError(`無料プランの「結び」登録上限（${maxFollowing}名）に達しています。`);
      return;
    }

    const slug = extractShareSlug(followSlugInput);
    if (!slug) {
      setFollowFormError('有効な共有リンク（/share/...）または共有コードを入力してください。');
      return;
    }

    const nameCheck = validateNickname(followNicknameInput);
    if (!nameCheck.ok) {
      setFollowFormError(nameCheck.message);
      return;
    }

    try {
      await addFollowing(slug, nameCheck.value);
      setFollowSlugInput('');
      setFollowNicknameInput('');
      showToast('「結び」へ登録しました。');
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 403) {
        if (err.code === 'FOLLOWING_LIMIT_REACHED') {
          openPlusSheet('feature');
        }
        setFollowFormError(err.message);
        return;
      }
      setFollowFormError(
        err instanceof ApiRequestError ? err.message : '登録に失敗しました。',
      );
    }
  };

  const handleRemoveFollowing = async (id: string, nickname: string) => {
    try {
      await removeFollowing(id);
      showToast(`「${nickname}」さんの結びを静かに解除しました。`);
    } catch (err) {
      showToast(err instanceof ApiRequestError ? err.message : '解除に失敗しました。');
    }
  };

  const handleLogout = async () => {
    await logout();
    resetMusubi();
    useFilterStore.getState().resetVolatileSession({ clearQuota: true });
    showToast('サインアウトしました。');
  };

  const handleOpenBillingPortal = async () => {
    if (openingPortal || typeof window === 'undefined') {
      return;
    }
    setOpeningPortal(true);
    try {
      const res = await createBillingPortal({
        return_url: buildBillingPortalReturnUrl(window.location.origin),
      });
      if (!isSafeStripeRedirectUrl(res.portal_url)) {
        throw new Error('UNSAFE_BILLING_REDIRECT_URL');
      }
      window.location.assign(res.portal_url);
    } catch (err) {
      setOpeningPortal(false);
      showToast(
        err instanceof ApiRequestError
          ? err.message
          : '契約管理ポータルを開けませんでした。',
      );
    }
  };

  return (
    <div className="space-y-6">
      {!isAuthenticated ? (
        /* Guest Header & Registration CTA */
        <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
          <p className="text-[11px] tracking-[0.2em] text-tobari-text-secondary">
            MUSUBI &amp; SETTINGS · 結びと設定
          </p>
          <h1 className="mt-1.5 font-serif text-2xl font-medium tracking-[0.06em]">
            ゲストとして利用中
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-tobari-text-secondary">
            アカウント登録なしで「帳を下ろす」と「AI 濾過（1日3回）」をお使いいただけます。
          </p>

          <div className="mt-4 rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-4 text-xs leading-relaxed text-tobari-text-secondary">
            <p className="font-medium text-tobari-text-primary">
              無料登録で「結び」＆ 初回お試し特典が解放されます
            </p>
            <p className="mt-1.5">
              親しい相手へ「いま帳を下ろしています」だけを共有するリンク機能（無料1名／『極』5名）と、初回登録お試し（『極』濾過3回＋微調整3回）をご利用いただけます。
            </p>
          </div>

          <div className="mt-4 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={openAuthModal}
              className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-5 py-2.5 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
            >
              無料アカウント登録・ログイン
            </button>
            <button
              type="button"
              onClick={() => openPlusSheet('feature')}
              className="cursor-pointer rounded-full border border-tobari-accent-plus/60 bg-tobari-surface-subtle px-4 py-2.5 text-xs font-medium text-tobari-accent-plus transition-colors hover:border-tobari-accent-plus"
            >
              帳・極（Tobari Plus）について
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Authenticated Account Card */}
          <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[11px] tracking-[0.2em] text-tobari-text-secondary">
                  ACCOUNT · 結びと設定
                </p>
                <h1 className="mt-1.5 font-serif text-2xl font-medium tracking-[0.06em]">
                  {user.display_name || 'ログイン済みアカウント'}
                </h1>
                <p className="mt-1 text-xs text-tobari-text-secondary">
                  連携：{providerLabel(user.auth_provider)}
                </p>
              </div>

              <span
                className={`rounded-full border px-3 py-1 text-xs font-medium ${
                  user.plan_tier === 'plus'
                    ? 'border-tobari-accent-plus text-tobari-accent-plus'
                    : 'border-tobari-border text-tobari-text-secondary'
                }`}
              >
                {user.plan_tier === 'plus' ? '帳・極（Plus）' : '無料プラン'}
              </span>
            </div>

            {user.plan_tier === 'free' && (
              <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-3.5 text-xs">
                <div>
                  <span className="text-tobari-text-secondary">『極』濾過お試し</span>
                  <p className="mt-0.5 font-medium text-tobari-text-primary">
                    残り {user.trial_hydrogen_remaining} / 3 回
                  </p>
                </div>
                <div>
                  <span className="text-tobari-text-secondary">トーン微調整お試し</span>
                  <p className="mt-0.5 font-medium text-tobari-text-primary">
                    残り {user.trial_refine_remaining} / 3 回
                  </p>
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap gap-2">
                {user.plan_tier === 'plus' && isWebBillingAllowed() ? (
                  <button
                    type="button"
                    disabled={openingPortal}
                    onClick={() => void handleOpenBillingPortal()}
                    className="cursor-pointer rounded-full border border-tobari-accent-plus/60 bg-tobari-surface-subtle px-4 py-2 text-xs font-medium text-tobari-accent-plus transition-colors hover:border-tobari-accent-plus disabled:opacity-50"
                  >
                    {openingPortal ? '移動中…' : '契約管理・解約（ポータル）'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => openPlusSheet('feature')}
                    className="cursor-pointer rounded-full border border-tobari-accent-plus/60 bg-tobari-surface-subtle px-4 py-2 text-xs font-medium text-tobari-accent-plus transition-colors hover:border-tobari-accent-plus"
                  >
                    帳・極（Tobari Plus）について
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="cursor-pointer rounded-full border border-tobari-border px-4 py-2 text-xs text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
                >
                  サインアウト
                </button>
              </div>

              <button
                type="button"
                onClick={openDeleteModal}
                className="cursor-pointer text-xs text-tobari-urgency-high underline underline-offset-4 transition-opacity hover:opacity-80"
              >
                アカウントの完全削除
              </button>
            </div>
          </section>
        </>
      )}

      {/* What is Musubi? Visual 3-Step Guide */}
      <section
        aria-labelledby="musubi-mechanism-title"
        className="rounded-3xl border border-tobari-border bg-tobari-surface p-6"
      >
        <p className="text-[11px] tracking-[0.18em] text-tobari-accent-plus">
          HOW MUSUBI WORKS · 「結び」とは？
        </p>
        <h2
          id="musubi-mechanism-title"
          className="mt-1 font-serif text-lg font-medium tracking-[0.04em]"
        >
          既読もチャットも持たない、静かな共有札
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-tobari-text-secondary">
          パートナーや親友など、ごく親しい相手にだけ「いま帳を下ろして休んでいます（月相と戻る目安）」をそっと伝える仕組みです。
        </p>

        <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
          <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-3.5 text-xs">
            <p className="font-medium text-tobari-accent-plus">① 札リンクを渡す</p>
            <p className="mt-1 leading-relaxed text-tobari-text-secondary">
              専用URLを渡すだけ。見る側は登録なしでも状態を確認できます。
            </p>
          </div>
          <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-3.5 text-xs">
            <p className="font-medium text-tobari-accent-plus">② 帳と自動で連動</p>
            <p className="mt-1 leading-relaxed text-tobari-text-secondary">
              自分が「帳」を下ろすと、相手の画面にも静養中がそっと反映されます。
            </p>
          </div>
          <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-3.5 text-xs">
            <p className="font-medium text-tobari-accent-plus">③ 静かな絶縁</p>
            <p className="mt-1 leading-relaxed text-tobari-text-secondary">
              距離を置きたい時は「リンク再発行」だけで、通知なく接続を閉じられます。
            </p>
          </div>
        </div>
      </section>

      {isAuthenticated && (
        <>

          {/* My Sharing Status ("帳の札") */}
          <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-serif text-base font-medium tracking-[0.04em]">
                  自分の状態共有（帳の札）
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-tobari-text-secondary">
                  既読・オンライン時刻・位置情報は一切出さず、「いま帳を下ろしています」だけを共有します。
                </p>
              </div>

              {myStatus && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={myStatus.is_sharing_enabled}
                  disabled={musubiSyncing}
                  onClick={() => void handleToggleSharing()}
                  className={`shrink-0 cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    myStatus.is_sharing_enabled
                      ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                      : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary'
                  }`}
                >
                  {myStatus.is_sharing_enabled ? '共有オン' : '共有オフ'}
                </button>
              )}
            </div>

            {musubiLoading && !myStatus ? (
              <p className="mt-4 text-xs text-tobari-text-secondary">状態を読み込んでいます…</p>
            ) : myStatus ? (
              <div className="mt-4 space-y-4">
                <div className="flex items-center gap-3 rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-3.5 text-xs">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-tobari-border bg-tobari-surface text-tobari-accent-plus">
                    <MoonPhaseIcon level={batteryLevel} className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-tobari-text-primary">
                      {myStatus.curtain_state === 'lowered'
                        ? '帳が下りています'
                        : '帳は上がっています'}
                      {' · '}「{getPresetMessageText(myStatus.preset_message_code)}」
                    </p>
                    <p className="mt-0.5 text-tobari-text-secondary">
                      {getBatteryOption(myStatus.battery_level as BatteryLevel).name} · 登録フォロワー{' '}
                      {myStatus.follower_count} / {myStatus.max_followers} 名
                    </p>
                  </div>
                </div>

                {myStatus.is_sharing_enabled ? (
                  <div className="space-y-3">
                    <div className="rounded-2xl border border-tobari-border bg-tobari-bg px-3.5 py-2.5">
                      <p className="text-[11px] text-tobari-text-secondary">あなたの共有リンク</p>
                      <p className="mt-1 truncate font-mono text-xs text-tobari-text-primary">
                        {shareUrl}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyShareLink()}
                        className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-4 py-2 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
                      >
                        リンクをコピー
                      </button>
                      {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                        <button
                          type="button"
                          onClick={() => void handleNativeShare()}
                          className="cursor-pointer rounded-full border border-tobari-border px-4 py-2 text-xs text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
                        >
                          共有する
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setConfirmRotateOpen((prev) => !prev)}
                        className="cursor-pointer rounded-full border border-tobari-border px-4 py-2 text-xs text-tobari-text-secondary transition-colors hover:border-tobari-urgency-high hover:text-tobari-urgency-high"
                      >
                        共有リンクを再発行（静かな絶縁）
                      </button>
                    </div>

                    {confirmRotateOpen && (
                      <div className="rounded-2xl border border-tobari-urgency-high/60 bg-tobari-bg p-4 text-xs leading-relaxed">
                        <p className="font-medium text-tobari-text-primary">
                          新しいリンクを発行して、これまでの共有を静かに閉じますか？
                        </p>
                        <p className="mt-1.5 text-tobari-text-secondary">
                          旧 URL は即座に無効になり、現在登録されている {myStatus.follower_count}{' '}
                          名の相手からも通知なしで静かに接続が外れます。
                        </p>
                        <div className="mt-3 flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmRotateOpen(false)}
                            className="cursor-pointer rounded-full border border-tobari-border px-3.5 py-1.5 text-xs text-tobari-text-secondary"
                          >
                            やめる
                          </button>
                          <button
                            type="button"
                            disabled={musubiSyncing}
                            onClick={() => void handleConfirmRotateLink()}
                            className="cursor-pointer rounded-full border border-tobari-urgency-high px-4 py-1.5 text-xs font-medium text-tobari-urgency-high"
                          >
                            再発行する
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-tobari-text-secondary">
                    「共有オン」にすると、親しい相手だけに渡せる専用リンクが有効になります。
                  </p>
                )}
              </div>
            ) : musubiError ? (
              <p className="mt-3 text-xs text-tobari-urgency-high">{musubiError}</p>
            ) : null}
          </section>

          {/* Following Contacts ("結び") */}
          <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-serif text-base font-medium tracking-[0.04em]">
                結び（親しい相手の状態）
              </h2>
              <span className="text-xs text-tobari-text-secondary">
                {following.length} / {maxFollowing} 名
              </span>
            </div>

            {following.length === 0 ? (
              <p className="mt-3 rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-4 text-xs leading-relaxed text-tobari-text-secondary">
                まだ登録されている相手はいません。親しい相手から受け取った共有リンクを下に入力すると、静養状態をいつでも確認できます。
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {following.map((item) => {
                  const level = Math.min(5, Math.max(1, item.battery_level)) as BatteryLevel;
                  const battery = getBatteryOption(level);
                  const returnLabel = formatOptionalReturnIsoLabel(item.expected_return_at);
                  return (
                    <li
                      key={item.id}
                      className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-tobari-border bg-tobari-surface text-tobari-accent-plus">
                            <MoonPhaseIcon level={level} className="h-5 w-5" />
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-serif text-sm font-medium text-tobari-text-primary">
                                {item.nickname}
                              </span>
                              {item.display_name && (
                                <span className="text-[11px] text-tobari-text-secondary">
                                  ({item.display_name})
                                </span>
                              )}
                              <span className="rounded-full border border-tobari-border px-2.5 py-0.5 text-[11px] text-tobari-accent-plus">
                                {item.curtain_state === 'lowered'
                                  ? '帳が下りています'
                                  : '帳は上がっています'}
                              </span>
                            </div>
                            <p className="mt-1.5 text-xs text-tobari-text-primary">
                              「{getPresetMessageText(item.preset_message_code)}」
                            </p>
                            <p className="mt-1 text-[11px] text-tobari-text-secondary">
                              {battery.name}（{battery.caption}）
                              {returnLabel ? ` · ${returnLabel}` : ''} ·{' '}
                              {formatRelativeUpdatedLabel(item.updated_at)}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={musubiSyncing}
                          onClick={() => void handleRemoveFollowing(item.id, item.nickname)}
                          className="shrink-0 cursor-pointer rounded-full border border-tobari-border px-3 py-1 text-[11px] text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
                        >
                          静かに解除
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <form
              onSubmit={handleAddFollowing}
              className="mt-5 space-y-2.5 border-t border-tobari-border pt-4"
            >
              <p className="text-xs font-medium text-tobari-text-primary">
                共有リンクから相手を登録する
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <input
                  type="text"
                  placeholder="共有リンク URL またはコード"
                  value={followSlugInput}
                  onChange={(e) => setFollowSlugInput(e.target.value)}
                  disabled={musubiSyncing}
                  className="w-full rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-3.5 py-2 text-xs text-tobari-text-primary placeholder:text-tobari-text-secondary/60 focus:border-tobari-accent-plus focus:outline-none"
                />
                <input
                  type="text"
                  maxLength={30}
                  placeholder="呼び名（例：パートナー、親友）"
                  value={followNicknameInput}
                  onChange={(e) => setFollowNicknameInput(e.target.value)}
                  disabled={musubiSyncing}
                  className="w-full rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-3.5 py-2 text-xs text-tobari-text-primary placeholder:text-tobari-text-secondary/60 focus:border-tobari-accent-plus focus:outline-none"
                />
              </div>

              {followFormError && (
                <p role="alert" className="text-xs text-tobari-urgency-high">
                  {followFormError}
                </p>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={musubiSyncing}
                  className="cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-surface-subtle px-4 py-2 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus disabled:opacity-50"
                >
                  「結び」に追加
                </button>
              </div>
            </form>
          </section>
        </>
      )}

      {/* Theme & Onboarding Replay */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <h2 className="font-serif text-base font-medium tracking-[0.04em]">
          表示と物語
        </h2>
        <p className="mt-1 text-xs text-tobari-text-secondary">
          明暗テーマの切り替えと、初回導入ストーリー（「『帳』とは…」3幕）の再再生ができます。
        </p>

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            aria-pressed={theme === 'dark'}
            onClick={() => setTheme('dark')}
            className={`cursor-pointer rounded-2xl border px-4 py-3 text-left transition-colors ${
              theme === 'dark'
                ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
            }`}
          >
            <div className="text-xs font-medium">夜の帳</div>
            <div className="mt-0.5 text-[11px]">深い墨色（標準）</div>
          </button>

          <button
            type="button"
            aria-pressed={theme === 'light'}
            onClick={() => setTheme('light')}
            className={`cursor-pointer rounded-2xl border px-4 py-3 text-left transition-colors ${
              theme === 'light'
                ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
            }`}
          >
            <div className="text-xs font-medium">昼の帳</div>
            <div className="mt-0.5 text-[11px]">生成り和紙</div>
          </button>
        </div>

        <div className="mt-4 border-t border-tobari-border pt-4">
          <button
            type="button"
            onClick={openOnboardingReplay}
            className="cursor-pointer rounded-full border border-tobari-border bg-tobari-surface-subtle px-4 py-2 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
          >
            帳の物語をもう一度見る
          </button>
        </div>
      </section>

      {/* Zero-Retention Privacy Policy & Consent */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <h2 className="font-serif text-base font-medium tracking-[0.04em]">
          零残存（Zero-Retention）の約束
        </h2>
        <ul className="mt-3 space-y-2 text-xs leading-relaxed text-tobari-text-secondary">
          <li>・預けたスクショ画像やメッセージ本文、AI が作成した返信案は自社サーバー・DB・端末ストレージに一切保存しません。</li>
          <li>・外部 AI 処理はモデル学習に使われない Google Gemini Paid Tier への一時送信のみ行い、完了後すぐ破棄します。</li>
        </ul>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-tobari-border pt-4 text-xs">
          <span className="text-tobari-text-secondary">
            外部 AI 一時送信への同意：
            <strong className="ml-1 font-medium text-tobari-text-primary">
              {aiConsentGranted ? '同意済み' : '未確認（初回濾過前に案内）'}
            </strong>
          </span>

          {aiConsentGranted && (
            <button
              type="button"
              onClick={() => {
                revokeAiConsent();
                showToast('外部 AI 送信の同意状態をリセットしました。');
              }}
              className="cursor-pointer rounded-full border border-tobari-border px-3 py-1 text-[11px] text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
            >
              同意をリセット
            </button>
          )}
        </div>
      </section>

      {/* Legal Links & Compact Health Check */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <h2 className="font-serif text-base font-medium tracking-[0.04em]">
          規約・運営情報・接続確認
        </h2>

        <nav aria-label="法的情報・ポリシー" className="mt-3.5">
          <ul className="flex flex-wrap gap-2">
            {LEGAL_LINKS.map((item) => (
              <li key={item.path}>
                <a
                  href={item.path}
                  onClick={(event) => handleLegalLinkClick(event, item.path)}
                  className="inline-block rounded-full border border-tobari-border bg-tobari-surface-subtle px-3.5 py-1.5 text-xs text-tobari-text-secondary transition-colors hover:border-tobari-accent-plus hover:text-tobari-text-primary"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-tobari-border pt-4">
          <span className="text-xs text-tobari-text-secondary">
            バックエンド API 疎通確認（<code className="font-mono">/healthz</code>）
          </span>
          <button
            type="button"
            onClick={handleCheckHealth}
            disabled={healthState.status === 'checking'}
            className="cursor-pointer rounded-full border border-tobari-border px-3.5 py-1.5 text-xs text-tobari-text-primary transition-colors hover:border-tobari-accent-plus disabled:opacity-50"
          >
            {healthState.status === 'checking' ? '確認中…' : '疎通を確認'}
          </button>
        </div>

        {healthState.status === 'ok' && (
          <p className="mt-2.5 text-xs text-tobari-urgency-low">
            接続正常（status: {healthState.payload.status}, db: {healthState.payload.db}）
          </p>
        )}
        {healthState.status === 'unreachable' && (
          <p className="mt-2.5 text-xs text-tobari-urgency-high">
            API サーバーに接続できません（オフラインまたはローカル API 未起動）。
          </p>
        )}
      </section>
    </div>
  );
}
