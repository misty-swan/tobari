import { useCallback, useEffect, useRef, useState } from 'react';

import { fetchQuota } from './api/client';
import { parseBillingReturnParam, type BillingReturnOutcome } from './lib/billingData';
import { consumeSharedTargetPayload } from './lib/shareTarget';

import { AccountDeletionModal } from './components/auth/AccountDeletionModal';
import { AuthModal } from './components/auth/AuthModal';
import { PlusBottomSheet } from './components/common/PlusBottomSheet';
import { Toast } from './components/common/Toast';
import { CurtainTab } from './components/curtain/CurtainTab';
import { TobariCurtainController } from './components/curtain/TobariCurtainController';
import { FilterTab } from './components/filter/FilterTab';
import { BottomNav } from './components/layout/BottomNav';
import { MusubiTab } from './components/musubi/MusubiTab';
import { OitomaRuntimeOverlay } from './components/oitoma/OitomaRuntimeOverlay';
import { OnboardingExperience } from './components/onboarding/OnboardingExperience';
import { PublicStatusPage } from './pages/PublicStatusPage';
import { AccountDeletionPage } from './pages/legal/AccountDeletionPage';
import { PrivacyPage } from './pages/legal/PrivacyPage';
import { TermsPage } from './pages/legal/TermsPage';
import { TokushohoPage } from './pages/legal/TokushohoPage';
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
import { applyThemeToDocument, useThemeStore } from './stores/themeStore';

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

export function App() {
  const theme = useThemeStore((state) => state.theme);

  const activeTab = useAppStore((state) => state.activeTab);
  const onboardingCompleted = useAppStore((state) => state.onboardingCompleted);
  const onboardingReplayOpen = useAppStore((state) => state.onboardingReplayOpen);
  const setActiveTab = useAppStore((state) => state.setActiveTab);
  const completeOnboarding = useAppStore((state) => state.completeOnboarding);
  const closeOnboardingReplay = useAppStore((state) => state.closeOnboardingReplay);
  const showToast = useAppStore((state) => state.showToast);

  const authStatus = useAuthStore((state) => state.status);
  const authUserId = useAuthStore((state) => state.user?.id ?? null);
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

  const hydratedForUserRef = useRef<string | null>(null);
  const [pendingCallbackToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') {
      return null;
    }
    if (normalizePath(window.location.pathname) !== '/auth/callback') {
      return null;
    }
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token')?.trim() ?? '';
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
    if (!pendingShareIntake || shareIntakeHandledRef.current) {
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
    pageContent = <TermsPage onNavigate={navigatePath} />;
  } else if (currentPath === '/legal/privacy') {
    pageContent = <PrivacyPage onNavigate={navigatePath} />;
  } else if (currentPath === '/legal/tokushoho') {
    pageContent = <TokushohoPage onNavigate={navigatePath} />;
  } else if (currentPath === '/legal/account-deletion') {
    pageContent = <AccountDeletionPage onNavigate={navigatePath} />;
  } else if (shareSlug !== null) {
    pageContent = <PublicStatusPage shareSlug={shareSlug} onNavigatePath={navigatePath} />;
  } else if (showOnboarding) {
    pageContent = (
      <OnboardingExperience
        isReplay={onboardingCompleted && onboardingReplayOpen}
        onComplete={() => {
          if (onboardingReplayOpen) {
            closeOnboardingReplay();
          }
          if (!onboardingCompleted) {
            completeOnboarding();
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
          {activeTab === 'filter' && <FilterTab onNavigatePath={navigatePath} />}
          {activeTab === 'curtain' && <CurtainTab />}
          {activeTab === 'musubi' && <MusubiTab onNavigatePath={navigatePath} />}
        </main>

        <BottomNav onSelectTab={handleSelectTab} />
        <OitomaRuntimeOverlay />
      </>
    );
  }

  return (
    <div className="min-h-dvh bg-tobari-bg text-tobari-text-primary">
      {pageContent}
      <Toast />
      <PlusBottomSheet />
      <AuthModal />
      <AccountDeletionModal />
    </div>
  );
}

export default App;
