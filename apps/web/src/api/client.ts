import { getAuthAccessToken, getOrCreateDeviceId } from '../lib/deviceId.ts';
import {
  consumeTobariSseStream,
  type SseErrorEventPayload,
} from '../lib/sseParser.ts';
import type {
  AuthSessionRequest,
  AuthSessionResponse,
  BillingPortalRequest,
  BillingPortalResponse,
  CheckoutRequest,
  CheckoutResponse,
  CreateFollowingRequest,
  ErrorResponse,
  FilterStance,
  FollowingListResponse,
  FollowingStatusItem,
  HealthResponse,
  MagicLinkRequest,
  MyStatusResponse,
  PublicStatusResponse,
  QuotaResponse,
  RefineRequest,
  RefineResponse,
  RefreshTokenRequest,
  RelationshipInput,
  RotateLinkResponse,
  SseDoneEvent,
  SseFilterResultEvent,
  SseMetaEvent,
  SseReplyResultEvent,
  TobariStatusPayload,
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

type RefreshTokenCallback = () => Promise<string | null>;

let unauthorizedRefreshHandler: RefreshTokenCallback | null = null;

export function setUnauthorizedRefreshHandler(handler: RefreshTokenCallback | null): void {
  unauthorizedRefreshHandler = handler;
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

function buildBearerHeaders(options?: ApiClientOptions): Record<string, string> {
  const token =
    options?.accessToken !== undefined ? options.accessToken : getAuthAccessToken();
  if (!token || token.trim() === '') {
    return {};
  }
  return {
    Authorization: `Bearer ${token.trim()}`,
  };
}

async function fetchWithAutoRefresh(
  url: string,
  buildInit: (overrideToken?: string) => RequestInit,
  options?: ApiClientOptions,
): Promise<Response> {
  const fetchFn = resolveFetch(options);
  let response = await fetchFn(url, buildInit());

  if (
    response.status === 401 &&
    options?.accessToken === undefined &&
    unauthorizedRefreshHandler !== null
  ) {
    const nextToken = await unauthorizedRefreshHandler();
    if (nextToken && nextToken.trim() !== '') {
      response = await fetchFn(url, buildInit(nextToken.trim()));
    }
  }

  return response;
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
  const response = await fetchWithAutoRefresh(
    `${resolveBaseUrl(options)}/v1/tobari/quota`,
    (overrideToken) => ({
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : buildCallerHeaders(options)),
      },
      signal: options?.signal,
    }),
    options,
  );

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
  const buildFormData = (): FormData => {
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
    return formData;
  };

  const response = await fetchWithAutoRefresh(
    `${resolveBaseUrl(options)}/v1/tobari/filter`,
    (overrideToken) => ({
      method: 'POST',
      headers: {
        Accept: 'text/event-stream',
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : buildCallerHeaders(options)),
      },
      body: buildFormData(),
      signal: options?.signal,
    }),
    options,
  );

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
  const response = await fetchWithAutoRefresh(
    `${resolveBaseUrl(options)}/v1/tobari/refine`,
    (overrideToken) => ({
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : buildCallerHeaders(options)),
      },
      body: JSON.stringify(payload),
      signal: options?.signal,
    }),
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as RefineResponse;
}

export async function requestMagicLink(
  payload: MagicLinkRequest,
  options?: ApiClientOptions,
): Promise<void> {
  const fetchFn = resolveFetch(options);
  const response = await fetchFn(`${resolveBaseUrl(options)}/v1/auth/magic-link`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: options?.signal,
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
}

export async function createAuthSession(
  payload: AuthSessionRequest,
  options?: ApiClientOptions,
): Promise<AuthSessionResponse> {
  const fetchFn = resolveFetch(options);
  const response = await fetchFn(`${resolveBaseUrl(options)}/v1/auth/session`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: options?.signal,
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as AuthSessionResponse;
}

export async function refreshAuthSession(
  payload: RefreshTokenRequest,
  options?: ApiClientOptions,
): Promise<AuthSessionResponse> {
  const fetchFn = resolveFetch(options);
  const response = await fetchFn(`${resolveBaseUrl(options)}/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: options?.signal,
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as AuthSessionResponse;
}

export async function logoutAuthSession(
  payload: RefreshTokenRequest,
  options?: ApiClientOptions,
): Promise<void> {
  const response = await fetchWithAutoRefresh(
    `${resolveBaseUrl(options)}/v1/auth/logout`,
    (overrideToken) => ({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : buildBearerHeaders(options)),
      },
      body: JSON.stringify(payload),
      signal: options?.signal,
    }),
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
}

export async function deleteAccount(options?: ApiClientOptions): Promise<void> {
  const response = await fetchWithAutoRefresh(
    `${resolveBaseUrl(options)}/v1/auth/me`,
    (overrideToken) => ({
      method: 'DELETE',
      headers: {
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : buildBearerHeaders(options)),
      },
      signal: options?.signal,
    }),
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
}

export async function fetchMyStatus(options?: ApiClientOptions): Promise<MyStatusResponse> {
  const response = await fetchWithAutoRefresh(
    `${resolveBaseUrl(options)}/v1/status/me`,
    (overrideToken) => ({
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : buildBearerHeaders(options)),
      },
      signal: options?.signal,
    }),
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as MyStatusResponse;
}

export async function updateMyStatus(
  payload: TobariStatusPayload,
  options?: ApiClientOptions,
): Promise<MyStatusResponse> {
  const response = await fetchWithAutoRefresh(
    `${resolveBaseUrl(options)}/v1/status/me`,
    (overrideToken) => ({
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : buildBearerHeaders(options)),
      },
      body: JSON.stringify(payload),
      signal: options?.signal,
    }),
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as MyStatusResponse;
}

export async function rotateShareLink(
  options?: ApiClientOptions,
): Promise<RotateLinkResponse> {
  const response = await fetchWithAutoRefresh(
    `${resolveBaseUrl(options)}/v1/status/me/rotate-link`,
    (overrideToken) => ({
      method: 'POST',
      headers: {
        Accept: 'application/json',
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : buildBearerHeaders(options)),
      },
      signal: options?.signal,
    }),
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as RotateLinkResponse;
}

export async function fetchPublicStatus(
  shareSlug: string,
  options?: ApiClientOptions,
): Promise<PublicStatusResponse> {
  const fetchFn = resolveFetch(options);
  const encodedSlug = encodeURIComponent(shareSlug.trim());
  const response = await fetchFn(
    `${resolveBaseUrl(options)}/v1/status/public/${encodedSlug}`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      signal: options?.signal,
    },
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as PublicStatusResponse;
}

export async function fetchFollowingList(
  options?: ApiClientOptions,
): Promise<FollowingListResponse> {
  const response = await fetchWithAutoRefresh(
    `${resolveBaseUrl(options)}/v1/status/following`,
    (overrideToken) => ({
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : buildBearerHeaders(options)),
      },
      signal: options?.signal,
    }),
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as FollowingListResponse;
}

export async function createFollowing(
  payload: CreateFollowingRequest,
  options?: ApiClientOptions,
): Promise<FollowingStatusItem> {
  const response = await fetchWithAutoRefresh(
    `${resolveBaseUrl(options)}/v1/status/following`,
    (overrideToken) => ({
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : buildBearerHeaders(options)),
      },
      body: JSON.stringify(payload),
      signal: options?.signal,
    }),
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as FollowingStatusItem;
}

export async function deleteFollowing(
  id: string,
  options?: ApiClientOptions,
): Promise<void> {
  const encodedId = encodeURIComponent(id.trim());
  const response = await fetchWithAutoRefresh(
    `${resolveBaseUrl(options)}/v1/status/following/${encodedId}`,
    (overrideToken) => ({
      method: 'DELETE',
      headers: {
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : buildBearerHeaders(options)),
      },
      signal: options?.signal,
    }),
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
}

export async function createBillingCheckout(
  payload: CheckoutRequest,
  options?: ApiClientOptions,
): Promise<CheckoutResponse> {
  const response = await fetchWithAutoRefresh(
    `${resolveBaseUrl(options)}/v1/billing/checkout`,
    (overrideToken) => ({
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : buildBearerHeaders(options)),
      },
      body: JSON.stringify(payload),
      signal: options?.signal,
    }),
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as CheckoutResponse;
}

export async function createBillingPortal(
  payload: BillingPortalRequest,
  options?: ApiClientOptions,
): Promise<BillingPortalResponse> {
  const response = await fetchWithAutoRefresh(
    `${resolveBaseUrl(options)}/v1/billing/portal`,
    (overrideToken) => ({
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : buildBearerHeaders(options)),
      },
      body: JSON.stringify(payload),
      signal: options?.signal,
    }),
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as BillingPortalResponse;
}
