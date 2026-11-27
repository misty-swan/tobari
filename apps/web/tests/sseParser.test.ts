import assert from 'node:assert/strict';
import test from 'node:test';

import {
  consumeTobariSseStream,
  createSseLineParser,
  MAX_SSE_BUFFER_CHARS,
  type RawSseFrame,
  type TobariSseEvent,
} from '../src/lib/sseParser.ts';

test('createSseLineParser handles split chunks, CRLF, keep-alive comments, and multiline data', () => {
  const frames: RawSseFrame[] = [];
  const parser = createSseLineParser((frame) => {
    frames.push(frame);
  });

  parser.push(': keep-alive\r\n\r\nevent: meta\r\n');
  parser.push('data: {"request_id":"req_1",');
  parser.push('"tier":"guest"}\r\n');
  parser.push('\r\n');
  parser.push('event: filter_result\n');
  parser.push('data: {"urgency":"low",\n');
  parser.push('data: "summary":"来週の予定確認"}\n\n');
  parser.flush();

  assert.equal(frames.length, 2);
  assert.deepEqual(frames[0], {
    event: 'meta',
    data: '{"request_id":"req_1","tier":"guest"}',
  });
  assert.deepEqual(frames[1], {
    event: 'filter_result',
    data: '{"urgency":"low",\n"summary":"来週の予定確認"}',
  });
});

test('consumeTobariSseStream decodes multibyte UTF-8 boundaries and preserves 2-stage event sequence', async () => {
  const fullStreamText = [
    ': keep-alive\n\n',
    'event: meta\n',
    'data: {"request_id":"req_123","tier":"guest","remaining_today":3,"trial_hydrogen_remaining":0,"fair_use_active":false}\n\n',
    'event: filter_result\n',
    'data: {"urgency":"medium","urgency_label":"今日中でOK","summary":"明日の資料確認のお願いです。","detected_relationship":"colleague","comfort_note":"急がなくて大丈夫です。ひと呼吸どうぞ。"}\n\n',
    'event: reply_result\n',
    'data: {"model_tier":"flash_lite","fallback":false,"replies":[{"style":"polite","label":"丁寧","text":"ご連絡ありがとうございます。","note":"簡潔に受け止めを伝えます"},{"style":"soft","label":"やわらかめ","text":"確認しますね！","note":"柔らかな表現です"},{"style":"hold","label":"まずは保留","text":"後ほどお返事します。","note":"時間を確保します"}]}\n\n',
    'event: done\n',
    'data: {"status":"ok","zero_retention_verified":true}\n\n',
  ].join('');

  const encoded = new TextEncoder().encode(fullStreamText);
  // Split at small arbitrary byte lengths (including inside multi-byte Japanese UTF-8 characters).
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let offset = 0;
      while (offset < encoded.byteLength) {
        const next = Math.min(offset + 7, encoded.byteLength);
        controller.enqueue(encoded.slice(offset, next));
        offset = next;
      }
      controller.close();
    },
  });

  const events: TobariSseEvent[] = [];
  await consumeTobariSseStream(stream, (ev) => {
    events.push(ev);
  });

  assert.deepEqual(
    events.map((e) => e.event),
    ['meta', 'filter_result', 'reply_result', 'done'],
  );
  assert.equal(events[1].event, 'filter_result');
  if (events[1].event === 'filter_result') {
    assert.equal(events[1].data.urgency_label, '今日中でOK');
    assert.equal(events[1].data.summary, '明日の資料確認のお願いです。');
  }
  assert.equal(events[3].event, 'done');
  if (events[3].event === 'done') {
    assert.equal(events[3].data.zero_retention_verified, true);
  }
});

test('consumeTobariSseStream parses mid-stream error events without failing stream read', async () => {
  const sseText = [
    'event: meta\n',
    'data: {"request_id":"req_err","tier":"guest","remaining_today":2,"trial_hydrogen_remaining":0,"fair_use_active":false}\n\n',
    'event: error\n',
    'data: {"code":"IMAGE_UNREADABLE","message":"文字が読み取りづらい画像でした。"}\n\n',
  ].join('');

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(sseText));
      controller.close();
    },
  });

  const events: TobariSseEvent[] = [];
  await consumeTobariSseStream(stream, (ev) => {
    events.push(ev);
  });

  assert.deepEqual(
    events.map((e) => e.event),
    ['meta', 'error'],
  );
  if (events[1].event === 'error') {
    assert.equal(events[1].data.code, 'IMAGE_UNREADABLE');
  }
});

test('createSseLineParser rejects unbounded lines exceeding MAX_SSE_BUFFER_CHARS', () => {
  const parser = createSseLineParser(() => {});
  const oversized = 'x'.repeat(MAX_SSE_BUFFER_CHARS + 1);
  assert.throws(() => parser.push(oversized), /SSE_BUFFER_LIMIT_EXCEEDED/);
});
