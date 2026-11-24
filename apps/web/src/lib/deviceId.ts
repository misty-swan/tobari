export const DEVICE_ID_STORAGE_KEY = 'tobari:device-id';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let memoryDeviceId: string | null = null;
let memoryAccessToken: string | null = null;

function generateUuidV4(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isValidUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

/**
 * Resolve or lazily mint the anonymous device UUID (`X-Tobari-Device-Id`) for guest rate limiting.
 */
export function getOrCreateDeviceId(): string {
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (isValidUuid(stored)) {
        const normalized = stored.trim().toLowerCase();
        memoryDeviceId = normalized;
        return normalized;
      }
    } catch {
      // Ignore storage access errors in private browsing / sandboxed WebViews.
    }
  }

  if (isValidUuid(memoryDeviceId)) {
    return memoryDeviceId;
  }

  const nextId = generateUuidV4().toLowerCase();
  memoryDeviceId = nextId;

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, nextId);
    } catch {
      // Fall back to in-memory device UUID for the active session.
    }
  }

  return nextId;
}

/**
 * In-memory access token accessor reserved for authenticated sessions (Week 4).
 */
export function getAuthAccessToken(): string | null {
  return memoryAccessToken;
}

/**
 * Update the volatile in-memory access token (never persisted by guest flows).
 */
export function setAuthAccessToken(token: string | null): void {
  const trimmed = token?.trim() ?? '';
  memoryAccessToken = trimmed === '' ? null : trimmed;
}
