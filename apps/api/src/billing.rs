use std::{fmt::Write as _, time::Duration};

use hmac::{Hmac, KeyInit, Mac};
use libsql::params;
use reqwest::Client;
use serde::Deserialize;
use serde_json::Value;
use sha2::Sha256;
use subtle::ConstantTimeEq;
use url::Url;

use crate::{auth::PlanTier, clock::format_utc_iso8601, config::AppConfig, error::ApiError};

type HmacSha256 = Hmac<Sha256>;

const STRIPE_TIMEOUT: Duration = Duration::from_secs(15);
const STRIPE_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_STRIPE_V1_SIGNATURES: usize = 8;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StripeSubscriptionDetails {
    pub subscription_id: String,
    pub customer_id: Option<String>,
    pub status: String,
    pub current_period_end_iso: String,
    pub user_id: Option<String>,
}

/// HTTP client for Stripe REST API calls used by Web/PWA billing endpoints and webhook hydration.
#[derive(Clone)]
pub struct StripeClient {
    http: Client,
}

impl Default for StripeClient {
    fn default() -> Self {
        Self::new()
    }
}

impl StripeClient {
    pub fn new() -> Self {
        let http = Client::builder()
            .connect_timeout(STRIPE_CONNECT_TIMEOUT)
            .timeout(STRIPE_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("reqwest client for Stripe should build");
        Self { http }
    }

    /// Create a Stripe Checkout Session for a recurring `plus` subscription.
    pub async fn create_checkout_session(
        &self,
        config: &AppConfig,
        user_id: &str,
        price_id: &str,
        existing_customer_id: Option<&str>,
        success_url: &str,
        cancel_url: &str,
    ) -> Result<String, ApiError> {
        let secret_key = config.stripe_secret_key.as_deref().ok_or_else(|| {
            ApiError::new(
                axum::http::StatusCode::SERVICE_UNAVAILABLE,
                "BILLING_UNAVAILABLE",
                "現在 Web 決済をご利用いただけません。",
            )
        })?;

        let form_body = {
            let mut serializer = url::form_urlencoded::Serializer::new(String::new());
            serializer
                .append_pair("mode", "subscription")
                .append_pair("line_items[0][price]", price_id)
                .append_pair("line_items[0][quantity]", "1")
                .append_pair("success_url", success_url)
                .append_pair("cancel_url", cancel_url)
                .append_pair("client_reference_id", user_id)
                .append_pair("metadata[user_id]", user_id)
                .append_pair("subscription_data[metadata][user_id]", user_id);

            if let Some(customer_id) = existing_customer_id
                && !customer_id.trim().is_empty()
            {
                serializer.append_pair("customer", customer_id.trim());
            }

            serializer.finish()
        };
        let endpoint = format!("{}/v1/checkout/sessions", config.stripe_api_base_url);

        let response = self
            .http
            .post(&endpoint)
            .bearer_auth(secret_key)
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .body(form_body)
            .send()
            .await
            .map_err(|_| {
                ApiError::upstream_error(
                    "STRIPE_UPSTREAM_ERROR",
                    "決済セッションの生成中に通信エラーが発生しました。",
                )
            })?;

        if !response.status().is_success() {
            return Err(ApiError::upstream_error(
                "STRIPE_UPSTREAM_ERROR",
                "決済セッションの生成に失敗しました。",
            ));
        }

        #[derive(Deserialize)]
        struct SessionResponse {
            url: Option<String>,
        }

        let parsed: SessionResponse = response.json().await.map_err(|_| {
            ApiError::upstream_error(
                "STRIPE_UPSTREAM_ERROR",
                "決済サービスの応答を解析できませんでした。",
            )
        })?;

        parsed
            .url
            .filter(|url| !url.trim().is_empty())
            .ok_or_else(|| {
                ApiError::upstream_error(
                    "STRIPE_UPSTREAM_ERROR",
                    "決済 URL を取得できませんでした。",
                )
            })
    }

    /// Create a Stripe Billing Customer Portal session for subscription management / cancellation.
    pub async fn create_billing_portal_session(
        &self,
        config: &AppConfig,
        customer_id: &str,
        return_url: &str,
    ) -> Result<String, ApiError> {
        let secret_key = config.stripe_secret_key.as_deref().ok_or_else(|| {
            ApiError::new(
                axum::http::StatusCode::SERVICE_UNAVAILABLE,
                "BILLING_UNAVAILABLE",
                "現在カスタマーポータルをご利用いただけません。",
            )
        })?;

        let form_body = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("customer", customer_id)
            .append_pair("return_url", return_url)
            .finish();

        let endpoint = format!("{}/v1/billing_portal/sessions", config.stripe_api_base_url);

        let response = self
            .http
            .post(&endpoint)
            .bearer_auth(secret_key)
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .body(form_body)
            .send()
            .await
            .map_err(|_| {
                ApiError::upstream_error(
                    "STRIPE_UPSTREAM_ERROR",
                    "カスタマーポータルへの接続に失敗しました。",
                )
            })?;

        if !response.status().is_success() {
            return Err(ApiError::upstream_error(
                "STRIPE_UPSTREAM_ERROR",
                "カスタマーポータルの生成に失敗しました。",
            ));
        }

        #[derive(Deserialize)]
        struct PortalResponse {
            url: Option<String>,
        }

        let parsed: PortalResponse = response.json().await.map_err(|_| {
            ApiError::upstream_error(
                "STRIPE_UPSTREAM_ERROR",
                "カスタマーポータルの応答を解析できませんでした。",
            )
        })?;

        parsed
            .url
            .filter(|url| !url.trim().is_empty())
            .ok_or_else(|| {
                ApiError::upstream_error(
                    "STRIPE_UPSTREAM_ERROR",
                    "カスタマーポータル URL を取得できませんでした。",
                )
            })
    }

    /// Fetch authoritative subscription details from Stripe when a webhook omits inline fields.
    pub async fn fetch_subscription(
        &self,
        config: &AppConfig,
        subscription_id: &str,
    ) -> Result<StripeSubscriptionDetails, ApiError> {
        let secret_key = config.stripe_secret_key.as_deref().ok_or_else(|| {
            ApiError::upstream_error(
                "STRIPE_UPSTREAM_ERROR",
                "Stripe API キーが未設定のため契約詳細を取得できません。",
            )
        })?;

        let sub_id = subscription_id.trim();
        if sub_id.is_empty()
            || sub_id.len() > 128
            || !sub_id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_')
        {
            return Err(ApiError::invalid_input(
                "サブスクリプション ID の形式が不正です。",
            ));
        }

        let endpoint = format!("{}/v1/subscriptions/{sub_id}", config.stripe_api_base_url);

        let response = self
            .http
            .get(&endpoint)
            .bearer_auth(secret_key)
            .send()
            .await
            .map_err(|_| {
                ApiError::upstream_error(
                    "STRIPE_UPSTREAM_ERROR",
                    "Stripe サブスクリプション情報の取得に失敗しました。",
                )
            })?;

        if !response.status().is_success() {
            return Err(ApiError::upstream_error(
                "STRIPE_UPSTREAM_ERROR",
                "Stripe サブスクリプション情報の取得に失敗しました。",
            ));
        }

        let value: Value = response.json().await.map_err(|_| {
            ApiError::upstream_error(
                "STRIPE_UPSTREAM_ERROR",
                "Stripe サブスクリプション応答の解析に失敗しました。",
            )
        })?;

        parse_stripe_subscription_object(&value).ok_or_else(|| {
            ApiError::upstream_error(
                "STRIPE_UPSTREAM_ERROR",
                "Stripe サブスクリプション応答に必要な項目が含まれていません。",
            )
        })
    }
}

/// Validate redirect URLs (`success_url`, `cancel_url`, `return_url`) against allowed web origins
/// to prevent open-redirect phishing.
pub fn validate_redirect_url(config: &AppConfig, raw: &str) -> Result<String, ApiError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err(ApiError::invalid_input("遷移先 URL が不正です。"));
    }

    let parsed = Url::parse(trimmed)
        .map_err(|_| ApiError::invalid_input("有効な URL 形式で指定してください。"))?;

    if config.app_env.is_production_like() {
        if parsed.scheme() != "https" {
            return Err(ApiError::invalid_input(
                "遷移先 URL は https:// である必要があります。",
            ));
        }
        let is_loopback = match parsed.host() {
            Some(url::Host::Domain(host)) => host.eq_ignore_ascii_case("localhost"),
            Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
            Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
            None => true,
        };
        if is_loopback {
            return Err(ApiError::invalid_input(
                "本番環境では localhost への遷移は許可されていません。",
            ));
        }
    } else if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err(ApiError::invalid_input(
            "遷移先 URL は http:// または https:// である必要があります。",
        ));
    }

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(ApiError::invalid_input("遷移先 URL の形式が不正です。"));
    }

    let target_origin = parsed.origin().ascii_serialization();
    let mut allowed_origins = Vec::new();
    if let Ok(public_url) = Url::parse(&config.app_public_url)
        && (public_url.scheme() == "https" || public_url.scheme() == "http")
    {
        allowed_origins.push(public_url.origin().ascii_serialization());
    }
    for origin in &config.cors_allowed_origins {
        if let Ok(origin_url) = Url::parse(origin)
            && (origin_url.scheme() == "https" || origin_url.scheme() == "http")
        {
            allowed_origins.push(origin_url.origin().ascii_serialization());
        }
    }

    if !allowed_origins
        .iter()
        .any(|allowed| allowed == &target_origin)
    {
        return Err(ApiError::invalid_input("許可されていない遷移先 URL です。"));
    }

    Ok(parsed.to_string())
}

/// Verify `Stripe-Signature` (`t=<unix>,v1=<hmac_hex>`) using constant-time HMAC-SHA256 comparison.
pub fn verify_stripe_signature(
    header_value: &str,
    raw_body: &[u8],
    webhook_secret: &str,
    now_unix_secs: i64,
    tolerance_secs: u64,
) -> Result<(), ApiError> {
    let mut timestamp: Option<i64> = None;
    let mut signatures: Vec<&str> = Vec::new();

    for part in header_value.split(',') {
        let Some((key, val)) = part.trim().split_once('=') else {
            continue;
        };
        let val = val.trim();
        match key.trim() {
            "t" => {
                if timestamp.is_some() {
                    return Err(ApiError::bad_request(
                        "Stripe-Signature ヘッダのタイムスタンプが重複しています。",
                    ));
                }
                let ts = val.parse::<i64>().map_err(|_| {
                    ApiError::bad_request("Stripe-Signature ヘッダのタイムスタンプが不正です。")
                })?;
                timestamp = Some(ts);
            }
            "v1" if !val.is_empty() => {
                if signatures.len() >= MAX_STRIPE_V1_SIGNATURES
                    || val.len() != 64
                    || !val.bytes().all(|b| b.is_ascii_hexdigit())
                {
                    return Err(ApiError::bad_request(
                        "Stripe-Signature ヘッダの署名形式が不正です。",
                    ));
                }
                signatures.push(val);
            }
            _ => {}
        }
    }

    let ts = timestamp.ok_or_else(|| {
        ApiError::bad_request("Stripe-Signature ヘッダのタイムスタンプが不正です。")
    })?;
    if signatures.is_empty() {
        return Err(ApiError::bad_request(
            "Stripe-Signature ヘッダの署名が含まれていません。",
        ));
    }

    if now_unix_secs.abs_diff(ts) > tolerance_secs {
        return Err(ApiError::bad_request(
            "Stripe-Signature の有効期限が切れています。",
        ));
    }

    let expected_sig = compute_stripe_v1_signature(webhook_secret, ts, raw_body);
    let expected_bytes = expected_sig.as_bytes();

    let matched = signatures.iter().any(|candidate| {
        let candidate_lower = candidate.to_ascii_lowercase();
        let candidate_bytes = candidate_lower.as_bytes();
        candidate_bytes.len() == expected_bytes.len()
            && bool::from(candidate_bytes.ct_eq(expected_bytes))
    });

    if !matched {
        return Err(ApiError::bad_request("Stripe 署名の検証に失敗しました。"));
    }

    Ok(())
}

/// Format a `Stripe-Signature` header for a payload (primarily for tests).
pub fn sign_stripe_webhook_payload(secret: &str, timestamp: i64, raw_body: &[u8]) -> String {
    let v1 = compute_stripe_v1_signature(secret, timestamp, raw_body);
    format!("t={timestamp},v1={v1}")
}

fn compute_stripe_v1_signature(secret: &str, timestamp: i64, raw_body: &[u8]) -> String {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC-SHA256 accepts any key length");
    mac.update(timestamp.to_string().as_bytes());
    mac.update(b".");
    mac.update(raw_body);
    let digest = mac.finalize().into_bytes();

    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

/// Map a Stripe subscription status string to `subscriptions.status` CHECK values.
pub fn map_stripe_status(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "active" => "active",
        "trialing" => "trialing",
        "canceled" => "canceled",
        "incomplete_expired" => "expired",
        "past_due" | "unpaid" | "incomplete" | "paused" => "past_due",
        _ => "past_due",
    }
}

/// Parse a Stripe Subscription JSON object into normalized fields.
pub fn parse_stripe_subscription_object(obj: &Value) -> Option<StripeSubscriptionDetails> {
    let subscription_id = obj.get("id")?.as_str()?.trim().to_owned();
    if subscription_id.is_empty() {
        return None;
    }

    let customer_id = extract_stripe_id(obj.get("customer"));
    let raw_status = obj.get("status")?.as_str()?.trim();
    let status = map_stripe_status(raw_status).to_owned();

    let period_end_unix = obj
        .get("current_period_end")
        .and_then(Value::as_i64)
        .or_else(|| {
            obj.pointer("/items/data/0/current_period_end")
                .and_then(Value::as_i64)
        })?;
    let current_period_end_iso = format_utc_iso8601(period_end_unix);

    let user_id = obj
        .pointer("/metadata/user_id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    Some(StripeSubscriptionDetails {
        subscription_id,
        customer_id,
        status,
        current_period_end_iso,
        user_id,
    })
}

pub fn extract_stripe_id(val: Option<&Value>) -> Option<String> {
    let val = val?;
    if let Some(s) = val.as_str() {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_owned());
        }
    }
    if let Some(s) = val.get("id").and_then(Value::as_str) {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_owned());
        }
    }
    None
}

/// Recalculate `users.plan_tier` from ALL providers (`stripe`, `app_store`, `play_store`)
/// inside the caller's transaction so multi-platform subscriptions never clobber one another.
pub async fn recalculate_user_plan_tier(
    tx: &libsql::Transaction,
    user_id: &str,
    now_iso: &str,
) -> Result<PlanTier, ApiError> {
    let mut rows = tx
        .query(
            "SELECT 1
             FROM subscriptions
             WHERE user_id = ?1
               AND status IN ('active', 'trialing')
               AND current_period_end > ?2
             LIMIT 1;",
            params![user_id.to_owned(), now_iso.to_owned()],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let has_active = rows
        .next()
        .await
        .map_err(|_| ApiError::db_unavailable())?
        .is_some();
    drop(rows);

    let next_tier = if has_active {
        PlanTier::Plus
    } else {
        PlanTier::Free
    };

    tx.execute(
        "UPDATE users
         SET plan_tier = ?1,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?2;",
        params![next_tier.as_str(), user_id.to_owned()],
    )
    .await
    .map_err(|_| ApiError::db_unavailable())?;

    Ok(next_tier)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stripe_signature_verifies_valid_and_rejects_tampered_or_stale() {
        let secret = "whsec_test_secret_value";
        let payload = br#"{"id":"evt_1","type":"checkout.session.completed"}"#;
        let now = 1_795_521_600;
        let header = sign_stripe_webhook_payload(secret, now, payload);

        assert!(verify_stripe_signature(&header, payload, secret, now + 60, 300).is_ok());
        assert!(verify_stripe_signature(&header, payload, "wrong", now, 300).is_err());
        assert!(verify_stripe_signature(&header, b"{}", secret, now, 300).is_err());
        assert!(verify_stripe_signature(&header, payload, secret, now + 301, 300).is_err());
        assert!(verify_stripe_signature("t=123", payload, secret, 123, 300).is_err());
    }

    #[test]
    fn redirect_url_allows_configured_origins_and_rejects_foreign() {
        let cfg = AppConfig::for_test();
        assert!(
            validate_redirect_url(&cfg, "http://localhost:5173/musubi?billing=success").is_ok()
        );
        assert!(validate_redirect_url(&cfg, "http://127.0.0.1:5173/").is_ok());
        assert!(validate_redirect_url(&cfg, "https://evil.example.com/steal").is_err());
        assert!(validate_redirect_url(&cfg, "javascript:alert(1)").is_err());
        assert!(validate_redirect_url(&cfg, "http://user:pass@localhost:5173/").is_err());
    }
}
