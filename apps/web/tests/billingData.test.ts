import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BILLING_PLAN_OPTIONS,
  buildBillingCancelUrl,
  buildBillingPortalReturnUrl,
  buildBillingSuccessUrl,
  isSafeStripeRedirectUrl,
  isWebBillingAllowed,
  isWebBillingCheckoutEnabled,
  parseBillingReturnParam,
} from '../src/lib/billingData.ts';

test('billing URL helpers build clean return paths and parse query outcomes', () => {
  assert.equal(
    buildBillingSuccessUrl('https://tobari.app/'),
    'https://tobari.app/musubi?billing=success',
  );
  assert.equal(
    buildBillingCancelUrl('https://tobari.app'),
    'https://tobari.app/musubi?billing=canceled',
  );
  assert.equal(
    buildBillingPortalReturnUrl('https://tobari.app'),
    'https://tobari.app/musubi?billing=portal_return',
  );

  assert.equal(parseBillingReturnParam('?billing=success'), 'success');
  assert.equal(parseBillingReturnParam('?billing=canceled&foo=1'), 'canceled');
  assert.equal(parseBillingReturnParam('?billing=portal_return'), 'portal_return');
  assert.equal(parseBillingReturnParam('?billing=unknown'), null);
  assert.equal(parseBillingReturnParam(''), null);
});

test('isWebBillingAllowed blocks native Capacitor builds and allows web/PWA', () => {
  assert.equal(isWebBillingAllowed({}), true);
  assert.equal(isWebBillingAllowed({ Capacitor: { isNativePlatform: () => false } }), true);
  assert.equal(isWebBillingAllowed({ Capacitor: { isNativePlatform: () => true } }), false);
  assert.equal(BILLING_PLAN_OPTIONS.length, 2);
});

test('isWebBillingCheckoutEnabled stays disabled unless explicitly enabled', () => {
  assert.equal(isWebBillingCheckoutEnabled({}), false);
  assert.equal(isWebBillingCheckoutEnabled({ VITE_WEB_BILLING_ENABLED: '' }), false);
  assert.equal(isWebBillingCheckoutEnabled({ VITE_WEB_BILLING_ENABLED: 'false' }), false);
  assert.equal(isWebBillingCheckoutEnabled({ VITE_WEB_BILLING_ENABLED: 'true' }), true);
  assert.equal(isWebBillingCheckoutEnabled({ VITE_WEB_BILLING_ENABLED: '1' }), true);
  assert.equal(isWebBillingCheckoutEnabled({ VITE_WEB_BILLING_ENABLED: ' TRUE ' }), true);
});

test('isSafeStripeRedirectUrl allows official Stripe hosts over HTTPS and rejects unsafe URLs', () => {
  assert.equal(
    isSafeStripeRedirectUrl('https://checkout.stripe.com/c/pay/cs_test_123'),
    true,
  );
  assert.equal(
    isSafeStripeRedirectUrl('https://billing.stripe.com/p/session/bps_test_123'),
    true,
  );

  assert.equal(isSafeStripeRedirectUrl('http://checkout.stripe.com/c/pay/cs_test_123'), false);
  assert.equal(isSafeStripeRedirectUrl('javascript:alert(1)'), false);
  assert.equal(
    isSafeStripeRedirectUrl('https://user@checkout.stripe.com/c/pay/cs_test_123'),
    false,
  );
  assert.equal(
    isSafeStripeRedirectUrl('https://checkout.stripe.com.evil.example/c/pay/cs_test_123'),
    false,
  );
  assert.equal(isSafeStripeRedirectUrl('https://evil.example/redirect'), false);
});
