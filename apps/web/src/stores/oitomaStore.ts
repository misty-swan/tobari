import { create } from 'zustand';

import {
  QUIET_REMINDER_LABELS,
  sanitizeCustomLabel,
  upsertCustomLabels,
  type OitomaMode,
} from '../lib/oitomaData';

const CUSTOM_LABELS_STORAGE_KEY = 'tobari:oitoma-custom-labels';
const SOUND_STORAGE_KEY = 'tobari:oitoma-sound';

export type OitomaStatus = 'idle' | 'armed' | 'triggered';

function readStoredCustomLabels(): string[] {
  if (typeof window === 'undefined') {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(CUSTOM_LABELS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item !== '' && Array.from(item).length <= 24)
      .slice(0, 8);
  } catch {
    return [];
  }
}

function writeStoredCustomLabels(labels: string[]): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(CUSTOM_LABELS_STORAGE_KEY, JSON.stringify(labels));
  } catch {
    // Ignore storage access errors in restricted environments.
  }
}

function readStoredSoundEnabled(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  try {
    const raw = window.localStorage.getItem(SOUND_STORAGE_KEY);
    return raw !== '0';
  } catch {
    return true;
  }
}

function writeStoredSoundEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(SOUND_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage access errors.
  }
}

interface OitomaStoreState {
  status: OitomaStatus;
  mode: OitomaMode;
  label: string;
  targetAtMs: number | null;
  soundEnabled: boolean;
  customLabels: string[];

  armTimer: (params: { mode: OitomaMode; label: string; targetAtMs: number }) => void;
  cancelTimer: () => void;
  triggerTimer: () => void;
  snoozeTimer: (minutes: number) => void;
  dismissTriggered: () => void;
  addCustomLabel: (raw: string) => { ok: true; value: string } | { ok: false; message: string };
  removeCustomLabel: (label: string) => void;
  setSoundEnabled: (enabled: boolean) => void;
}

export const useOitomaStore = create<OitomaStoreState>((set, get) => ({
  status: 'idle',
  mode: 'quiet_reminder',
  label: QUIET_REMINDER_LABELS[0],
  targetAtMs: null,
  soundEnabled: readStoredSoundEnabled(),
  customLabels: readStoredCustomLabels(),

  armTimer: ({ mode, label, targetAtMs }) =>
    set({
      status: 'armed',
      mode,
      label: label.trim() || QUIET_REMINDER_LABELS[0],
      targetAtMs,
    }),

  cancelTimer: () =>
    set({
      status: 'idle',
      targetAtMs: null,
    }),

  triggerTimer: () =>
    set((state) => {
      if (state.status === 'triggered') {
        return {};
      }
      return {
        status: 'triggered',
        targetAtMs: null,
      };
    }),

  snoozeTimer: (minutes) =>
    set({
      status: 'armed',
      targetAtMs: Date.now() + minutes * 60 * 1000,
    }),

  dismissTriggered: () =>
    set({
      status: 'idle',
      targetAtMs: null,
    }),

  addCustomLabel: (raw) => {
    const check = sanitizeCustomLabel(raw);
    if (!check.ok) {
      return check;
    }
    const next = upsertCustomLabels(get().customLabels, check.value);
    writeStoredCustomLabels(next);
    set({ customLabels: next });
    return check;
  },

  removeCustomLabel: (label) => {
    const next = get().customLabels.filter((item) => item !== label);
    writeStoredCustomLabels(next);
    set({ customLabels: next });
  },

  setSoundEnabled: (enabled) => {
    writeStoredSoundEnabled(enabled);
    set({ soundEnabled: enabled });
  },
}));
