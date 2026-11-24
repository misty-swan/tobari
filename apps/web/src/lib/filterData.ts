import type {
  DetectedRelationship,
  FilterStance,
  RefineAdjustment,
  RelationshipInput,
  UrgencyLevel,
} from '../api/types.ts';

export const MAX_FILTER_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_FILTER_TEXT_CHARS = 4000;

export const ACCEPTED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const ACCEPTED_IMAGE_EXTENSIONS = /\.(png|jpe?g|webp)$/i;

export interface RelationshipChipOption {
  id: RelationshipInput;
  label: string;
}

export const RELATIONSHIP_CHIPS: readonly RelationshipChipOption[] = [
  { id: 'auto', label: '自動判定' },
  { id: 'boss', label: '上司' },
  { id: 'colleague', label: '同僚' },
  { id: 'client', label: '取引先' },
  { id: 'friend', label: '友人' },
  { id: 'family', label: '家族' },
  { id: 'acquaintance', label: '知人' },
];

export const DETECTED_RELATIONSHIP_LABELS: Record<DetectedRelationship, string> = {
  boss: '上司',
  colleague: '同僚',
  client: '取引先',
  friend: '友人',
  family: '家族',
  acquaintance: '知人',
  unknown: '相手未特定',
};

export interface StanceOption {
  id: FilterStance;
  label: string;
}

export const STANCE_OPTIONS: readonly StanceOption[] = [
  { id: 'normal', label: '通常' },
  { id: 'decline', label: 'やんわり断る' },
  { id: 'hold', label: '少し時間を置く' },
];

export interface RefinementChipOption {
  id: RefineAdjustment;
  label: string;
}

export const REFINEMENT_CHIPS: readonly RefinementChipOption[] = [
  { id: 'shorter', label: 'もっと短く' },
  { id: 'softer_decline', label: 'やんわり断る' },
  { id: 'more_polite', label: 'さらに丁寧に' },
  { id: 'no_emoji', label: '絵文字なし' },
  { id: 'buy_more_time', label: 'もう少し時間を置く' },
];

export const URGENCY_BADGE_CLASSES: Record<UrgencyLevel, string> = {
  high: 'border-tobari-urgency-high text-tobari-urgency-high',
  medium: 'border-tobari-urgency-medium text-tobari-urgency-medium',
  low: 'border-tobari-urgency-low text-tobari-urgency-low',
};

export function validateFilterImage(
  file: Blob,
  fileName?: string | null,
): { ok: true } | { ok: false; message: string } {
  if (file.size <= 0) {
    return {
      ok: false,
      message: '空の画像ファイルは読み込めませんでした。別の画像をお選びください。',
    };
  }

  if (file.size > MAX_FILTER_IMAGE_BYTES) {
    return {
      ok: false,
      message: '画像サイズが上限（10MB）を超えています。',
    };
  }

  const mime = file.type.trim().toLowerCase();
  if (mime !== '') {
    if (!ACCEPTED_IMAGE_MIME_TYPES.has(mime)) {
      return {
        ok: false,
        message: 'PNG / JPEG / WebP 形式のスクリーンショットをご利用ください。',
      };
    }
    return { ok: true };
  }

  const name = fileName?.trim() ?? '';
  if (name !== '' && !ACCEPTED_IMAGE_EXTENSIONS.test(name)) {
    return {
      ok: false,
      message: 'PNG / JPEG / WebP 形式の画像ファイルをお選びください。',
    };
  }

  return { ok: true };
}

export function formatJstResetTime(resetAtIso: string | null | undefined): string {
  if (!resetAtIso) {
    return '明日 0:00（JST）';
  }
  const parsed = new Date(resetAtIso);
  if (Number.isNaN(parsed.getTime())) {
    return '明日 0:00（JST）';
  }
  const jstMs = parsed.getTime() + 9 * 60 * 60 * 1000;
  const jstDate = new Date(jstMs);
  const month = jstDate.getUTCMonth() + 1;
  const day = jstDate.getUTCDate();
  const hours = String(jstDate.getUTCHours()).padStart(2, '0');
  const minutes = String(jstDate.getUTCMinutes()).padStart(2, '0');
  return `${month}/${day} ${hours}:${minutes}（JST）`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to textarea selection fallback.
    }
  }

  if (typeof document === 'undefined') {
    return false;
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
