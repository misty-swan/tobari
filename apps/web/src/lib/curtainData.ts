import type { PresetMessageCode } from '../api/types.ts';

export type RestDuration = '30m' | '2h' | 'tonight' | 'undecided';
export type BatteryLevel = 1 | 2 | 3 | 4 | 5;

export interface RestDurationOption {
  id: RestDuration;
  label: string;
  sublabel: string;
}

export const REST_DURATION_OPTIONS: readonly RestDurationOption[] = [
  { id: '30m', label: '30分', sublabel: 'ひと息つく' },
  { id: '2h', label: '2時間', sublabel: '静かな時間を確保' },
  { id: 'tonight', label: '今夜いっぱい', sublabel: '明朝まで休む' },
  { id: 'undecided', label: '未定', sublabel: '自分のペースで戻る' },
];

export interface BatteryLevelOption {
  level: BatteryLevel;
  name: string;
  caption: string;
}

export const BATTERY_LEVEL_OPTIONS: readonly BatteryLevelOption[] = [
  { level: 1, name: '新月', caption: '休息が必要' },
  { level: 2, name: '三日月', caption: '少し疲れ気味' },
  { level: 3, name: '半月', caption: 'ほどほど' },
  { level: 4, name: '十三夜', caption: '落ち着いている' },
  { level: 5, name: '満月', caption: '余裕あり' },
];

export interface PresetMessageOption {
  code: PresetMessageCode;
  text: string;
}

export const PRESET_MESSAGE_OPTIONS: readonly PresetMessageOption[] = [
  { code: 'resting', text: 'ただいま帳を下ろしています' },
  { code: 'quiet_night', text: '今夜は静かに過ごしています' },
  { code: 'focusing', text: '少し集中しています' },
  { code: 'recharging', text: '社会的バッテリー充電中です' },
  { code: 'available', text: '帳は上がっています' },
];

export function computeExpectedReturnIso(
  duration: RestDuration,
  nowMs: number = Date.now(),
): string | null {
  switch (duration) {
    case '30m':
      return new Date(nowMs + 30 * 60 * 1000).toISOString();
    case '2h':
      return new Date(nowMs + 2 * 60 * 60 * 1000).toISOString();
    case 'tonight': {
      const target = new Date(nowMs);
      if (target.getHours() >= 7) {
        target.setDate(target.getDate() + 1);
      }
      target.setHours(7, 0, 0, 0);
      return target.toISOString();
    }
    case 'undecided':
      return null;
  }
}

export function formatExpectedReturnLabel(
  restUntilIso: string | null,
  duration: RestDuration,
): string {
  if (duration === 'undecided' || !restUntilIso) {
    return '戻る目安：未定（ゆっくり休む）';
  }
  const date = new Date(restUntilIso);
  if (Number.isNaN(date.getTime())) {
    return '戻る目安：未定';
  }
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  if (duration === 'tonight') {
    return `明朝 ${hours}:${minutes} ごろまで`;
  }
  return `${hours}:${minutes} ごろ戻る目安`;
}

export function getPresetMessageText(code: PresetMessageCode): string {
  return (
    PRESET_MESSAGE_OPTIONS.find((item) => item.code === code)?.text ??
    'ただいま帳を下ろしています'
  );
}

export function getBatteryOption(level: BatteryLevel): BatteryLevelOption {
  return (
    BATTERY_LEVEL_OPTIONS.find((item) => item.level === level) ??
    BATTERY_LEVEL_OPTIONS[2]
  );
}

/**
 * Determine whether a swipe gesture crosses the curtain open/close threshold
 * using normalized travel progress (0 = top/open, 1 = lowered) and release velocity.
 */
export function shouldCommitCurtainToggle(
  progress: number,
  velocityPxPerMs: number,
  isLoweringGesture: boolean,
): boolean {
  const clamped = Math.max(0, Math.min(1, progress));
  if (isLoweringGesture) {
    return clamped >= 0.34 || (velocityPxPerMs >= 0.45 && clamped >= 0.12);
  }
  return clamped <= 0.66 || (velocityPxPerMs <= -0.45 && clamped <= 0.88);
}
