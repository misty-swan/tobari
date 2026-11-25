export type OitomaMode = 'quiet_reminder' | 'call_simulation';
export type OitomaTimingPreset = '5m' | '15m' | '30m' | 'custom_time';

export interface OitomaTimingOption {
  id: OitomaTimingPreset;
  label: string;
  sublabel: string;
}

export const OITOMA_TIMING_OPTIONS: readonly OitomaTimingOption[] = [
  { id: '5m', label: '5分後', sublabel: 'すぐ席を外す' },
  { id: '15m', label: '15分後', sublabel: '一区切りつける' },
  { id: '30m', label: '30分後', sublabel: '様子を見て抜ける' },
  { id: 'custom_time', label: '時刻指定', sublabel: '決めた時刻に' },
];

export const QUIET_REMINDER_LABELS: readonly string[] = [
  '打ち合わせのリマインド',
  '次の予定の確認',
  '家族との連絡予定',
  '少し席を外す時間',
];

export const CALL_SIMULATION_LABELS: readonly string[] = [
  '家族からの連絡確認',
  '仕事・急ぎではない確認',
  '次の予定の連絡',
];

export const MAX_CUSTOM_OITOMA_LABELS = 8;
export const MAX_CUSTOM_OITOMA_LABEL_CHARS = 24;

export function getDefaultLabelsForMode(mode: OitomaMode): readonly string[] {
  return mode === 'call_simulation' ? CALL_SIMULATION_LABELS : QUIET_REMINDER_LABELS;
}

export function defaultCustomTimeInput(nowMs: number = Date.now()): string {
  const target = new Date(nowMs + 15 * 60 * 1000);
  const hh = String(target.getHours()).padStart(2, '0');
  const mm = String(target.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function computeOitomaTargetMs(
  preset: OitomaTimingPreset,
  customTimeHHMM: string,
  nowMs: number = Date.now(),
): number | null {
  switch (preset) {
    case '5m':
      return nowMs + 5 * 60 * 1000;
    case '15m':
      return nowMs + 15 * 60 * 1000;
    case '30m':
      return nowMs + 30 * 60 * 1000;
    case 'custom_time': {
      const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(customTimeHHMM.trim());
      if (!match) {
        return null;
      }
      const hours = Number(match[1]);
      const minutes = Number(match[2]);
      const target = new Date(nowMs);
      target.setHours(hours, minutes, 0, 0);
      if (target.getTime() <= nowMs) {
        target.setDate(target.getDate() + 1);
      }
      return target.getTime();
    }
  }
}

export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatTargetClock(targetMs: number): string {
  const date = new Date(targetMs);
  if (Number.isNaN(date.getTime())) {
    return '--:--';
  }
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function sanitizeCustomLabel(
  raw: string,
): { ok: true; value: string } | { ok: false; message: string } {
  const trimmed = raw.trim();
  const count = Array.from(trimmed).length;
  if (count === 0) {
    return { ok: false, message: '表示ラベルを入力してください。' };
  }
  if (count > MAX_CUSTOM_OITOMA_LABEL_CHARS) {
    return {
      ok: false,
      message: `ラベルは ${MAX_CUSTOM_OITOMA_LABEL_CHARS} 文字以内で入力してください。`,
    };
  }
  return { ok: true, value: trimmed };
}

export function upsertCustomLabels(existing: readonly string[], label: string): string[] {
  const filtered = existing.filter((item) => item !== label);
  return [label, ...filtered].slice(0, MAX_CUSTOM_OITOMA_LABELS);
}
