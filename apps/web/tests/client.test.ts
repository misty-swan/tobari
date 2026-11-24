import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ApiRequestError,
  fetchQuota,
  streamTobariFilter,
} from '../src/api/client.ts';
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
