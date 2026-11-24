import { useCallback, useEffect, useState } from 'react';

import { PlusBottomSheet } from './components/common/PlusBottomSheet';
import { Toast } from './components/common/Toast';
import { CurtainTab } from './components/curtain/CurtainTab';
import { TobariCurtainController } from './components/curtain/TobariCurtainController';
import { FilterTab } from './components/filter/FilterTab';
import { BottomNav } from './components/layout/BottomNav';
import { MusubiTab } from './components/musubi/MusubiTab';
import { OnboardingExperience } from './components/onboarding/OnboardingExperience';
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
import { applyThemeToDocument, useThemeStore } from './stores/themeStore';

function normalizePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

function isLegalPath(path: string): boolean {
  return (
    path === '/legal/terms' ||
    path === '/legal/privacy' ||
    path === '/legal/tokushoho' ||
    path === '/legal/account-deletion'
  );
}

export function App() {
  const theme = useThemeStore((state) => state.theme);

  const activeTab = useAppStore((state) => state.activeTab);
  const onboardingCompleted = useAppStore((state) => state.onboardingCompleted);
  const onboardingReplayOpen = useAppStore((state) => state.onboardingReplayOpen);
  const setActiveTab = useAppStore((state) => state.setActiveTab);
  const completeOnboarding = useAppStore((state) => state.completeOnboarding);
  const closeOnboardingReplay = useAppStore((state) => state.closeOnboardingReplay);

  const [currentPath, setCurrentPath] = useState<string>(() =>
    typeof window === 'undefined' ? '/' : normalizePath(window.location.pathname),
  );

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  useEffect(() => {
    const handlePopState = () => {
      const nextPath = normalizePath(window.location.pathname);
      setCurrentPath(nextPath);
      if (!isLegalPath(nextPath)) {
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
      if (!isLegalPath(normalized)) {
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

  if (currentPath === '/legal/terms') {
    return <TermsPage onNavigate={navigatePath} />;
  }
  if (currentPath === '/legal/privacy') {
    return <PrivacyPage onNavigate={navigatePath} />;
  }
  if (currentPath === '/legal/tokushoho') {
    return <TokushohoPage onNavigate={navigatePath} />;
  }
  if (currentPath === '/legal/account-deletion') {
    return <AccountDeletionPage onNavigate={navigatePath} />;
  }

  const showOnboarding = !onboardingCompleted || onboardingReplayOpen;

  return (
    <div className="min-h-dvh bg-tobari-bg text-tobari-text-primary">
      {showOnboarding ? (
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
      ) : (
        <>
          <TobariCurtainController />

          <main className="mx-auto max-w-xl px-4 pt-5 pb-[calc(6.5rem+env(safe-area-inset-bottom))] sm:px-6">
            {activeTab === 'filter' && <FilterTab onNavigatePath={navigatePath} />}
            {activeTab === 'curtain' && <CurtainTab />}
            {activeTab === 'musubi' && <MusubiTab onNavigatePath={navigatePath} />}
          </main>

          <BottomNav onSelectTab={handleSelectTab} />
          <Toast />
          <PlusBottomSheet />
        </>
      )}
    </div>
  );
}

export default App;
