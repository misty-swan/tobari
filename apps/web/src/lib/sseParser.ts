import type {
  SseDoneEvent,
  SseFilterResultEvent,
  SseMetaEvent,
  SseReplyResultEvent,
} from '../api/types.ts';

export const MAX_SSE_BUFFER_CHARS = 1_048_576;

export interface RawSseFrame {
  event: string;
  data: string;
}

export interface SseErrorEventPayload {
  code: string;
  message: string;
}

export type TobariSseEvent =
  | { event: 'meta'; data: SseMetaEvent }
  | { event: 'filter_result'; data: SseFilterResultEvent }
  | { event: 'reply_result'; data: SseReplyResultEvent }
  | { event: 'done'; data: SseDoneEvent }
  | { event: 'error'; data: SseErrorEventPayload };

export interface SseLineParser {
  push: (chunk: string) => void;
  flush: () => void;
}

/**
 * Incremental Server-Sent Events parser handling partial chunks, keep-alive comments,
 * CRLF/LF/CR line endings, and multi-line `data:` fields.
 */
export function createSseLineParser(onFrame: (frame: RawSseFrame) => void): SseLineParser {
  let buffer = '';
  let currentEvent = 'message';
  let dataLines: string[] = [];

  const dispatchFrame = () => {
    if (dataLines.length === 0) {
      currentEvent = 'message';
      return;
    }
    const payload = dataLines.join('\n');
    const eventName = currentEvent || 'message';
    currentEvent = 'message';
    dataLines = [];
    onFrame({ event: eventName, data: payload });
  };

  const processLine = (rawLine: string) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

    if (line === '') {
      dispatchFrame();
      return;
    }

    if (line.startsWith(':')) {
      return;
    }

    const colonIndex = line.indexOf(':');
    const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
    let value = colonIndex === -1 ? '' : line.slice(colonIndex + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }

    if (field === 'event') {
      currentEvent = value || 'message';
    } else if (field === 'data') {
      dataLines.push(value);
    }
  };

  const drainLines = (final: boolean) => {
    let cursor = 0;
    for (let i = 0; i < buffer.length; i += 1) {
      const ch = buffer[i];
      if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && i + 1 >= buffer.length && !final) {
          // Wait for the next chunk to know whether this CR is part of CRLF.
          break;
        }
        const line = buffer.slice(cursor, i);
        if (ch === '\r' && buffer[i + 1] === '\n') {
          i += 1;
        }
        cursor = i + 1;
        processLine(line);
      }
    }
    buffer = buffer.slice(cursor);

    if (final && buffer.length > 0) {
      processLine(buffer);
      buffer = '';
    }
  };

  return {
    push: (chunk: string) => {
      if (chunk.length === 0) {
        return;
      }
      if (buffer.length + chunk.length > MAX_SSE_BUFFER_CHARS) {
        buffer = '';
        throw new Error('SSE_BUFFER_LIMIT_EXCEEDED');
      }
      buffer += chunk;
      drainLines(false);
    },
    flush: () => {
      drainLines(true);
      dispatchFrame();
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse and validate a raw SSE frame into a typed Tobari SSE event.
 */
export function parseTobariSseFrame(frame: RawSseFrame): TobariSseEvent | null {
  if (!frame.data.trim()) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(frame.data);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) {
    return null;
  }

  switch (frame.event) {
    case 'meta': {
      if (
        typeof parsed.request_id === 'string' &&
        (parsed.tier === 'guest' || parsed.tier === 'free' || parsed.tier === 'plus') &&
        (parsed.remaining_today === null || typeof parsed.remaining_today === 'number') &&
        typeof parsed.trial_hydrogen_remaining === 'number' &&
        typeof parsed.fair_use_active === 'boolean'
      ) {
        return { event: 'meta', data: parsed as unknown as SseMetaEvent };
      }
      return null;
    }
    case 'filter_result': {
      if (
        (parsed.urgency === 'high' || parsed.urgency === 'medium' || parsed.urgency === 'low') &&
        typeof parsed.urgency_label === 'string' &&
        typeof parsed.summary === 'string' &&
        typeof parsed.detected_relationship === 'string' &&
        typeof parsed.comfort_note === 'string'
      ) {
        return { event: 'filter_result', data: parsed as unknown as SseFilterResultEvent };
      }
      return null;
    }
    case 'reply_result': {
      if (
        (parsed.model_tier === 'hydrogen' || parsed.model_tier === 'flash_lite') &&
        typeof parsed.fallback === 'boolean' &&
        Array.isArray(parsed.replies)
      ) {
        return { event: 'reply_result', data: parsed as unknown as SseReplyResultEvent };
      }
      return null;
    }
    case 'done': {
      if (parsed.status === 'ok' && typeof parsed.zero_retention_verified === 'boolean') {
        return { event: 'done', data: parsed as unknown as SseDoneEvent };
      }
      return null;
    }
    case 'error': {
      if (typeof parsed.code === 'string' && typeof parsed.message === 'string') {
        return {
          event: 'error',
          data: {
            code: parsed.code,
            message: parsed.message,
          },
        };
      }
      return null;
    }
    default:
      return null;
  }
}

/**
 * Consume a `fetch` `ReadableStream<Uint8Array>` as Tobari SSE events until completion or abort.
 */
export async function consumeTobariSseStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: TobariSseEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');

  const parser = createSseLineParser((frame) => {
    const typed = parseTobariSseFrame(frame);
    if (typed) {
      onEvent(typed);
    }
  });

  const handleAbort = () => {
    void reader.cancel().catch(() => {});
  };

  if (signal) {
    if (signal.aborted) {
      await reader.cancel().catch(() => {});
      throw new DOMException('The operation was aborted.', 'AbortError');
    }
    signal.addEventListener('abort', handleAbort, { once: true });
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      if (value && value.byteLength > 0) {
        parser.push(decoder.decode(value, { stream: true }));
      }
    }
    const trailing = decoder.decode();
    if (trailing) {
      parser.push(trailing);
    }
    parser.flush();
  } finally {
    if (signal) {
      signal.removeEventListener('abort', handleAbort);
    }
    reader.releaseLock();
  }
}
