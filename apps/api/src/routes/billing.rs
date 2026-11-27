use axum::{
    Json,
    body::Bytes,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use libsql::params;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use crate::{
    auth::{PlanTier, extract_authenticated_user},
    billing::{
        extract_stripe_id, map_stripe_status, parse_stripe_subscription_object,
        recalculate_user_plan_tier, validate_redirect_url, verify_stripe_signature,
    },
    clock::format_utc_iso8601,
    error::ApiError,
    state::AppState,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanInterval {
    Monthly,
    Yearly,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CheckoutRequest {
    pub plan_interval: PlanInterval,
    pub success_url: String,
    pub cancel_url: String,
}

#[derive(Debug, Serialize)]
pub struct CheckoutResponse {
    pub checkout_url: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BillingPortalRequest {
    pub return_url: String,
}

#[derive(Debug, Serialize)]
pub struct BillingPortalResponse {
    pub portal_url: String,
}

#[derive(Debug, Serialize)]
pub struct WebhookAckResponse {
    pub received: bool,
}

struct PendingStripeMutation {
    user_id: Option<String>,
    customer_id: Option<String>,
    subscription_id: String,
    status: String,
    current_period_end_iso: Option<String>,
}

/// `POST /v1/billing/checkout` — create a Stripe Checkout Session for Web/PWA users.
pub async fn post_checkout(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<CheckoutRequest>, JsonRejection>,
) -> Result<Json<CheckoutResponse>, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let user = extract_authenticated_user(&headers, &state).await?;

    state
        .burst_limiter
        .check_and_record(&format!("user:{}", user.id), now_unix_secs)?;

    let Json(req) = body.map_err(|_| {
        ApiError::invalid_input("リクエスト JSON の形式またはフィールド値が不正です。")
    })?;

    let success_url = validate_redirect_url(&state.config, &req.success_url)?;
    let cancel_url = validate_redirect_url(&state.config, &req.cancel_url)?;

    let price_id = match req.plan_interval {
        PlanInterval::Monthly => state.config.stripe_price_id_monthly.as_deref(),
        PlanInterval::Yearly => state.config.stripe_price_id_yearly.as_deref(),
    }
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .ok_or_else(|| {
        ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "BILLING_UNAVAILABLE",
            "現在このプランの Web 決済設定が準備中です。",
        )
    })?;

    let now_iso = format_utc_iso8601(now_unix_secs);
    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let mut active_rows = conn
        .query(
            "SELECT 1
             FROM subscriptions
             WHERE user_id = ?1
               AND status IN ('active', 'trialing')
               AND current_period_end > ?2
             LIMIT 1;",
            params![user.id.clone(), now_iso],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let has_active_sub = active_rows
        .next()
        .await
        .map_err(|_| ApiError::db_unavailable())?
        .is_some();
    drop(active_rows);

    if has_active_sub || user.plan_tier == PlanTier::Plus {
        return Err(ApiError::conflict(
            "ALREADY_SUBSCRIBED",
            "すでに有効な『帳・極（Tobari Plus）』をご契約中です。",
        ));
    }

    let mut customer_rows = conn
        .query(
            "SELECT external_customer_id
             FROM subscriptions
             WHERE user_id = ?1
               AND billing_provider = 'stripe'
               AND external_customer_id IS NOT NULL
             ORDER BY updated_at DESC
             LIMIT 1;",
            [user.id.clone()],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let existing_customer_id: Option<String> = match customer_rows
        .next()
        .await
        .map_err(|_| ApiError::db_unavailable())?
    {
        Some(row) => row.get(0).map_err(|_| ApiError::db_unavailable())?,
        None => None,
    };
    drop(customer_rows);

    let checkout_url = state
        .stripe
        .create_checkout_session(
            &state.config,
            &user.id,
            price_id,
            existing_customer_id.as_deref(),
            &success_url,
            &cancel_url,
        )
        .await?;

    Ok(Json(CheckoutResponse { checkout_url }))
}

/// `POST /v1/billing/portal` — create a Stripe Customer Portal URL for Web/PWA subscribers.
pub async fn post_portal(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<BillingPortalRequest>, JsonRejection>,
) -> Result<Json<BillingPortalResponse>, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let user = extract_authenticated_user(&headers, &state).await?;

    state
        .burst_limiter
        .check_and_record(&format!("user:{}", user.id), now_unix_secs)?;

    let Json(req) = body.map_err(|_| {
        ApiError::invalid_input("リクエスト JSON の形式またはフィールド値が不正です。")
    })?;

    let return_url = validate_redirect_url(&state.config, &req.return_url)?;

    if state.config.stripe_secret_key.is_none() {
        return Err(ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "BILLING_UNAVAILABLE",
            "現在カスタマーポータルをご利用いただけません。",
        ));
    }

    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let mut customer_rows = conn
        .query(
            "SELECT external_customer_id
             FROM subscriptions
             WHERE user_id = ?1
               AND billing_provider = 'stripe'
               AND external_customer_id IS NOT NULL
             ORDER BY updated_at DESC
             LIMIT 1;",
            [user.id.clone()],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let customer_id: Option<String> = match customer_rows
        .next()
        .await
        .map_err(|_| ApiError::db_unavailable())?
    {
        Some(row) => row.get(0).map_err(|_| ApiError::db_unavailable())?,
        None => None,
    };
    drop(customer_rows);

    let Some(customer_id) = customer_id.filter(|s| !s.trim().is_empty()) else {
        return Err(ApiError::not_found_with(
            "BILLING_CUSTOMER_NOT_FOUND",
            "Web（Stripe）のご契約情報が見つかりません。アプリ内課金の場合は各ストアから管理してください。",
        ));
    };

    let portal_url = state
        .stripe
        .create_billing_portal_session(&state.config, &customer_id, &return_url)
        .await?;

    Ok(Json(BillingPortalResponse { portal_url }))
}

/// `POST /v1/webhooks/stripe` — verify HMAC signature, guarantee idempotency, and sync `users.plan_tier`.
pub async fn post_stripe_webhook(
    State(state): State<AppState>,
    headers: HeaderMap,
    raw_body: Bytes,
) -> Result<Json<WebhookAckResponse>, ApiError> {
    let webhook_secret = state
        .config
        .stripe_webhook_secret
        .as_deref()
        .ok_or_else(|| ApiError::bad_request("Stripe Webhook がこの環境で設定されていません。"))?;

    let signature_header = headers
        .get("stripe-signature")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("Stripe-Signature ヘッダが不足しています。"))?;

    let now_unix_secs = state.clock.now_unix_secs();
    verify_stripe_signature(
        signature_header,
        &raw_body,
        webhook_secret,
        now_unix_secs,
        state.config.stripe_webhook_tolerance_secs,
    )?;

    let event: Value = serde_json::from_slice(&raw_body)
        .map_err(|_| ApiError::bad_request("Webhook JSON ペイロードが不正です。"))?;

    let event_id = event
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("Webhook イベント ID が不正です。"))?
        .to_owned();

    let event_type = event
        .get("type")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("Webhook イベント種別が不正です。"))?
        .to_owned();

    let object = event
        .pointer("/data/object")
        .filter(|v| v.is_object())
        .ok_or_else(|| ApiError::bad_request("Webhook data.object が不足しています。"))?;

    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    // Fast-path idempotency short-circuit before any outbound Stripe fetch.
    let mut existing_evt = conn
        .query(
            "SELECT 1 FROM webhook_events WHERE billing_provider = 'stripe' AND event_id = ?1 LIMIT 1;",
            [event_id.clone()],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    let already_processed = existing_evt
        .next()
        .await
        .map_err(|_| ApiError::db_unavailable())?
        .is_some();
    drop(existing_evt);

    if already_processed {
        return Ok(Json(WebhookAckResponse { received: true }));
    }

    let pending_mutation = resolve_stripe_mutation(&state, &event_type, object).await?;
    let now_iso = format_utc_iso8601(now_unix_secs);

    let tx = conn
        .transaction_with_behavior(libsql::TransactionBehavior::Immediate)
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let inserted = tx
        .execute(
            "INSERT OR IGNORE INTO webhook_events (billing_provider, event_id, received_at)
             VALUES ('stripe', ?1, ?2);",
            params![event_id, now_iso.clone()],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    if inserted == 0 {
        tx.commit().await.map_err(|_| ApiError::db_unavailable())?;
        return Ok(Json(WebhookAckResponse { received: true }));
    }

    if let Some(mutation) = pending_mutation {
        let existing_owner = lookup_subscription_owner(&tx, &mutation.subscription_id).await?;
        let resolved_user_id = match existing_owner {
            Some(owner) => Some(owner),
            None => match mutation.user_id {
                Some(uid) => Some(uid),
                None => {
                    lookup_user_id_for_stripe_sub(
                        &tx,
                        &mutation.subscription_id,
                        mutation.customer_id.as_deref(),
                    )
                    .await?
                }
            },
        };

        if let Some(user_id) = resolved_user_id
            && user_exists(&tx, &user_id).await?
        {
            let period_end = match mutation.current_period_end_iso {
                Some(iso) => iso,
                None => lookup_existing_period_end(&tx, &mutation.subscription_id)
                    .await?
                    .unwrap_or_else(|| now_iso.clone()),
            };

            let sub_row_id = Uuid::now_v7().hyphenated().to_string();
            tx.execute(
                "INSERT INTO subscriptions (
                     id, user_id, billing_provider, external_customer_id,
                     external_subscription_id, status, current_period_end, created_at, updated_at
                 )
                 VALUES (?1, ?2, 'stripe', ?3, ?4, ?5, ?6, ?7, ?7)
                 ON CONFLICT(billing_provider, external_subscription_id) DO UPDATE SET
                     external_customer_id = COALESCE(excluded.external_customer_id, subscriptions.external_customer_id),
                     status = excluded.status,
                     current_period_end = excluded.current_period_end,
                     updated_at = excluded.updated_at;",
                params![
                    sub_row_id,
                    user_id.clone(),
                    mutation.customer_id,
                    mutation.subscription_id,
                    mutation.status,
                    period_end,
                    now_iso.clone()
                ],
            )
            .await
            .map_err(|_| ApiError::db_unavailable())?;

            recalculate_user_plan_tier(&tx, &user_id, &now_iso).await?;
        }
    }

    tx.commit().await.map_err(|_| ApiError::db_unavailable())?;
    Ok(Json(WebhookAckResponse { received: true }))
}

async fn resolve_stripe_mutation(
    state: &AppState,
    event_type: &str,
    object: &Value,
) -> Result<Option<PendingStripeMutation>, ApiError> {
    match event_type {
        "checkout.session.completed" => {
            let mode = object.get("mode").and_then(Value::as_str).unwrap_or("");
            if !mode.is_empty() && mode != "subscription" {
                return Ok(None);
            }

            let session_user_id = object
                .get("client_reference_id")
                .and_then(Value::as_str)
                .or_else(|| object.pointer("/metadata/user_id").and_then(Value::as_str))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned);
            let session_customer_id = extract_stripe_id(object.get("customer"));

            let Some(sub_val) = object.get("subscription").filter(|v| !v.is_null()) else {
                return Ok(None);
            };

            let sub_details = if sub_val.is_object() {
                parse_stripe_subscription_object(sub_val).ok_or_else(|| {
                    ApiError::bad_request(
                        "checkout.session.completed の subscription 情報が不正です。",
                    )
                })?
            } else if let Some(sub_id) = sub_val.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                state
                    .stripe
                    .fetch_subscription(&state.config, sub_id)
                    .await?
            } else {
                return Ok(None);
            };

            Ok(Some(PendingStripeMutation {
                user_id: session_user_id.or(sub_details.user_id),
                customer_id: sub_details.customer_id.or(session_customer_id),
                subscription_id: sub_details.subscription_id,
                status: sub_details.status,
                current_period_end_iso: Some(sub_details.current_period_end_iso),
            }))
        }
        "customer.subscription.created"
        | "customer.subscription.updated"
        | "customer.subscription.deleted" => {
            let sub_details = parse_stripe_subscription_object(object).ok_or_else(|| {
                ApiError::bad_request("subscription Webhook の必須項目が不足しています。")
            })?;
            let status = if event_type == "customer.subscription.deleted" {
                "canceled".to_owned()
            } else {
                sub_details.status
            };
            Ok(Some(PendingStripeMutation {
                user_id: sub_details.user_id,
                customer_id: sub_details.customer_id,
                subscription_id: sub_details.subscription_id,
                status,
                current_period_end_iso: Some(sub_details.current_period_end_iso),
            }))
        }
        "invoice.paid" | "invoice.payment_failed" => {
            let sub_id = extract_stripe_id(object.get("subscription")).or_else(|| {
                extract_stripe_id(object.pointer("/parent/subscription_details/subscription"))
            });
            let Some(subscription_id) = sub_id else {
                return Ok(None);
            };
            let customer_id = extract_stripe_id(object.get("customer"));
            let user_id = object
                .pointer("/subscription_details/metadata/user_id")
                .or_else(|| object.pointer("/parent/subscription_details/metadata/user_id"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned);

            let period_end_iso = object
                .pointer("/lines/data/0/period/end")
                .and_then(Value::as_i64)
                .map(format_utc_iso8601);

            let status = if event_type == "invoice.paid" {
                map_stripe_status("active").to_owned()
            } else {
                map_stripe_status("past_due").to_owned()
            };

            Ok(Some(PendingStripeMutation {
                user_id,
                customer_id,
                subscription_id,
                status,
                current_period_end_iso: period_end_iso,
            }))
        }
        _ => Ok(None),
    }
}

async fn lookup_subscription_owner(
    tx: &libsql::Transaction,
    subscription_id: &str,
) -> Result<Option<String>, ApiError> {
    let mut rows = tx
        .query(
            "SELECT user_id
             FROM subscriptions
             WHERE billing_provider = 'stripe'
               AND external_subscription_id = ?1
             LIMIT 1;",
            [subscription_id.to_owned()],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    if let Some(row) = rows.next().await.map_err(|_| ApiError::db_unavailable())? {
        let uid: String = row.get(0).map_err(|_| ApiError::db_unavailable())?;
        return Ok(Some(uid));
    }
    Ok(None)
}

async fn lookup_user_id_for_stripe_sub(
    tx: &libsql::Transaction,
    subscription_id: &str,
    customer_id: Option<&str>,
) -> Result<Option<String>, ApiError> {
    let mut rows = tx
        .query(
            "SELECT user_id
             FROM subscriptions
             WHERE billing_provider = 'stripe'
               AND external_subscription_id = ?1
             LIMIT 1;",
            [subscription_id.to_owned()],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    if let Some(row) = rows.next().await.map_err(|_| ApiError::db_unavailable())? {
        let uid: String = row.get(0).map_err(|_| ApiError::db_unavailable())?;
        return Ok(Some(uid));
    }
    drop(rows);

    if let Some(cid) = customer_id {
        let mut cust_rows = tx
            .query(
                "SELECT user_id
                 FROM subscriptions
                 WHERE billing_provider = 'stripe'
                   AND external_customer_id = ?1
                 ORDER BY updated_at DESC
                 LIMIT 1;",
                [cid.to_owned()],
            )
            .await
            .map_err(|_| ApiError::db_unavailable())?;

        if let Some(row) = cust_rows
            .next()
            .await
            .map_err(|_| ApiError::db_unavailable())?
        {
            let uid: String = row.get(0).map_err(|_| ApiError::db_unavailable())?;
            return Ok(Some(uid));
        }
    }

    Ok(None)
}

async fn lookup_existing_period_end(
    tx: &libsql::Transaction,
    subscription_id: &str,
) -> Result<Option<String>, ApiError> {
    let mut rows = tx
        .query(
            "SELECT current_period_end
             FROM subscriptions
             WHERE billing_provider = 'stripe'
               AND external_subscription_id = ?1
             LIMIT 1;",
            [subscription_id.to_owned()],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    if let Some(row) = rows.next().await.map_err(|_| ApiError::db_unavailable())? {
        let end: String = row.get(0).map_err(|_| ApiError::db_unavailable())?;
        return Ok(Some(end));
    }

    Ok(None)
}

async fn user_exists(tx: &libsql::Transaction, user_id: &str) -> Result<bool, ApiError> {
    let mut rows = tx
        .query(
            "SELECT 1 FROM users WHERE id = ?1 LIMIT 1;",
            [user_id.to_owned()],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    Ok(rows
        .next()
        .await
        .map_err(|_| ApiError::db_unavailable())?
        .is_some())
}
