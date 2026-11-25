import { create } from 'zustand';

import {
  ApiRequestError,
  createAuthSession,
  deleteAccount,
  logoutAuthSession,
  refreshAuthSession,
  setUnauthorizedRefreshHandler,
} from '../api/client';
import type {
  AuthSessionRequest,
  AuthSessionResponse,
  AuthUserSummary,
  QuotaResponse,
} from '../api/types';
import { setAuthAccessToken } from '../lib/deviceId';

const REFRESH_TOKEN_STORAGE_KEY = 'tobari:refresh-token';

export type AuthStatus = 'idle' | 'hydrating' | 'authenticated' | 'guest';

function readStoredRefreshToken(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY);
    const trimmed = raw?.trim() ?? '';
    return trimmed === '' ? null : trimmed;
  } catch {
    return null;
  }
}

function writeStoredRefreshToken(token: string | null): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (token && token.trim() !== '') {
      window.localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, token.trim());
    } else {
      window.localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted browsing contexts.
  }
}

interface AuthStoreState {
  status: AuthStatus;
  user: AuthUserSummary | null;
  accessTokenExpiresAtMs: number | null;
  authModalOpen: boolean;
  deleteModalOpen: boolean;

  hydrateSession: () => Promise<void>;
  signInWithSessionRequest: (req: AuthSessionRequest) => Promise<AuthUserSummary>;
  refreshSession: () => Promise<string | null>;
  logout: () => Promise<void>;
  deleteAccountAndReset: () => Promise<void>;
  syncTrialCountsFromQuota: (quota: QuotaResponse) => void;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  openDeleteModal: () => void;
  closeDeleteModal: () => void;
}

let inFlightRefresh: Promise<string | null> | null = null;

function applySession(
  set: (partial: Partial<AuthStoreState>) => void,
  res: AuthSessionResponse,
): AuthUserSummary {
  setAuthAccessToken(res.access_token);
  writeStoredRefreshToken(res.refresh_token);
  set({
    status: 'authenticated',
    user: res.user,
    accessTokenExpiresAtMs: Date.now() + res.expires_in * 1000,
    authModalOpen: false,
  });
  return res.user;
}

function clearSession(set: (partial: Partial<AuthStoreState>) => void): void {
  setAuthAccessToken(null);
  writeStoredRefreshToken(null);
  set({
    status: 'guest',
    user: null,
    accessTokenExpiresAtMs: null,
  });
}

export const useAuthStore = create<AuthStoreState>((set, get) => ({
  status: 'idle',
  user: null,
  accessTokenExpiresAtMs: null,
  authModalOpen: false,
  deleteModalOpen: false,

  hydrateSession: async () => {
    const stored = readStoredRefreshToken();
    if (!stored) {
      set({ status: 'guest', user: null, accessTokenExpiresAtMs: null });
      return;
    }

    set({ status: 'hydrating' });
    const nextToken = await get().refreshSession();
    if (!nextToken) {
      clearSession(set);
    }
  },

  signInWithSessionRequest: async (req) => {
    const res = await createAuthSession(req);
    return applySession(set, res);
  },

  refreshSession: async () => {
    if (inFlightRefresh) {
      return inFlightRefresh;
    }

    const stored = readStoredRefreshToken();
    if (!stored) {
      clearSession(set);
      return null;
    }

    inFlightRefresh = (async () => {
      try {
        const res = await refreshAuthSession({ refresh_token: stored });
        applySession(set, res);
        return res.access_token;
      } catch (err) {
        if (err instanceof ApiRequestError && err.status === 401) {
          clearSession(set);
        } else {
          set({ status: get().user ? 'authenticated' : 'guest' });
        }
        return null;
      } finally {
        inFlightRefresh = null;
      }
    })();

    return inFlightRefresh;
  },

  logout: async () => {
    const stored = readStoredRefreshToken();
    try {
      if (stored) {
        await logoutAuthSession({ refresh_token: stored });
      }
    } catch {
      // Clear local session even if server logout fails or token already expired.
    } finally {
      clearSession(set);
    }
  },

  deleteAccountAndReset: async () => {
    await deleteAccount();
    clearSession(set);
    set({ deleteModalOpen: false });
  },

  syncTrialCountsFromQuota: (quota) => {
    const current = get().user;
    if (!current || quota.tier === 'guest') {
      return;
    }
    const nextPlanTier = quota.tier === 'plus' ? 'plus' : 'free';
    if (
      current.plan_tier === nextPlanTier &&
      current.trial_hydrogen_remaining === quota.trial_hydrogen_remaining &&
      current.trial_refine_remaining === quota.trial_refine_remaining
    ) {
      return;
    }
    set({
      user: {
        ...current,
        plan_tier: nextPlanTier,
        trial_hydrogen_remaining: quota.trial_hydrogen_remaining,
        trial_refine_remaining: quota.trial_refine_remaining,
      },
    });
  },

  openAuthModal: () => set({ authModalOpen: true }),
  closeAuthModal: () => set({ authModalOpen: false }),
  openDeleteModal: () => set({ deleteModalOpen: true }),
  closeDeleteModal: () => set({ deleteModalOpen: false }),
}));

setUnauthorizedRefreshHandler(() => useAuthStore.getState().refreshSession());
