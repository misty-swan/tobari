import { getAuthAccessToken, getOrCreateDeviceId } from '../lib/deviceId.ts';
import {
  consumeTobariSseStream,
  type SseErrorEventPayload,
} from '../lib/sseParser.ts';
import type {
  ErrorResponse,
  FilterStance,
  HealthResponse,
  QuotaResponse,
  RefineRequest,
  RefineResponse,
  RelationshipInput,
  SseDoneEvent,
  SseFilterResultEvent,
  SseMetaEvent,
  SseReplyResultEvent,
} from './types.ts';

const DEFAULT_API_BASE_URL = 'http://localhost:8080';

const rawEnvBaseUrl =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_API_BASE_URL
    : undefined;

export const API_BASE_URL = (rawEnvBaseUrl ?? DEFAULT_API_BASE_URL).replace(/\/+$/, '');

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

export interface ApiClientOptions {
  baseUrl?: string;
  signal?: AbortSignal;
  deviceId?: string;
  accessToken?: string | null;
  fetchImpl?: typeof fetch;
}

export interface FilterStreamInput {
  image?: Blob | null;
  imageName?: string | null;
  text?: string | null;
  relationship: RelationshipInput;
  stance: FilterStance;
}

export interface FilterStreamCallbacks {
  onMeta?: (event: SseMetaEvent) => void;
  onFilterResult?: (event: SseFilterResultEvent) => void;
  onReplyResult?: (event: SseReplyResultEvent) => void;
  onDone?: (event: SseDoneEvent) => void;
  onStreamError?: (event: SseErrorEventPayload) => void;
}

function resolveFetch(options?: ApiClientOptions): typeof fetch {
  return options?.fetchImpl ?? globalThis.fetch;
}

function resolveBaseUrl(options?: ApiClientOptions): string {
  return (options?.baseUrl ?? API_BASE_URL).replace(/\/+$/, '');
}

function buildCallerHeaders(options?: ApiClientOptions): Record<string, string> {
  const token =
    options?.accessToken !== undefined ? options.accessToken : getAuthAccessToken();
  if (token && token.trim() !== '') {
    return {
      Authorization: `Bearer ${token.trim()}`,
    };
  }

  const deviceId = options?.deviceId ?? getOrCreateDeviceId();
  return {
    'X-Tobari-Device-Id': deviceId,
  };
}

async function parseErrorResponse(response: Response): Promise<ApiRequestError> {
  try {
    const body = (await response.json()) as Partial<ErrorResponse>;
    if (typeof body.code === 'string' && typeof body.message === 'string') {
      return new ApiRequestError(response.status, body.code, body.message);
    }
  } catch {
    // Fall back to status-based error when response body is not JSON.
  }

  return new ApiRequestError(
    response.status,
    `HTTP_${response.status}`,
    `通信エラーが発生しました（HTTP ${response.status}）。`,
  );
}

export async function fetchHealth(
  signalOrOptions?: AbortSignal | ApiClientOptions,
): Promise<HealthResponse> {
  const options: ApiClientOptions | undefined =
    signalOrOptions instanceof AbortSignal ? { signal: signalOrOptions } : signalOrOptions;
  const fetchFn = resolveFetch(options);
  const response = await fetchFn(`${resolveBaseUrl(options)}/healthz`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
    },
    signal: options?.signal,
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as HealthResponse;
}

export async function fetchQuota(options?: ApiClientOptions): Promise<QuotaResponse> {
  const fetchFn = resolveFetch(options);
  const response = await fetchFn(`${resolveBaseUrl(options)}/v1/tobari/quota`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      ...buildCallerHeaders(options),
    },
    signal: options?.signal,
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as QuotaResponse;
}

export async function streamTobariFilter(
  input: FilterStreamInput,
  callbacks: FilterStreamCallbacks,
  options?: ApiClientOptions,
): Promise<void> {
  const fetchFn = resolveFetch(options);
  const formData = new FormData();

  if (input.image) {
    if (typeof File !== 'undefined' && input.image instanceof File) {
      formData.append('image', input.image);
    } else {
      const filename = input.imageName?.trim() || 'clipboard.png';
      formData.append('image', input.image, filename);
    }
  }

  const trimmedText = input.text?.trim() ?? '';
  if (trimmedText !== '') {
    formData.append('text', trimmedText);
  }

  formData.append('relationship', input.relationship);
  formData.append('stance', input.stance);

  const response = await fetchFn(`${resolveBaseUrl(options)}/v1/tobari/filter`, {
    method: 'POST',
    headers: {
      Accept: 'text/event-stream',
      ...buildCallerHeaders(options),
    },
    body: formData,
    signal: options?.signal,
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (!response.body) {
    throw new ApiRequestError(
      502,
      'STREAM_UNAVAILABLE',
      '応答ストリームを開始できませんでした。',
    );
  }

  await consumeTobariSseStream(
    response.body,
    (event) => {
      switch (event.event) {
        case 'meta':
          callbacks.onMeta?.(event.data);
          break;
        case 'filter_result':
          callbacks.onFilterResult?.(event.data);
          break;
        case 'reply_result':
          callbacks.onReplyResult?.(event.data);
          break;
        case 'done':
          callbacks.onDone?.(event.data);
          break;
        case 'error':
          callbacks.onStreamError?.(event.data);
          break;
      }
    },
    options?.signal,
  );
}

export async function refineTobariReply(
  payload: RefineRequest,
  options?: ApiClientOptions,
): Promise<RefineResponse> {
  const fetchFn = resolveFetch(options);
  const response = await fetchFn(`${resolveBaseUrl(options)}/v1/tobari/refine`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...buildCallerHeaders(options),
    },
    body: JSON.stringify(payload),
    signal: options?.signal,
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as RefineResponse;
}
