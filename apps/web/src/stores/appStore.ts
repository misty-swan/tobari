import { create } from 'zustand';

export type TobariTab = 'filter' | 'curtain' | 'musubi';
export type PlusSheetReason = 'refine' | 'quota' | 'feature';

export interface ToastMessage {
  id: number;
  message: string;
}

const ONBOARDING_STORAGE_KEY = 'tobari:onboarding-completed';
const AI_CONSENT_STORAGE_KEY = 'tobari:ai-consent-v1';
const GUIDE_DISMISSED_STORAGE_KEY = 'tobari:guide-dismissed-v1';

let toastSequence = 1;

function readBooleanFlag(key: string): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeBooleanFlag(key: string, value: boolean): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (value) {
      window.localStorage.setItem(key, '1');
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors in private browsing or restricted WebViews.
  }
}

export function resolveTabFromPathname(pathname: string): TobariTab {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/filter') {
    return 'filter';
  }
  if (normalized === '/musubi') {
    return 'musubi';
  }
  return 'curtain';
}

export function pathnameForTab(tab: TobariTab): string {
  switch (tab) {
    case 'filter':
      return '/filter';
    case 'musubi':
      return '/musubi';
    case 'curtain':
      return '/';
  }
}

interface AppState {
  activeTab: TobariTab;
  onboardingCompleted: boolean;
  onboardingReplayOpen: boolean;
  aiConsentGranted: boolean;
  guideDismissed: boolean;
  pendingSampleScenarioId: string | null;
  toast: ToastMessage | null;
  plusSheet: {
    open: boolean;
    reason: PlusSheetReason;
  };
  setActiveTab: (tab: TobariTab) => void;
  completeOnboarding: () => void;
  openOnboardingReplay: () => void;
  closeOnboardingReplay: () => void;
  grantAiConsent: () => void;
  revokeAiConsent: () => void;
  dismissGuide: () => void;
  reopenGuide: () => void;
  setPendingSampleScenarioId: (scenarioId: string | null) => void;
  showToast: (message: string) => void;
  dismissToast: () => void;
  openPlusSheet: (reason: PlusSheetReason) => void;
  closePlusSheet: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  activeTab:
    typeof window === 'undefined'
      ? 'curtain'
      : resolveTabFromPathname(window.location.pathname),
  onboardingCompleted: readBooleanFlag(ONBOARDING_STORAGE_KEY),
  onboardingReplayOpen: false,
  aiConsentGranted: readBooleanFlag(AI_CONSENT_STORAGE_KEY),
  guideDismissed: readBooleanFlag(GUIDE_DISMISSED_STORAGE_KEY),
  pendingSampleScenarioId: null,
  toast: null,
  plusSheet: {
    open: false,
    reason: 'feature',
  },
  setActiveTab: (tab) => set({ activeTab: tab }),
  completeOnboarding: () => {
    writeBooleanFlag(ONBOARDING_STORAGE_KEY, true);
    set({ onboardingCompleted: true, onboardingReplayOpen: false });
  },
  openOnboardingReplay: () => set({ onboardingReplayOpen: true }),
  closeOnboardingReplay: () => set({ onboardingReplayOpen: false }),
  grantAiConsent: () => {
    writeBooleanFlag(AI_CONSENT_STORAGE_KEY, true);
    set({ aiConsentGranted: true });
  },
  revokeAiConsent: () => {
    writeBooleanFlag(AI_CONSENT_STORAGE_KEY, false);
    set({ aiConsentGranted: false });
  },
  dismissGuide: () => {
    writeBooleanFlag(GUIDE_DISMISSED_STORAGE_KEY, true);
    set({ guideDismissed: true });
  },
  reopenGuide: () => {
    writeBooleanFlag(GUIDE_DISMISSED_STORAGE_KEY, false);
    set({ guideDismissed: false });
  },
  setPendingSampleScenarioId: (pendingSampleScenarioId) => set({ pendingSampleScenarioId }),
  showToast: (message) => {
    toastSequence += 1;
    set({ toast: { id: toastSequence, message } });
  },
  dismissToast: () => set({ toast: null }),
  openPlusSheet: (reason) => set({ plusSheet: { open: true, reason } }),
  closePlusSheet: () => set((state) => ({ plusSheet: { ...state.plusSheet, open: false } })),
}));
