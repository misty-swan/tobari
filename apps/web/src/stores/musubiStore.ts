import { create } from 'zustand';

import {
  ApiRequestError,
  createFollowing,
  deleteFollowing,
  fetchFollowingList,
  fetchMyStatus,
  rotateShareLink,
  updateMyStatus,
} from '../api/client';
import type {
  FollowingStatusItem,
  MyStatusResponse,
  RotateLinkResponse,
  TobariStatusPayload,
} from '../api/types';

interface MusubiStoreState {
  myStatus: MyStatusResponse | null;
  following: FollowingStatusItem[];
  maxFollowing: number;
  loading: boolean;
  syncing: boolean;
  error: string | null;

  loadAll: () => Promise<MyStatusResponse | null>;
  syncFromCurtainState: (
    payload: Omit<TobariStatusPayload, 'is_sharing_enabled'>,
  ) => Promise<void>;
  toggleSharing: (
    enabled: boolean,
    fallbackCurtain: Omit<TobariStatusPayload, 'is_sharing_enabled'>,
  ) => Promise<MyStatusResponse>;
  rotateLink: () => Promise<RotateLinkResponse>;
  addFollowing: (shareSlug: string, nickname: string) => Promise<FollowingStatusItem>;
  removeFollowing: (id: string) => Promise<void>;
  reset: () => void;
}

export const useMusubiStore = create<MusubiStoreState>((set, get) => ({
  myStatus: null,
  following: [],
  maxFollowing: 1,
  loading: false,
  syncing: false,
  error: null,

  loadAll: async () => {
    set({ loading: true, error: null });
    try {
      const [myStatus, followingRes] = await Promise.all([
        fetchMyStatus(),
        fetchFollowingList(),
      ]);
      set({
        myStatus,
        following: followingRes.items,
        maxFollowing: followingRes.max_following,
        loading: false,
      });
      return myStatus;
    } catch (err) {
      set({
        loading: false,
        error:
          err instanceof ApiRequestError
            ? err.message
            : '「結び」の情報を読み込めませんでした。',
      });
      return null;
    }
  },

  syncFromCurtainState: async (payload) => {
    const current = get().myStatus;
    if (!current || !current.is_sharing_enabled) {
      return;
    }
    if (
      current.curtain_state === payload.curtain_state &&
      current.battery_level === payload.battery_level &&
      current.preset_message_code === payload.preset_message_code &&
      (current.expected_return_at ?? null) === (payload.expected_return_at ?? null)
    ) {
      return;
    }

    set({ syncing: true });
    try {
      const updated = await updateMyStatus({
        ...payload,
        is_sharing_enabled: true,
      });
      set({ myStatus: updated, syncing: false, error: null });
    } catch {
      set({ syncing: false });
    }
  },

  toggleSharing: async (enabled, fallbackCurtain) => {
    set({ syncing: true, error: null });
    const current = get().myStatus;
    try {
      const updated = await updateMyStatus({
        curtain_state: fallbackCurtain.curtain_state,
        battery_level: fallbackCurtain.battery_level,
        preset_message_code: fallbackCurtain.preset_message_code,
        expected_return_at:
          fallbackCurtain.expected_return_at ?? current?.expected_return_at ?? null,
        is_sharing_enabled: enabled,
      });
      set({ myStatus: updated, syncing: false });
      return updated;
    } catch (err) {
      set({
        syncing: false,
        error:
          err instanceof ApiRequestError
            ? err.message
            : '共有設定の更新に失敗しました。',
      });
      throw err;
    }
  },

  rotateLink: async () => {
    set({ syncing: true, error: null });
    try {
      const res = await rotateShareLink();
      set((state) => ({
        syncing: false,
        myStatus: state.myStatus
          ? {
              ...state.myStatus,
              share_slug: res.share_slug,
              follower_count: 0,
              updated_at: res.updated_at,
            }
          : null,
      }));
      return res;
    } catch (err) {
      set({ syncing: false });
      throw err;
    }
  },

  addFollowing: async (shareSlug, nickname) => {
    set({ syncing: true, error: null });
    try {
      const item = await createFollowing({ share_slug: shareSlug, nickname });
      set((state) => ({
        syncing: false,
        following: [...state.following, item],
      }));
      return item;
    } catch (err) {
      set({ syncing: false });
      throw err;
    }
  },

  removeFollowing: async (id) => {
    set({ syncing: true, error: null });
    try {
      await deleteFollowing(id);
      set((state) => ({
        syncing: false,
        following: state.following.filter((item) => item.id !== id),
      }));
    } catch (err) {
      set({ syncing: false });
      throw err;
    }
  },

  reset: () =>
    set({
      myStatus: null,
      following: [],
      maxFollowing: 1,
      loading: false,
      syncing: false,
      error: null,
    }),
}));
