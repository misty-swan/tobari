const SHARE_SLUG_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function extractShareSlug(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed === '') {
    return null;
  }

  if (SHARE_SLUG_PATTERN.test(trimmed)) {
    return trimmed;
  }

  let candidatePath = trimmed;
  try {
    const parsed = new URL(trimmed);
    candidatePath = parsed.pathname;
  } catch {
    // Allow relative paths like `/share/<slug>` without origin.
  }

  const normalizedPath = candidatePath.replace(/\/+$/, '');
  const shareIndex = normalizedPath.lastIndexOf('/share/');
  if (shareIndex !== -1) {
    const slug = normalizedPath.slice(shareIndex + '/share/'.length).trim();
    if (SHARE_SLUG_PATTERN.test(slug)) {
      return slug;
    }
  }

  return null;
}

export function buildShareUrl(shareSlug: string, origin?: string): string {
  const resolvedOrigin =
    origin ?? (typeof window !== 'undefined' ? window.location.origin : 'https://tobari.app');
  const cleanOrigin = resolvedOrigin.replace(/\/+$/, '');
  return `${cleanOrigin}/share/${encodeURIComponent(shareSlug.trim())}`;
}

export function formatRelativeUpdatedLabel(
  isoString: string,
  nowMs: number = Date.now(),
): string {
  const targetMs = Date.parse(isoString);
  if (Number.isNaN(targetMs)) {
    return '更新時刻不明';
  }

  const diffSecs = Math.max(0, Math.floor((nowMs - targetMs) / 1000));
  if (diffSecs < 60) {
    return 'たった今更新';
  }
  const diffMins = Math.floor(diffSecs / 60);
  if (diffMins < 60) {
    return `${diffMins}分前に更新`;
  }
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) {
    return `${diffHours}時間前に更新`;
  }
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}日前に更新`;
}

export function formatOptionalReturnIsoLabel(isoString: string | null | undefined): string | null {
  if (!isoString) {
    return null;
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes} ごろ戻る目安`;
}

export function validateNickname(
  raw: string,
): { ok: true; value: string } | { ok: false; message: string } {
  const trimmed = raw.trim();
  const len = Array.from(trimmed).length;
  if (len === 0) {
    return { ok: false, message: '相手の呼び名（ニックネーム）を入力してください。' };
  }
  if (len > 30) {
    return { ok: false, message: '呼び名は 30 文字以内で入力してください。' };
  }
  return { ok: true, value: trimmed };
}

export function validateEmailInput(
  raw: string,
): { ok: true; value: string } | { ok: false; message: string } {
  const normalized = raw.trim().toLowerCase();
  if (normalized === '' || normalized.length > 254 || !EMAIL_PATTERN.test(normalized)) {
    return { ok: false, message: '有効なメールアドレスを入力してください。' };
  }
  if (normalized.includes('..')) {
    return { ok: false, message: '有効なメールアドレス形式で入力してください。' };
  }
  return { ok: true, value: normalized };
}
