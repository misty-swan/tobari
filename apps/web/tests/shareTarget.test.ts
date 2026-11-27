import assert from 'node:assert/strict';
import test from 'node:test';

import {
  consumeSharedTargetPayload,
  handleShareTargetPost,
  purgeSharedTargetCache,
  SHARE_TARGET_CACHE_NAME,
  SHARE_TARGET_IMAGE_KEY,
  SHARE_TARGET_MAX_AGE_MS,
  SHARE_TARGET_META_KEY,
} from '../src/lib/shareTarget.ts';

class MemoryCache implements Cache {
  private readonly store = new Map<string, Response>();

  private keyOf(req: RequestInfo | URL): string {
    if (typeof req === 'string') {
      return req;
    }
    if (req instanceof URL) {
      return req.pathname;
    }
    return new URL(req.url, 'http://localhost').pathname;
  }

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    const res = this.store.get(this.keyOf(request));
    return res ? res.clone() : undefined;
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    this.store.set(this.keyOf(request), response);
  }

  async delete(request: RequestInfo | URL): Promise<boolean> {
    return this.store.delete(this.keyOf(request));
  }

  size(): number {
    return this.store.size;
  }

  async add(): Promise<void> {}
  async addAll(): Promise<void> {}
  async keys(): Promise<readonly Request[]> {
    return [];
  }
  async matchAll(): Promise<readonly Response[]> {
    return [];
  }
}

class MemoryCacheStorage implements CacheStorage {
  readonly caches = new Map<string, MemoryCache>();

  async open(cacheName: string): Promise<Cache> {
    let cache = this.caches.get(cacheName);
    if (!cache) {
      cache = new MemoryCache();
      this.caches.set(cacheName, cache);
    }
    return cache;
  }

  async has(cacheName: string): Promise<boolean> {
    return this.caches.has(cacheName);
  }

  async delete(cacheName: string): Promise<boolean> {
    return this.caches.delete(cacheName);
  }

  async keys(): Promise<string[]> {
    return Array.from(this.caches.keys());
  }

  async match(): Promise<Response | undefined> {
    return undefined;
  }
}

test('handleShareTargetPost redirects with 303 and consumeSharedTargetPayload purges Cache Storage', async () => {
  const cacheStorage = new MemoryCacheStorage();
  const form = new FormData();
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  form.append(
    'screenshot',
    new File([pngBytes], 'スクリーンショット.png', { type: 'image/png' }),
  );
  form.append('text', '明日の会議の件でご連絡です。');

  const req = new Request('https://tobari.app/share-target', {
    method: 'POST',
    body: form,
  });

  const redirectRes = await handleShareTargetPost(req, cacheStorage);
  assert.equal(redirectRes.status, 303);
  assert.equal(redirectRes.headers.get('location'), 'https://tobari.app/filter?shared=1');
  assert.equal(await cacheStorage.has(SHARE_TARGET_CACHE_NAME), true);

  const cacheBefore = cacheStorage.caches.get(SHARE_TARGET_CACHE_NAME)!;
  assert.ok(await cacheBefore.match(SHARE_TARGET_IMAGE_KEY));
  assert.ok(await cacheBefore.match(SHARE_TARGET_META_KEY));

  const payload = await consumeSharedTargetPayload(cacheStorage);
  assert.ok(payload);
  assert.equal(payload.imageName, 'スクリーンショット.png');
  assert.equal(payload.text, '明日の会議の件でご連絡です。');
  assert.ok(payload.image);
  assert.equal(payload.image.size, pngBytes.byteLength);

  // Zero-Retention verification: ephemeral cache and entries are completely purged!
  assert.equal(await cacheStorage.has(SHARE_TARGET_CACHE_NAME), false);
  assert.equal(cacheBefore.size(), 0);
  assert.equal(await consumeSharedTargetPayload(cacheStorage), null);
});

test('handleShareTargetPost ignores unsupported MIME types while still returning 303', async () => {
  const cacheStorage = new MemoryCacheStorage();
  const form = new FormData();
  form.append(
    'screenshot',
    new File([new Uint8Array([1, 2, 3])], 'evil.exe', { type: 'application/octet-stream' }),
  );

  const req = new Request('https://tobari.app/share-target', {
    method: 'POST',
    body: form,
  });
  const redirectRes = await handleShareTargetPost(req, cacheStorage);
  assert.equal(redirectRes.status, 303);

  const payload = await consumeSharedTargetPayload(cacheStorage);
  assert.equal(payload, null);
  assert.equal(await cacheStorage.has(SHARE_TARGET_CACHE_NAME), false);
});

test('consumeSharedTargetPayload expires stale share payloads and sanitizes filenames', async () => {
  const cacheStorage = new MemoryCacheStorage();
  const createdAt = 1_700_000_000_000;
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  // 1. Expired payload is rejected and cache is purged.
  const expiredForm = new FormData();
  expiredForm.append(
    'screenshot',
    new File([pngBytes], 'expired.png', { type: 'image/png' }),
  );
  expiredForm.append('text', '期限切れの共有テキスト');
  await handleShareTargetPost(
    new Request('https://tobari.app/share-target', { method: 'POST', body: expiredForm }),
    cacheStorage,
    createdAt,
  );
  const expiredPayload = await consumeSharedTargetPayload(
    cacheStorage,
    createdAt + SHARE_TARGET_MAX_AGE_MS + 1,
  );
  assert.equal(expiredPayload, null);
  assert.equal(await cacheStorage.has(SHARE_TARGET_CACHE_NAME), false);

  // 2. Long/control-character filename is stripped and capped at 120 characters, and purgeSharedTargetCache clears leftovers.
  const rawName = `shot\u0000\u0007_${'a'.repeat(160)}.png`;
  const dirtyForm = new FormData();
  dirtyForm.append(
    'screenshot',
    new File([pngBytes], rawName, { type: 'image/png' }),
  );
  await handleShareTargetPost(
    new Request('https://tobari.app/share-target', { method: 'POST', body: dirtyForm }),
    cacheStorage,
    createdAt,
  );
  const validPayload = await consumeSharedTargetPayload(cacheStorage, createdAt + 1000);
  assert.ok(validPayload);
  assert.ok(validPayload.imageName);
  assert.equal(validPayload.imageName.includes('\u0000'), false);
  assert.equal(validPayload.imageName.includes('\u0007'), false);
  assert.ok(validPayload.imageName.length <= 120);

  // Explicit purge cleans up unconsumed cache entries.
  await handleShareTargetPost(
    new Request('https://tobari.app/share-target', { method: 'POST', body: dirtyForm }),
    cacheStorage,
    createdAt,
  );
  assert.equal(await cacheStorage.has(SHARE_TARGET_CACHE_NAME), true);
  await purgeSharedTargetCache(cacheStorage);
  assert.equal(await cacheStorage.has(SHARE_TARGET_CACHE_NAME), false);
});
