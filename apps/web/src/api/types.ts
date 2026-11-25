import type { components, paths } from './generated.ts';

export type { components, paths };

export type ErrorResponse = components['schemas']['ErrorResponse'];
export type HealthResponse = components['schemas']['HealthResponse'];
export type QuotaResponse = components['schemas']['QuotaResponse'];
export type SseMetaEvent = components['schemas']['SseMetaEvent'];
export type SseFilterResultEvent = components['schemas']['SseFilterResultEvent'];
export type SseReplyResultEvent = components['schemas']['SseReplyResultEvent'];
export type SseDoneEvent = components['schemas']['SseDoneEvent'];
export type ReplyOption = components['schemas']['ReplyOption'];
export type RefineRequest = components['schemas']['RefineRequest'];
export type RefineResponse = components['schemas']['RefineResponse'];
export type TobariStatusPayload = components['schemas']['TobariStatusPayload'];
export type MyStatusResponse = components['schemas']['MyStatusResponse'];
export type RotateLinkResponse = components['schemas']['RotateLinkResponse'];
export type PublicStatusResponse = components['schemas']['PublicStatusResponse'];
export type FollowingStatusItem = components['schemas']['FollowingStatusItem'];
export type FollowingListResponse = components['schemas']['FollowingListResponse'];
export type CreateFollowingRequest = components['schemas']['CreateFollowingRequest'];
export type MagicLinkRequest = components['schemas']['MagicLinkRequest'];
export type RefreshTokenRequest = components['schemas']['RefreshTokenRequest'];
export type AuthSessionRequest = components['schemas']['AuthSessionRequest'];
export type AuthSessionResponse = components['schemas']['AuthSessionResponse'];
export type AuthUserSummary = components['schemas']['AuthUserSummary'];
export type CheckoutRequest = components['schemas']['CheckoutRequest'];
export type CheckoutResponse = components['schemas']['CheckoutResponse'];
export type BillingPortalRequest = components['schemas']['BillingPortalRequest'];
export type BillingPortalResponse = components['schemas']['BillingPortalResponse'];
export type PlanInterval = CheckoutRequest['plan_interval'];

export type RelationshipInput = NonNullable<
  paths['/v1/tobari/filter']['post']['requestBody']['content']['multipart/form-data']['relationship']
>;
export type FilterStance = NonNullable<
  paths['/v1/tobari/filter']['post']['requestBody']['content']['multipart/form-data']['stance']
>;
export type DetectedRelationship = SseFilterResultEvent['detected_relationship'];
export type UrgencyLevel = SseFilterResultEvent['urgency'];
export type ReplyStyle = ReplyOption['style'];
export type RefineAdjustment = RefineRequest['adjustment'];
export type CurtainState = TobariStatusPayload['curtain_state'];
export type PresetMessageCode = TobariStatusPayload['preset_message_code'];
