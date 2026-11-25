import { create } from 'zustand';

import type {
  CurtainState,
  MyStatusResponse,
  PresetMessageCode,
} from '../api/types';
import {
  computeExpectedReturnIso,
  type BatteryLevel,
  type RestDuration,
} from '../lib/curtainData';

export type { BatteryLevel, RestDuration };

const CURTAIN_STORAGE_KEY = 'tobari:curtain-state';

interface PersistedCurtainSnapshot {
  curtainState: CurtainState;
  restDuration: RestDuration;
  restUntilIso: string | null;
  batteryLevel: BatteryLevel;
  presetMessageCode: PresetMessageCode;
}

const DEFAULT_SNAPSHOT: PersistedCurtainSnapshot = {
  curtainState: 'open',
  restDuration: 'tonight',
  restUntilIso: null,
  batteryLevel: 3,
  presetMessageCode: 'resting',
};

function isValidDuration(value: unknown): value is RestDuration {
  return value === '30m' || value === '2h' || value === 'tonight' || value === 'undecided';
}

function isValidBattery(value: unknown): value is BatteryLevel {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5;
}

function isValidPresetCode(value: unknown): value is PresetMessageCode {
  return (
    value === 'resting' ||
    value === 'quiet_night' ||
    value === 'focusing' ||
    value === 'recharging' ||
    value === 'available'
  );
}

function readInitialCurtainSnapshot(): PersistedCurtainSnapshot {
  if (typeof window === 'undefined') {
    return DEFAULT_SNAPSHOT;
  }

  try {
    const raw = window.localStorage.getItem(CURTAIN_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_SNAPSHOT;
    }
    const parsed = JSON.parse(raw) as Partial<PersistedCurtainSnapshot>;
    return {
      curtainState: parsed.curtainState === 'lowered' ? 'lowered' : 'open',
      restDuration: isValidDuration(parsed.restDuration) ? parsed.restDuration : 'tonight',
      restUntilIso: typeof parsed.restUntilIso === 'string' ? parsed.restUntilIso : null,
      batteryLevel: isValidBattery(parsed.batteryLevel) ? parsed.batteryLevel : 3,
      presetMessageCode: isValidPresetCode(parsed.presetMessageCode)
        ? parsed.presetMessageCode
        : 'resting',
    };
  } catch {
    return DEFAULT_SNAPSHOT;
  }
}

function persistCurtainSnapshot(snapshot: PersistedCurtainSnapshot): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(CURTAIN_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage access errors; state still functions locally in memory.
  }
}

interface CurtainStoreState extends PersistedCurtainSnapshot {
  sanctuaryExpanded: boolean;
  lowerCurtain: (options?: { expandSanctuary?: boolean; duration?: RestDuration }) => void;
  raiseCurtain: () => void;
  setRestDuration: (duration: RestDuration) => void;
  setBatteryLevel: (level: BatteryLevel) => void;
  setPresetMessageCode: (code: PresetMessageCode) => void;
  setSanctuaryExpanded: (expanded: boolean) => void;
  hydrateFromServerStatus: (status: MyStatusResponse) => void;
}

const initialSnapshot = readInitialCurtainSnapshot();

export const useCurtainStore = create<CurtainStoreState>((set, get) => ({
  ...initialSnapshot,
  sanctuaryExpanded: false,
  lowerCurtain: (options) => {
    const state = get();
    const duration = options?.duration ?? state.restDuration;
    const presetMessageCode =
      state.presetMessageCode === 'available' ? 'resting' : state.presetMessageCode;
    const next: PersistedCurtainSnapshot = {
      curtainState: 'lowered',
      restDuration: duration,
      restUntilIso: computeExpectedReturnIso(duration),
      batteryLevel: state.batteryLevel,
      presetMessageCode,
    };
    persistCurtainSnapshot(next);
    set({
      ...next,
      sanctuaryExpanded: options?.expandSanctuary ?? false,
    });
  },
  raiseCurtain: () => {
    const state = get();
    const next: PersistedCurtainSnapshot = {
      curtainState: 'open',
      restDuration: state.restDuration,
      restUntilIso: null,
      batteryLevel: state.batteryLevel,
      presetMessageCode: state.presetMessageCode === 'resting' ? 'available' : state.presetMessageCode,
    };
    persistCurtainSnapshot(next);
    set({
      ...next,
      sanctuaryExpanded: false,
    });
  },
  setRestDuration: (duration) => {
    const state = get();
    const next: PersistedCurtainSnapshot = {
      curtainState: state.curtainState,
      restDuration: duration,
      restUntilIso:
        state.curtainState === 'lowered' ? computeExpectedReturnIso(duration) : null,
      batteryLevel: state.batteryLevel,
      presetMessageCode: state.presetMessageCode,
    };
    persistCurtainSnapshot(next);
    set(next);
  },
  setBatteryLevel: (level) => {
    const state = get();
    const next: PersistedCurtainSnapshot = {
      curtainState: state.curtainState,
      restDuration: state.restDuration,
      restUntilIso: state.restUntilIso,
      batteryLevel: level,
      presetMessageCode: state.presetMessageCode,
    };
    persistCurtainSnapshot(next);
    set(next);
  },
  setPresetMessageCode: (code) => {
    const state = get();
    const next: PersistedCurtainSnapshot = {
      curtainState: state.curtainState,
      restDuration: state.restDuration,
      restUntilIso: state.restUntilIso,
      batteryLevel: state.batteryLevel,
      presetMessageCode: code,
    };
    persistCurtainSnapshot(next);
    set(next);
  },
  setSanctuaryExpanded: (expanded) => set({ sanctuaryExpanded: expanded }),
  hydrateFromServerStatus: (status) => {
    const state = get();
    const next: PersistedCurtainSnapshot = {
      curtainState: status.curtain_state,
      restDuration: state.restDuration,
      restUntilIso: status.expected_return_at ?? null,
      batteryLevel: isValidBattery(status.battery_level) ? status.battery_level : state.batteryLevel,
      presetMessageCode: isValidPresetCode(status.preset_message_code)
        ? status.preset_message_code
        : state.presetMessageCode,
    };
    persistCurtainSnapshot(next);
    set(next);
  },
}));
