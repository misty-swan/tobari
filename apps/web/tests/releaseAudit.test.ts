import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  getMissingLegalMetaKeys,
  resolveLegalMeta,
} from '../src/pages/legal/legalData.ts';
import { useFilterStore } from '../src/stores/filterStore.ts';

test('resolveLegalMeta falls back to placeholders and overrides cleanly with env vars', () => {
  const defaulted = resolveLegalMeta({});
  assert.deepEqual(getMissingLegalMetaKeys(defaulted), [
    'operatorName',
    'representativeName',
    'address',
    'phone',
    'contactEmail',
  ]);

  const configured = resolveLegalMeta({
    VITE_LEGAL_EFFECTIVE_DATE: '2026年12月1日',
    VITE_LEGAL_OPERATOR_NAME: '帳運営事務局',
    VITE_LEGAL_REPRESENTATIVE_NAME: '山田 太郎',
    VITE_LEGAL_ADDRESS: '東京都渋谷区1-1-1',
    VITE_LEGAL_PHONE: '03-0000-0000',
    VITE_LEGAL_CONTACT_EMAIL: 'support@tobari.app',
  });
  assert.equal(configured.effectiveDate, '2026年12月1日');
  assert.equal(configured.operatorName, '帳運営事務局');
  assert.equal(configured.contactEmail, 'support@tobari.app');
  assert.deepEqual(getMissingLegalMetaKeys(configured), []);
});

test('useFilterStore immediately revokes Object URLs on replace, completion, and reset', () => {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;

  const created: string[] = [];
  const revoked: string[] = [];
  let seq = 0;

  URL.createObjectURL = () => {
    seq += 1;
    const url = `blob:tobari-test/${seq}`;
    created.push(url);
    return url;
  };
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url);
  };

  try {
    const store = useFilterStore.getState();
    store.resetVolatileSession();

    const blob1 = new Blob(['img1'], { type: 'image/png' });
    const blob2 = new Blob(['img2'], { type: 'image/jpeg' });

    store.setImage(blob1, 'one.png');
    assert.equal(useFilterStore.getState().imagePreviewUrl, 'blob:tobari-test/1');

    // Replacing an image revokes the previous ObjectURL immediately.
    store.setImage(blob2, 'two.jpg');
    assert.deepEqual(revoked, ['blob:tobari-test/1']);
    assert.equal(useFilterStore.getState().imagePreviewUrl, 'blob:tobari-test/2');

    // Completing a filter run revokes and clears image state immediately.
    store.completeFilterRun();
    assert.deepEqual(revoked, ['blob:tobari-test/1', 'blob:tobari-test/2']);
    assert.equal(useFilterStore.getState().imagePreviewUrl, null);
    assert.equal(useFilterStore.getState().imageFile, null);

    // Explicit revokeImageOnly and resetVolatileSession also clean up any active ObjectURL.
    store.setImage(blob1, 'three.png');
    store.revokeImageOnly();
    assert.deepEqual(revoked, [
      'blob:tobari-test/1',
      'blob:tobari-test/2',
      'blob:tobari-test/3',
    ]);

    store.setImage(blob2, 'four.jpg');
    store.resetVolatileSession();
    assert.deepEqual(created.length, 4);
    assert.deepEqual(revoked, [
      'blob:tobari-test/1',
      'blob:tobari-test/2',
      'blob:tobari-test/3',
      'blob:tobari-test/4',
    ]);
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    useFilterStore.getState().resetVolatileSession();
  }
});

test('Cloudflare Pages _headers and robots.txt enforce security and share-link privacy', () => {
  const publicDir = path.resolve(import.meta.dirname, '../public');
  const headersContent = fs.readFileSync(path.join(publicDir, '_headers'), 'utf8');
  const robotsContent = fs.readFileSync(path.join(publicDir, 'robots.txt'), 'utf8');

  assert.match(headersContent, /X-Content-Type-Options:\s*nosniff/);
  assert.match(headersContent, /X-Frame-Options:\s*DENY/);
  assert.match(headersContent, /Referrer-Policy:\s*no-referrer/);
  assert.match(
    headersContent,
    /Cross-Origin-Opener-Policy:\s*same-origin-allow-popups/,
  );
  assert.match(headersContent, /Content-Security-Policy:/);
  assert.match(headersContent, /frame-src 'none'/);
  assert.match(headersContent, /upgrade-insecure-requests/);
  assert.doesNotMatch(headersContent, /http:\/\/localhost:\*/);
  assert.match(headersContent, /\/sw\.js[\s\S]*no-store/);
  assert.match(headersContent, /\/share\/\*[\s\S]*X-Robots-Tag:\s*noindex,\s*nofollow/);
  assert.match(
    headersContent,
    /\/auth\/\*[\s\S]*X-Robots-Tag:\s*noindex,\s*nofollow[\s\S]*Cache-Control:\s*no-store/,
  );

  assert.match(robotsContent, /Disallow:\s*\/share\//);
  assert.match(robotsContent, /Disallow:\s*\/auth\//);
});
