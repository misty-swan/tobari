import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';

import { fetchQuota } from './api/client';
import { Toast } from './components/common/Toast';
import { TobariCurtainController } from './components/curtain/TobariCurtainController';
import { BottomNav } from './components/layout/BottomNav';
import { OnboardingExperience } from './components/onboarding/OnboardingExperience';
import { parseBillingReturnParam, type BillingReturnOutcome } from './lib/billingData';
import { consumeSharedTargetPayload, purgeSharedTargetCache } from './lib/shareTarget';
import {
  pathnameForTab,
  resolveTabFromPathname,
  useAppStore,
  type TobariTab,
} from './stores/appStore';
import { useAuthStore } from './stores/authStore';
import { useCurtainStore } from './stores/curtainStore';
import { useFilterStore } from './stores/filterStore';
import { useMusubiStore } from './stores/musubiStore';
import { useOitomaStore } from './stores/oitomaStore';
import { applyThemeToDocument, useThemeStore } from './stores/themeStore';

const FilterTab = lazy(() =>
  import('./components/filter/FilterTab').then((m) => ({ default: m.FilterTab })),
);
const CurtainTab = lazy(() =>
  import('./components/curtain/CurtainTab').then((m) => ({ default: m.CurtainTab })),
);
const MusubiTab = lazy(() =>
  import('./components/musubi/MusubiTab').then((m) => ({ default: m.MusubiTab })),
);
const PublicStatusPage = lazy(() =>
  import('./pages/PublicStatusPage').then((m) => ({ default: m.PublicStatusPage })),
);
const TermsPage = lazy(() =>
  import('./pages/legal/TermsPage').then((m) => ({ default: m.TermsPage })),
);
const PrivacyPage = lazy(() =>
  import('./pages/legal/PrivacyPage').then((m) => ({ default: m.PrivacyPage })),
);
const TokushohoPage = lazy(() =>
  import('./pages/legal/TokushohoPage').then((m) => ({ default: m.TokushohoPage })),
);
const AccountDeletionPage = lazy(() =>
  import('./pages/legal/AccountDeletionPage').then((m) => ({ default: m.AccountDeletionPage })),
);
const PlusBottomSheet = lazy(() =>
  import('./components/common/PlusBottomSheet').then((m) => ({ default: m.PlusBottomSheet })),
);
const AuthModal = lazy(() =>
  import('./components/auth/AuthModal').then((m) => ({ default: m.AuthModal })),
);
const AccountDeletionModal = lazy(() =>
  import('./components/auth/AccountDeletionModal').then((m) => ({
    default: m.AccountDeletionModal,
  })),
);
const OitomaRuntimeOverlay = lazy(() =>
  import('./components/oitoma/OitomaRuntimeOverlay').then((m) => ({
    default: m.OitomaRuntimeOverlay,
  })),
);

function normalizePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

function isSpecialPath(path: string): boolean {
  return (
    path.startsWith('/legal/') ||
    path.startsWith('/share/') ||
    path === '/auth/callback'
  );
}

function extractSharePathSlug(path: string): string | null {
  if (!path.startsWith('/share/')) {
    return null;
  }
  const raw = path.slice('/share/'.length).trim();
  if (raw === '' || raw.includes('/')) {
    return null;
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function resolveDocumentTitle(path: string, activeTab: TobariTab): string {
  if (path === '/legal/terms') return '利用規約 | 帳 - tobari';
  if (path === '/legal/privacy') return 'プライバシーポリシー | 帳 - tobari';
  if (path === '/legal/tokushoho') return '特定商取引法に基づく表記 | 帳 - tobari';
  if (path === '/legal/account-deletion') return 'アカウント削除について | 帳 - tobari';
  if (path.startsWith('/share/')) return '静養ステータス | 帳 - tobari';
  switch (activeTab) {
    case 'filter':
      return '濾過 | 帳 - tobari';
    case 'musubi':
      return '結びと設定 | 帳 - tobari';
    case 'curtain':
      return '帳 - tobari';
  }
}

function RouteFallback() {
  return <div className="min-h-[50dvh]" aria-hidden="true" />;
}

export function App() {
  const theme = useThemeStore((state) => state.theme);

  const activeTab = useAppStore((state) => state.activeTab);
  const onboardingCompleted = useAppStore((state) => state.onboardingCompleted);
  const onboardingReplayOpen = useAppStore((state) => state.onboardingReplayOpen);
  const plusSheetOpen = useAppStore((state) => state.plusSheet.open);
  const setActiveTab = useAppStore((state) => state.setActiveTab);
  const completeOnboarding = useAppStore((state) => state.completeOnboarding);
  const closeOnboardingReplay = useAppStore((state) => state.closeOnboardingReplay);
  const showToast = useAppStore((state) => state.showToast);

  const authStatus = useAuthStore((state) => state.status);
  const authUserId = useAuthStore((state) => state.user?.id ?? null);
  const authModalOpen = useAuthStore((state) => state.authModalOpen);
  const deleteModalOpen = useAuthStore((state) => state.deleteModalOpen);
  const hydrateSession = useAuthStore((state) => state.hydrateSession);
  const signInWithSessionRequest = useAuthStore((state) => state.signInWithSessionRequest);
  const syncTrialCountsFromQuota = useAuthStore((state) => state.syncTrialCountsFromQuota);
  const setImage = useFilterStore((state) => state.setImage);
  const setText = useFilterStore((state) => state.setText);
  const setQuotaReady = useFilterStore((state) => state.setQuotaReady);

  const curtainState = useCurtainStore((state) => state.curtainState);
  const batteryLevel = useCurtainStore((state) => state.batteryLevel);
  const presetMessageCode = useCurtainStore((state) => state.presetMessageCode);
  const restUntilIso = useCurtainStore((state) => state.restUntilIso);
  const hydrateFromServerStatus = useCurtainStore((state) => state.hydrateFromServerStatus);

  const loadMusubiAll = useMusubiStore((state) => state.loadAll);
  const syncFromCurtainState = useMusubiStore((state) => state.syncFromCurtainState);
  const resetMusubi = useMusubiStore((state) => state.reset);

  const oitomaStatus = useOitomaStore((state) => state.status);

  const hydratedForUserRef = useRef<string | null>(null);
  const [pendingCallbackToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') {
      return null;
    }
    if (normalizePath(window.location.pathname) !== '/auth/callback') {
      return null;
    }
    const hashRaw = window.location.hash.startsWith('#')
      ? window.location.hash.slice(1)
      : window.location.hash;
    const hashToken = new URLSearchParams(hashRaw).get('token')?.trim() ?? '';
    const queryToken = new URLSearchParams(window.location.search).get('token')?.trim() ?? '';
    const token = hashToken || queryToken;
    window.history.replaceState(null, '', '/musubi');
    return token;
  });
  const callbackDispatchedRef = useRef(false);

  const [pendingBillingOutcome] = useState<BillingReturnOutcome | null>(() => {
    if (typeof window === 'undefined') {
      return null;
    }
    const outcome = parseBillingReturnParam(window.location.search);
    if (!outcome) {
      return null;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete('billing');
    window.history.replaceState(null, '', url.pathname + url.search);
    return outcome;
  });
  const billingHandledRef = useRef(false);

  const [pendingShareIntake] = useState<boolean>(() => {
    if (typeof window === 'undefined') {
      return false;
    }
    const url = new URL(window.location.href);
    if (url.pathname.replace(/\/+$/, '') !== '/filter' || url.searchParams.get('shared') !== '1') {
      return false;
    }
    url.searchParams.delete('shared');
    window.history.replaceState(null, '', url.pathname + url.search);
    return true;
  });
  const shareIntakeHandledRef = useRef(false);

  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );

  const [currentPath, setCurrentPath] = useState<string>(() =>
    typeof window === 'undefined' ? '/' : normalizePath(window.location.pathname),
  );

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = resolveDocumentTitle(currentPath, activeTab);
    }
  }, [currentPath, activeTab]);

  useEffect(() => {
    void hydrateSession();
  }, [hydrateSession]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!pendingShareIntake) {
      void purgeSharedTargetCache();
      return;
    }
    if (shareIntakeHandledRef.current) {
      return;
    }
    shareIntakeHandledRef.current = true;
    completeOnboarding();
    setActiveTab('filter');

    void consumeSharedTargetPayload().then((payload) => {
      if (!payload) {
        return;
      }
      if (payload.image) {
        setImage(payload.image, payload.imageName);
      }
      if (payload.text) {
        setText(payload.text);
      }
      showToast('共有された内容を読み込みました。一時キャッシュは即座に破棄されました。');
    });
  }, [pendingShareIntake, completeOnboarding, setActiveTab, setImage, setText, showToast]);

  useEffect(() => {
    if (pendingBillingOutcome === null || billingHandledRef.current) {
      return;
    }
    billingHandledRef.current = true;
    setActiveTab('musubi');

    if (pendingBillingOutcome === 'canceled') {
      showToast('お申し込みはキャンセルされました。');
      return;
    }

    const syncBillingStatus = async () => {
      await hydrateSession();
      const quota = await fetchQuota().catch(() => null);
      if (quota) {
        setQuotaReady(quota);
        syncTrialCountsFromQuota(quota);
      }
      await loadMusubiAll().catch(() => null);
      return quota?.tier === 'plus';
    };

    if (pendingBillingOutcome === 'success') {
      showToast('『帳・極』へようこそ。ご契約内容を反映しています…');
      void syncBillingStatus().then((becamePlus) => {
        if (!becamePlus) {
          window.setTimeout(() => {
            void syncBillingStatus();
          }, 1500);
        }
      });
    } else {
      showToast('契約状況を確認しました。');
      void syncBillingStatus();
    }
  }, [
    pendingBillingOutcome,
    setActiveTab,
    showToast,
    hydrateSession,
    setQuotaReady,
    syncTrialCountsFromQuota,
    loadMusubiAll,
  ]);

  useEffect(() => {
    if (pendingCallbackToken === null || callbackDispatchedRef.current) {
      return;
    }
    callbackDispatchedRef.current = true;
    setActiveTab('musubi');

    if (pendingCallbackToken === '') {
      showToast('ログインリンクのトークンが見つかりませんでした。');
      return;
    }

    void signInWithSessionRequest({ provider: 'email', token: pendingCallbackToken })
      .then(() => {
        showToast('ログインしました。');
      })
      .catch(() => {
        showToast('ログインリンクが無効または期限切れです。もう一度送信してください。');
      });
  }, [pendingCallbackToken, setActiveTab, showToast, signInWithSessionRequest]);

  useEffect(() => {
    if (authStatus !== 'authenticated' || !authUserId) {
      hydratedForUserRef.current = null;
      resetMusubi();
      return;
    }
    if (hydratedForUserRef.current === authUserId) {
      return;
    }
    hydratedForUserRef.current = authUserId;
    void loadMusubiAll().then((serverStatus) => {
      if (serverStatus) {
        hydrateFromServerStatus(serverStatus);
      }
    });
  }, [authStatus, authUserId, loadMusubiAll, hydrateFromServerStatus, resetMusubi]);

  useEffect(() => {
    if (authStatus !== 'authenticated' || !authUserId) {
      return;
    }
    if (hydratedForUserRef.current !== authUserId) {
      return;
    }
    void syncFromCurtainState({
      curtain_state: curtainState,
      battery_level: batteryLevel,
      preset_message_code: presetMessageCode,
      expected_return_at: restUntilIso,
    });
  }, [
    authStatus,
    authUserId,
    curtainState,
    batteryLevel,
    presetMessageCode,
    restUntilIso,
    syncFromCurtainState,
  ]);

  useEffect(() => {
    const handlePopState = () => {
      const nextPath = normalizePath(window.location.pathname);
      setCurrentPath(nextPath);
      if (!isSpecialPath(nextPath)) {
        setActiveTab(resolveTabFromPathname(nextPath));
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [setActiveTab]);

  const navigatePath = useCallback(
    (nextPath: string) => {
      const normalized = normalizePath(nextPath);
      if (normalized !== currentPath) {
        window.history.pushState(null, '', normalized);
        setCurrentPath(normalized);
      }
      if (!isSpecialPath(normalized)) {
        setActiveTab(resolveTabFromPathname(normalized));
      }
      window.scrollTo({ top: 0 });
    },
    [currentPath, setActiveTab],
  );

  const handleSelectTab = useCallback(
    (tab: TobariTab) => {
      setActiveTab(tab);
      const nextPath = pathnameForTab(tab);
      if (nextPath !== currentPath) {
        window.history.pushState(null, '', nextPath);
        setCurrentPath(nextPath);
      }
      window.scrollTo({ top: 0 });
    },
    [currentPath, setActiveTab],
  );

  const shareSlug = extractSharePathSlug(currentPath);
  const showOnboarding = !onboardingCompleted || onboardingReplayOpen;

  let pageContent: React.ReactNode;
  if (currentPath === '/legal/terms') {
    pageContent = (
      <Suspense fallback={<RouteFallback />}>
        <TermsPage onNavigate={navigatePath} />
      </Suspense>
    );
  } else if (currentPath === '/legal/privacy') {
    pageContent = (
      <Suspense fallback={<RouteFallback />}>
        <PrivacyPage onNavigate={navigatePath} />
      </Suspense>
    );
  } else if (currentPath === '/legal/tokushoho') {
    pageContent = (
      <Suspense fallback={<RouteFallback />}>
        <TokushohoPage onNavigate={navigatePath} />
      </Suspense>
    );
  } else if (currentPath === '/legal/account-deletion') {
    pageContent = (
      <Suspense fallback={<RouteFallback />}>
        <AccountDeletionPage onNavigate={navigatePath} />
      </Suspense>
    );
  } else if (shareSlug !== null) {
    pageContent = (
      <Suspense fallback={<RouteFallback />}>
        <PublicStatusPage shareSlug={shareSlug} onNavigatePath={navigatePath} />
      </Suspense>
    );
  } else if (showOnboarding) {
    pageContent = (
      <OnboardingExperience
        isReplay={onboardingCompleted && onboardingReplayOpen}
        onComplete={(initialTab) => {
          if (onboardingReplayOpen) {
            closeOnboardingReplay();
          }
          if (!onboardingCompleted) {
            completeOnboarding();
          }
          if (initialTab) {
            handleSelectTab(initialTab);
          }
        }}
      />
    );
  } else {
    pageContent = (
      <>
        <TobariCurtainController />

        {isOffline && (
          <div
            role="status"
            aria-live="polite"
            className="mx-auto mt-3 max-w-xl px-4 sm:px-6"
          >
            <p className="rounded-2xl border border-tobari-border bg-tobari-surface px-4 py-2 text-center text-[11px] text-tobari-text-secondary">
              オフライン中です。「帳を下ろす」「お暇タイマー（前面）」はそのままご利用いただけます。
            </p>
          </div>
        )}

        <main className="mx-auto max-w-xl px-4 pt-5 pb-[calc(6.5rem+env(safe-area-inset-bottom))] sm:px-6">
          <Suspense fallback={<RouteFallback />}>
            {activeTab === 'filter' && <FilterTab onNavigatePath={navigatePath} />}
            {activeTab === 'curtain' && <CurtainTab onSelectTab={handleSelectTab} />}
            {activeTab === 'musubi' && <MusubiTab onNavigatePath={navigatePath} />}
          </Suspense>
        </main>

        <BottomNav onSelectTab={handleSelectTab} />

        {oitomaStatus !== 'idle' && (
          <Suspense fallback={null}>
            <OitomaRuntimeOverlay />
          </Suspense>
        )}
      </>
    );
  }

  return (
    <div className="min-h-dvh bg-tobari-bg text-tobari-text-primary">
      {pageContent}
      <Toast />
      {plusSheetOpen && (
        <Suspense fallback={null}>
          <PlusBottomSheet />
        </Suspense>
      )}
      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthModal />
        </Suspense>
      )}
      {deleteModalOpen && (
        <Suspense fallback={null}>
          <AccountDeletionModal />
        </Suspense>
      )}
    </div>
  );
}

export default App;
