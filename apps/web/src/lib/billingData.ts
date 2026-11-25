import type { PlanInterval } from '../api/types.ts';

export type BillingReturnOutcome = 'success' | 'canceled' | 'portal_return';

export interface BillingPlanOption {
  interval: PlanInterval;
  title: string;
  priceLabel: string;
  sublabel: string;
  badge?: string;
}

export const BILLING_PLAN_OPTIONS: readonly BillingPlanOption[] = [
  {
    interval: 'yearly',
    title: '年額プラン',
    priceLabel: '4,800円 / 年',
    sublabel: '月あたり 400円（税込）',
    badge: '約31%OFF',
  },
  {
    interval: 'monthly',
    title: '月額プラン',
    priceLabel: '580円 / 月',
    sublabel: 'いつでも解約できます（税込）',
  },
];

/**
 * Apple 3.1.1 / 3.1.3(b): never expose external Stripe checkout links inside Capacitor native builds.
 */
export function isWebBillingAllowed(globalObj: unknown = globalThis): boolean {
  if (!globalObj || typeof globalObj !== 'object') {
    return true;
  }
  const cap = (globalObj as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap && typeof cap.isNativePlatform === 'function') {
    try {
      return !cap.isNativePlatform();
    } catch {
      return true;
    }
  }
  return true;
}

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, '');
}

export function buildBillingSuccessUrl(origin: string): string {
  return `${normalizeOrigin(origin)}/musubi?billing=success`;
}

export function buildBillingCancelUrl(origin: string): string {
  return `${normalizeOrigin(origin)}/musubi?billing=canceled`;
}

export function buildBillingPortalReturnUrl(origin: string): string {
  return `${normalizeOrigin(origin)}/musubi?billing=portal_return`;
}

export function parseBillingReturnParam(search: string): BillingReturnOutcome | null {
  const params = new URLSearchParams(search);
  const raw = params.get('billing')?.trim();
  if (raw === 'success' || raw === 'canceled' || raw === 'portal_return') {
    return raw;
  }
  return null;
}
