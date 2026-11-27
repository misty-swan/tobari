export const SHARE_TARGET_CACHE_NAME = 'tobari-share-target-ephemeral-v1';
export const SHARE_TARGET_IMAGE_KEY = '/__tobari_shared_image__';
export const SHARE_TARGET_META_KEY = '/__tobari_shared_meta__';
export const SHARE_TARGET_REDIRECT_URL = '/filter?shared=1';
export const SHARE_TARGET_MAX_AGE_MS = 5 * 60 * 1000;

const MAX_SHARED_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_SHARED_TEXT_CHARS = 4000;
const MAX_SHARED_FILENAME_CHARS = 120;
const MAX_SHARED_FUTURE_SKEW_MS = 60 * 1000;
const ACCEPTED_SHARED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export interface SharedTargetPayload {
  image: Blob | null;
  imageName: string | null;
  text: string | null;
}

function stripControlChars(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code <= 0x9f)) {
      out += ch;
    }
  }
  return out;
}

function sanitizeSharedFilename(raw: string | null | undefined): string {
  const cleaned = stripControlChars(raw ?? '')
    .trim()
    .slice(0, MAX_SHARED_FILENAME_CHARS)
    .trim();
  return cleaned !== '' ? cleaned : 'shared-screenshot.png';
}

function resolveAcceptedImageMime(file: File): string | null {
  const mime = file.type.trim().toLowerCase();
  if (mime !== '') {
    return ACCEPTED_SHARED_MIME_TYPES.has(mime) ? mime : null;
  }
  const name = file.name.trim().toLowerCase();
  if (name.endsWith('.png')) {
    return 'image/png';
  }
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  if (name.endsWith('.webp')) {
    return 'image/webp';
  }
  return null;
}

function isFreshTimestamp(
  raw: number | string | null | undefined,
  nowMs: number,
): boolean {
  if (raw === null || raw === undefined) {
    return true;
  }
  const ts = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(ts) || ts <= 0) {
    return false;
  }
  return nowMs - ts <= SHARE_TARGET_MAX_AGE_MS && ts - nowMs <= MAX_SHARED_FUTURE_SKEW_MS;
}

function isAcceptedImageFile(entry: FormDataEntryValue): entry is File {
  if (typeof File === 'undefined' || !(entry instanceof File)) {
    return false;
  }
  if (entry.size <= 0 || entry.size > MAX_SHARED_IMAGE_BYTES) {
    return false;
  }
  return resolveAcceptedImageMime(entry) !== null;
}

function buildRedirectUrl(requestUrl: string): string {
  try {
    return new URL(SHARE_TARGET_REDIRECT_URL, requestUrl || 'http://localhost').toString();
  } catch {
    return SHARE_TARGET_REDIRECT_URL;
  }
}

/**
 * Service Worker handler for Web Share Target POST (`/share-target`).
 * Stores shared screenshot/text into a short-lived ephemeral cache and responds with 303 See Other.
 */
export async function handleShareTargetPost(
  request: Request,
  cacheStorage: CacheStorage,
  nowMs: number = Date.now(),
): Promise<Response> {
  const redirectTarget = buildRedirectUrl(request.url);

  try {
    const formData = await request.formData();
    const cache = await cacheStorage.open(SHARE_TARGET_CACHE_NAME);

    // Clear any leftover entries before writing the new transient payload.
    await cache.delete(SHARE_TARGET_IMAGE_KEY);
    await cache.delete(SHARE_TARGET_META_KEY);

    let storedAny = false;
    const screenshotField = formData.get('screenshot');
    let imageFile: File | null = null;
    if (screenshotField && isAcceptedImageFile(screenshotField)) {
      imageFile = screenshotField;
    } else {
      for (const [, value] of formData.entries()) {
        if (isAcceptedImageFile(value)) {
          imageFile = value;
          break;
        }
      }
    }

    if (imageFile) {
      const contentType = resolveAcceptedImageMime(imageFile);
      if (contentType) {
        const encodedName = encodeURIComponent(sanitizeSharedFilename(imageFile.name));
        await cache.put(
          SHARE_TARGET_IMAGE_KEY,
          new Response(imageFile, {
            headers: {
              'Content-Type': contentType,
              'X-Tobari-Filename': encodedName,
              'X-Tobari-Created-At': String(nowMs),
            },
          }),
        );
        storedAny = true;
      }
    }

    const rawTitle = formData.get('title');
    const rawText = formData.get('text');
    const parts = [rawTitle, rawText]
      .filter((part): part is string => typeof part === 'string')
      .map((part) => part.trim())
      .filter((part) => part !== '');
    const combinedText = parts.join('\n').slice(0, MAX_SHARED_TEXT_CHARS).trim();

    if (combinedText !== '') {
      await cache.put(
        SHARE_TARGET_META_KEY,
        new Response(JSON.stringify({ text: combinedText, createdAtMs: nowMs }), {
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      storedAny = true;
    }

    if (!storedAny) {
      await cacheStorage.delete(SHARE_TARGET_CACHE_NAME).catch(() => false);
    }
  } catch {
    // Redirect cleanly to /filter even if malformed share data was received.
  }

  return Response.redirect(redirectTarget, 303);
}

/**
 * Explicitly purge the ephemeral Web Share Target cache (called on SW activation and non-share boot).
 */
export async function purgeSharedTargetCache(
  cacheStorage: CacheStorage | undefined = typeof caches !== 'undefined' ? caches : undefined,
): Promise<void> {
  if (!cacheStorage) {
    return;
  }
  try {
    const hasCache = await cacheStorage.has(SHARE_TARGET_CACHE_NAME);
    if (!hasCache) {
      return;
    }
    const cache = await cacheStorage.open(SHARE_TARGET_CACHE_NAME);
    await cache.delete(SHARE_TARGET_IMAGE_KEY).catch(() => false);
    await cache.delete(SHARE_TARGET_META_KEY).catch(() => false);
    await cacheStorage.delete(SHARE_TARGET_CACHE_NAME).catch(() => false);
  } catch {
    // Ignore cache cleanup errors when CacheStorage is unavailable.
  }
}

/**
 * Client-side consumer executed on mount when landing on `/filter?shared=1`.
 * Always purges all transient Cache Storage entries in a `finally` block (Zero-Retention).
 */
export async function consumeSharedTargetPayload(
  cacheStorage: CacheStorage | undefined = typeof caches !== 'undefined' ? caches : undefined,
  nowMs: number = Date.now(),
): Promise<SharedTargetPayload | null> {
  if (!cacheStorage) {
    return null;
  }

  let cache: Cache | null = null;
  let image: Blob | null = null;
  let imageName: string | null = null;
  let text: string | null = null;

  try {
    const hasCache = await cacheStorage.has(SHARE_TARGET_CACHE_NAME);
    if (!hasCache) {
      return null;
    }

    cache = await cacheStorage.open(SHARE_TARGET_CACHE_NAME);
    const [imageRes, metaRes] = await Promise.all([
      cache.match(SHARE_TARGET_IMAGE_KEY),
      cache.match(SHARE_TARGET_META_KEY),
    ]);

    if (imageRes) {
      const createdAtHeader = imageRes.headers.get('X-Tobari-Created-At');
      if (isFreshTimestamp(createdAtHeader, nowMs)) {
        const blob = await imageRes.blob();
        if (blob.size > 0) {
          image = blob;
          const encodedName = imageRes.headers.get('X-Tobari-Filename');
          if (encodedName) {
            try {
              imageName = sanitizeSharedFilename(decodeURIComponent(encodedName));
            } catch {
              imageName = 'shared-screenshot.png';
            }
          } else {
            imageName = 'shared-screenshot.png';
          }
        }
      }
    }

    if (metaRes) {
      const meta = (await metaRes.json()) as { text?: unknown; createdAtMs?: unknown };
      const timestampValid =
        typeof meta.createdAtMs === 'number'
          ? isFreshTimestamp(meta.createdAtMs, nowMs)
          : meta.createdAtMs === undefined;
      if (timestampValid && typeof meta.text === 'string' && meta.text.trim() !== '') {
        text = meta.text.trim().slice(0, MAX_SHARED_TEXT_CHARS);
      }
    }
  } catch {
    return null;
  } finally {
    if (cache) {
      await cache.delete(SHARE_TARGET_IMAGE_KEY).catch(() => false);
      await cache.delete(SHARE_TARGET_META_KEY).catch(() => false);
    }
    await cacheStorage.delete(SHARE_TARGET_CACHE_NAME).catch(() => false);
  }

  if (!image && !text) {
    return null;
  }

  return { image, imageName, text };
}
