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

export type CurtainTextureId = 'washi' | 'silk' | 'mist' | 'rain_glass';
export type AmbientSoundId = 'none' | 'night_rain' | 'deep_wind' | 'quiet_bowl';

export interface CurtainTextureOption {
  id: CurtainTextureId;
  label: string;
  description: string;
  plusOnly: boolean;
}

export interface AmbientSoundOption {
  id: AmbientSoundId;
  label: string;
  description: string;
  plusOnly: boolean;
}

export const CURTAIN_TEXTURE_OPTIONS: readonly CurtainTextureOption[] = [
  { id: 'washi', label: '生成り和紙', description: '標準の柔らかな和紙繊維', plusOnly: false },
  { id: 'silk', label: '絹織り', description: '細やかな縦糸の静かな光沢', plusOnly: true },
  { id: 'mist', label: '宵霞', description: '境界をぼかす淡い霞の揺らぎ', plusOnly: true },
  { id: 'rain_glass', label: '雨硝子', description: '静かな雨粒を映す曇り硝子', plusOnly: true },
];

export const AMBIENT_SOUND_OPTIONS: readonly AmbientSoundOption[] = [
  { id: 'none', label: '無音', description: '静寂のまま過ごす', plusOnly: false },
  { id: 'night_rain', label: '夜雨', description: '遠くで降る穏やかな雨音', plusOnly: true },
  { id: 'deep_wind', label: '深風', description: '深い呼吸を促す低い風音', plusOnly: true },
  { id: 'quiet_bowl', label: '静鈴', description: '空間を整える静かな倍音', plusOnly: true },
];

export function resolveEffectiveCurtainTexture(
  selected: CurtainTextureId,
  isPlus: boolean,
): CurtainTextureId {
  if (!isPlus) {
    return 'washi';
  }
  return CURTAIN_TEXTURE_OPTIONS.some((opt) => opt.id === selected) ? selected : 'washi';
}

export function resolveEffectiveAmbientSound(
  selected: AmbientSoundId,
  isPlus: boolean,
): AmbientSoundId {
  if (!isPlus) {
    return 'none';
  }
  return AMBIENT_SOUND_OPTIONS.some((opt) => opt.id === selected) ? selected : 'none';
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

/**
 * Returns live tactile feedback text while dragging the curtain veil.
 */
export function getCurtainDragHint(
  progress: number,
  velocityPxPerMs: number,
  isLoweringGesture: boolean,
): string {
  const willCommit = shouldCommitCurtainToggle(progress, velocityPxPerMs, isLoweringGesture);
  if (isLoweringGesture) {
    return willCommit ? '手を離すと帳が下ります' : 'さらに下へ引く…';
  }
  return willCommit ? '手を離すと帳が上がります' : 'さらに上へ押し上げる…';
}
