import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ApiRequestError,
  createAuthSession,
  createBillingCheckout,
  createBillingPortal,
  createFollowing,
  deleteAccount,
  deleteFollowing,
  fetchMyStatus,
  fetchPublicStatus,
  fetchQuota,
  refreshAuthSession,
  requestMagicLink,
  rotateShareLink,
  setUnauthorizedRefreshHandler,
  streamTobariFilter,
  updateMyStatus,
} from '../src/api/client.ts';
import { setAuthAccessToken } from '../src/lib/deviceId.ts';
import type { SseFilterResultEvent, SseMetaEvent, SseReplyResultEvent } from '../src/api/types.ts';

test('fetchQuota attaches X-Tobari-Device-Id for guests and returns parsed quota', async () => {
  let capturedHeaders: HeadersInit | undefined;
  let capturedUrl = '';

  const mockFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedHeaders = init?.headers;
    return new Response(
      JSON.stringify({
        tier: 'guest',
        daily_limit: 3,
        used_today: 1,
        remaining_today: 2,
        trial_hydrogen_remaining: 0,
        trial_refine_remaining: 0,
        fair_use_active: false,
        reset_at: '2026-11-25T15:00:00Z',
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  };

  const quota = await fetchQuota({
    baseUrl: 'https://api.example.test',
    deviceId: '11111111-2222-4333-8444-555555555555',
    fetchImpl: mockFetch,
  });

  assert.equal(capturedUrl, 'https://api.example.test/v1/tobari/quota');
  assert.deepEqual(capturedHeaders, {
    Accept: 'application/json',
    'X-Tobari-Device-Id': '11111111-2222-4333-8444-555555555555',
  });
  assert.equal(quota.remaining_today, 2);
});

test('streamTobariFilter builds FormData without empty text and parses two-stage SSE callbacks', async () => {
  let capturedBody: FormData | null = null;
  let capturedHeaders: Record<string, string> = {};

  const sseBody = [
    'event: meta\n',
    'data: {"request_id":"req_abc","tier":"guest","remaining_today":3,"trial_hydrogen_remaining":0,"fair_use_active":false}\n\n',
    'event: filter_result\n',
    'data: {"urgency":"high","urgency_label":"今すぐ確認","summary":"本日18時までに返信が必要です。","detected_relationship":"boss","comfort_note":"深呼吸して要点だけ見てみましょう。"}\n\n',
    'event: reply_result\n',
    'data: {"model_tier":"flash_lite","fallback":false,"replies":[{"style":"polite","label":"丁寧","text":"承知いたしました。18時までにお返事します。","note":"期限を明示します"},{"style":"soft","label":"やわらかめ","text":"確認しました！夕方までに返事しますね。","note":"柔らかいトーンです"},{"style":"hold","label":"まずは保留","text":"確認中です。後ほど改めてご連絡します。","note":"時間を確保します"}]}\n\n',
    'event: done\n',
    'data: {"status":"ok","zero_retention_verified":true}\n\n',
  ].join('');

  const mockFetch: typeof fetch = async (_input, init) => {
    capturedBody = init?.body as FormData;
    capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
    return new Response(sseBody, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  };

  const events: string[] = [];
  const captured: {
    meta: SseMetaEvent | null;
    filter: SseFilterResultEvent | null;
    reply: SseReplyResultEvent | null;
  } = {
    meta: null,
    filter: null,
    reply: null,
  };

  const sampleBlob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], {
    type: 'image/png',
  });

  await streamTobariFilter(
    {
      image: sampleBlob,
      imageName: 'chat.png',
      text: '   ',
      relationship: 'boss',
      stance: 'decline',
    },
    {
      onMeta: (ev) => {
        captured.meta = ev;
        events.push('meta');
      },
      onFilterResult: (ev) => {
        captured.filter = ev;
        events.push('filter_result');
      },
      onReplyResult: (ev) => {
        captured.reply = ev;
        events.push('reply_result');
      },
      onDone: () => {
        events.push('done');
      },
    },
    {
      baseUrl: 'https://api.example.test',
      deviceId: '11111111-2222-4333-8444-555555555555',
      fetchImpl: mockFetch,
    },
  );

  assert.equal(capturedHeaders['Content-Type'], undefined);
  assert.equal(capturedHeaders['X-Tobari-Device-Id'], '11111111-2222-4333-8444-555555555555');
  assert.ok(capturedBody);
  const body = capturedBody as FormData;
  assert.equal(body.has('text'), false);
  assert.equal(body.get('relationship'), 'boss');
  assert.equal(body.get('stance'), 'decline');
  assert.ok(body.get('image') instanceof Blob);

  assert.deepEqual(events, ['meta', 'filter_result', 'reply_result', 'done']);
  assert.equal(captured.meta?.request_id, 'req_abc');
  assert.equal(captured.filter?.urgency_label, '今すぐ確認');
  assert.equal(captured.reply?.replies.length, 3);
});

test('streamTobariFilter throws ApiRequestError on pre-stream 429 QUOTA_EXCEEDED JSON', async () => {
  const mockFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        code: 'QUOTA_EXCEEDED',
        message: '本日の無料濾過回数（3回）に達しました。',
      }),
      {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      },
    );

  await assert.rejects(
    () =>
      streamTobariFilter(
        {
          text: '明日空いていますか？',
          relationship: 'auto',
          stance: 'normal',
        },
        {},
        {
          baseUrl: 'https://api.example.test',
          deviceId: '11111111-2222-4333-8444-555555555555',
          fetchImpl: mockFetch,
        },
      ),
    (err: unknown) => {
      assert.ok(err instanceof ApiRequestError);
      assert.equal(err.status, 429);
      assert.equal(err.code, 'QUOTA_EXCEEDED');
      return true;
    },
  );
});

test('auth and musubi status client endpoints serialize and parse payloads properly', async () => {
  const calls: Array<{ url: string; method: string; auth?: string; body?: string }> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      url,
      method,
      auth: headers.Authorization,
      body: typeof init?.body === 'string' ? init.body : undefined,
    });

    if (url.endsWith('/v1/auth/magic-link')) {
      return new Response(null, { status: 202 });
    }
    if (url.endsWith('/v1/auth/session') || url.endsWith('/v1/auth/refresh')) {
      return new Response(
        JSON.stringify({
          access_token: 'jwt_1',
          refresh_token: 'rt_1',
          token_type: 'Bearer',
          expires_in: 900,
          user: {
            id: 'u_1',
            auth_provider: 'email',
            display_name: 'あおい',
            plan_tier: 'free',
            trial_hydrogen_remaining: 3,
            trial_refine_remaining: 3,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/v1/status/me') && (method === 'GET' || method === 'PUT')) {
      return new Response(
        JSON.stringify({
          curtain_state: 'lowered',
          battery_level: 2,
          preset_message_code: 'quiet_night',
          expected_return_at: null,
          share_slug: 'AbCdEfGhIjKlMnOpQrStUvWx',
          is_sharing_enabled: true,
          follower_count: 1,
          max_followers: 1,
          updated_at: '2026-11-25T10:00:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/v1/status/me/rotate-link')) {
      return new Response(
        JSON.stringify({
          share_slug: 'NewSlug1234567890AbCdEfGh',
          revoked_follower_count: 1,
          updated_at: '2026-11-25T10:05:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/v1/status/public/')) {
      return new Response(
        JSON.stringify({
          display_name: 'あおい',
          curtain_state: 'lowered',
          battery_level: 2,
          preset_message_code: 'quiet_night',
          expected_return_at: null,
          updated_at: '2026-11-25T10:00:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/v1/status/following') && method === 'POST') {
      return new Response(
        JSON.stringify({
          id: 'f_1',
          nickname: '友人',
          display_name: 'あおい',
          curtain_state: 'lowered',
          battery_level: 2,
          preset_message_code: 'quiet_night',
          expected_return_at: null,
          updated_at: '2026-11-25T10:00:00Z',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/v1/status/following/') && method === 'DELETE') {
      return new Response(null, { status: 204 });
    }
    if (url.endsWith('/v1/auth/me') && method === 'DELETE') {
      return new Response(null, { status: 204 });
    }

    return new Response(null, { status: 404 });
  };

  const opts = { baseUrl: 'https://api.example.test', accessToken: 'jwt_1', fetchImpl: mockFetch };
  await requestMagicLink({ email: 'user@example.com' }, opts);
  const sess = await createAuthSession({ provider: 'email', token: 'tok' }, opts);
  assert.equal(sess.user.id, 'u_1');
  const refreshed = await refreshAuthSession({ refresh_token: 'rt_1' }, opts);
  assert.equal(refreshed.access_token, 'jwt_1');

  const myStatus = await fetchMyStatus(opts);
  assert.equal(myStatus.share_slug, 'AbCdEfGhIjKlMnOpQrStUvWx');
  await updateMyStatus(
    {
      curtain_state: 'lowered',
      battery_level: 2,
      preset_message_code: 'quiet_night',
      is_sharing_enabled: true,
    },
    opts,
  );
  const rot = await rotateShareLink(opts);
  assert.equal(rot.revoked_follower_count, 1);

  const pub = await fetchPublicStatus('AbCdEfGhIjKlMnOpQrStUvWx', opts);
  assert.equal(pub.display_name, 'あおい');
  const created = await createFollowing(
    { share_slug: 'AbCdEfGhIjKlMnOpQrStUvWx', nickname: '友人' },
    opts,
  );
  assert.equal(created.id, 'f_1');
  await deleteFollowing('f_1', opts);
  await deleteAccount(opts);

  assert.equal(calls.length, 10);
  assert.equal(calls[3]?.auth, 'Bearer jwt_1');
  assert.equal(calls[6]?.auth, undefined);
});

test('fetchWithAutoRefresh retries once with refreshed token on 401', async () => {
  setAuthAccessToken('expired_jwt');
  let refreshCalled = 0;
  setUnauthorizedRefreshHandler(async () => {
    refreshCalled += 1;
    setAuthAccessToken('fresh_jwt');
    return 'fresh_jwt';
  });

  const seenAuthHeaders: Array<string | undefined> = [];
  const mockFetch: typeof fetch = async (_input, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    seenAuthHeaders.push(headers.Authorization);
    if (headers.Authorization === 'Bearer expired_jwt') {
      return new Response(JSON.stringify({ code: 'UNAUTHORIZED', message: 'expired' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        curtain_state: 'open',
        battery_level: 3,
        preset_message_code: 'available',
        expected_return_at: null,
        share_slug: 'AbCdEfGhIjKlMnOpQrStUvWx',
        is_sharing_enabled: false,
        follower_count: 0,
        max_followers: 1,
        updated_at: '2026-11-25T10:00:00Z',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const res = await fetchMyStatus({
      baseUrl: 'https://api.example.test',
      fetchImpl: mockFetch,
    });
    assert.equal(refreshCalled, 1);
    assert.deepEqual(seenAuthHeaders, ['Bearer expired_jwt', 'Bearer fresh_jwt']);
    assert.equal(res.curtain_state, 'open');
  } finally {
    setUnauthorizedRefreshHandler(null);
    setAuthAccessToken(null);
  }
});

test('createBillingCheckout and createBillingPortal serialize Bearer requests and parse URLs', async () => {
  const seen: Array<{ url: string; method: string; auth?: string; body?: string }> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    seen.push({
      url,
      method: init?.method ?? 'GET',
      auth: headers.Authorization,
      body: typeof init?.body === 'string' ? init.body : undefined,
    });

    if (url.endsWith('/v1/billing/checkout')) {
      return new Response(
        JSON.stringify({ checkout_url: 'https://checkout.stripe.com/c/pay/cs_123' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/v1/billing/portal')) {
      return new Response(
        JSON.stringify({ portal_url: 'https://billing.stripe.com/p/session/bps_123' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(null, { status: 404 });
  };

  const opts = { baseUrl: 'https://api.example.test', accessToken: 'jwt_plus', fetchImpl: mockFetch };
  const checkout = await createBillingCheckout(
    {
      plan_interval: 'yearly',
      success_url: 'https://tobari.app/musubi?billing=success',
      cancel_url: 'https://tobari.app/musubi?billing=canceled',
    },
    opts,
  );
  assert.equal(checkout.checkout_url, 'https://checkout.stripe.com/c/pay/cs_123');

  const portal = await createBillingPortal(
    { return_url: 'https://tobari.app/musubi?billing=portal_return' },
    opts,
  );
  assert.equal(portal.portal_url, 'https://billing.stripe.com/p/session/bps_123');

  assert.equal(seen.length, 2);
  assert.equal(seen[0]?.auth, 'Bearer jwt_plus');
  assert.match(seen[0]?.body ?? '', /"plan_interval":"yearly"/);
  assert.equal(seen[1]?.auth, 'Bearer jwt_plus');
});
