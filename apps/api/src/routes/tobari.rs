use std::{sync::Arc, time::Duration};

use axum::{
    Extension, Json,
    extract::{
        Multipart, State,
        multipart::{MultipartError, MultipartRejection},
        rejection::JsonRejection,
    },
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::{
        IntoResponse, Response,
        sse::{KeepAlive, Sse},
    },
};
use bytes::Bytes;
use uuid::Uuid;
use zeroize::Zeroizing;

use crate::{
    auth::{Caller, extract_authenticated_user, extract_caller_allow_guest},
    clock::JstPeriod,
    error::ApiError,
    image_prep::{MAX_UPLOAD_BYTES, PreparedInput, prepare_image},
    llm::types::{RefineRequest, RefineResponse, RelationshipInput, Stance},
    pipeline::{run_refine_pipeline, start_filter_sse},
    quota::{
        QuotaResponse, build_quota_response, evaluate_filter_plan, evaluate_refine_plan,
        load_quota_snapshot,
    },
    state::AppState,
    telemetry::RequestId,
};

const MAX_FILTER_TEXT_CHARS: usize = 4000;

/// `GET /v1/tobari/quota` returning daily/trial/fair-use quota details.
pub async fn get_quota(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<QuotaResponse>, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let period = JstPeriod::from_unix_secs(now_unix_secs);
    let caller = extract_caller_allow_guest(&headers, &state, &period.daily_key).await?;

    state
        .burst_limiter
        .check_and_record(&caller.subject_key(), now_unix_secs)?;

    let snapshot = load_quota_snapshot(&state.db, &caller, &period).await?;
    Ok(Json(build_quota_response(&caller, &snapshot, &period)))
}

/// `POST /v1/tobari/refine` re-toning a reply without re-sending any image.
pub async fn post_refine(
    State(state): State<AppState>,
    headers: HeaderMap,
    request_id_ext: Option<Extension<RequestId>>,
    body: Result<Json<RefineRequest>, JsonRejection>,
) -> Result<Json<RefineResponse>, ApiError> {
    let request_id = resolve_request_id(request_id_ext);
    let now_unix_secs = state.clock.now_unix_secs();
    let period = JstPeriod::from_unix_secs(now_unix_secs);

    let user = extract_authenticated_user(&headers, &state).await?;
    let caller = Caller::User(user.clone());

    state
        .burst_limiter
        .check_and_record(&caller.subject_key(), now_unix_secs)?;

    let Json(req) = body.map_err(|_| {
        ApiError::invalid_input("リクエスト JSON の形式またはフィールド値が不正です。")
    })?;
    req.validate()?;

    let snapshot = load_quota_snapshot(&state.db, &caller, &period).await?;
    let plan = evaluate_refine_plan(&user, &snapshot)?;

    let response =
        run_refine_pipeline(&state, &user.id, &caller, &period, plan, &req, &request_id).await?;
    Ok(Json(response))
}

/// `POST /v1/tobari/filter` streaming two-stage or combined SSE events with zero retention.
pub async fn post_filter(
    State(state): State<AppState>,
    headers: HeaderMap,
    request_id_ext: Option<Extension<RequestId>>,
    multipart_res: Result<Multipart, MultipartRejection>,
) -> Result<Response, ApiError> {
    let request_id = resolve_request_id(request_id_ext);
    let now_unix_secs = state.clock.now_unix_secs();
    let period = JstPeriod::from_unix_secs(now_unix_secs);

    let caller = extract_caller_allow_guest(&headers, &state, &period.daily_key).await?;

    state
        .burst_limiter
        .check_and_record(&caller.subject_key(), now_unix_secs)?;

    let snapshot = load_quota_snapshot(&state.db, &caller, &period).await?;
    let plan = evaluate_filter_plan(&caller, &snapshot)?;

    let mut multipart = multipart_res.map_err(|_| {
        ApiError::bad_request("multipart/form-data 形式でリクエストを送信してください。")
    })?;

    let mut raw_image: Option<(Bytes, Option<String>)> = None;
    let mut text: Option<Zeroizing<String>> = None;
    let mut relationship = RelationshipInput::default();
    let mut stance = Stance::default();

    while let Some(field) = multipart.next_field().await.map_err(map_multipart_error)? {
        let Some(name) = field.name().map(str::to_owned) else {
            continue;
        };

        match name.as_str() {
            "image" => {
                if raw_image.is_some() {
                    return Err(ApiError::invalid_input(
                        "image フィールドは1つだけ指定してください。",
                    ));
                }
                let content_type = field.content_type().map(str::to_owned);
                let bytes = field.bytes().await.map_err(map_multipart_error)?;
                if bytes.len() > MAX_UPLOAD_BYTES {
                    return Err(ApiError::payload_too_large(
                        "画像サイズが上限（10MB）を超えています。",
                    ));
                }
                raw_image = Some((bytes, content_type));
            }
            "text" => {
                if text.is_some() {
                    return Err(ApiError::invalid_input(
                        "text フィールドは1つだけ指定してください。",
                    ));
                }
                let value = Zeroizing::new(field.text().await.map_err(map_multipart_error)?);
                let trimmed = value.trim();
                if trimmed.is_empty() || trimmed.chars().count() > MAX_FILTER_TEXT_CHARS {
                    return Err(ApiError::invalid_input(
                        "text は 1〜4000 文字で指定してください。",
                    ));
                }
                text = Some(Zeroizing::new(trimmed.to_owned()));
            }
            "relationship" => {
                let value = field.text().await.map_err(map_multipart_error)?;
                relationship = RelationshipInput::parse(&value)
                    .ok_or_else(|| ApiError::invalid_input("relationship の値が不正です。"))?;
            }
            "stance" => {
                let value = field.text().await.map_err(map_multipart_error)?;
                stance = Stance::parse(&value)
                    .ok_or_else(|| ApiError::invalid_input("stance の値が不正です。"))?;
            }
            _ => {}
        }
    }

    if raw_image.is_none() && text.is_none() {
        return Err(ApiError::invalid_input(
            "image または text のいずれかを指定してください。",
        ));
    }

    let prepared_image = match raw_image {
        Some((bytes, content_type)) => Some(prepare_image(bytes, content_type.as_deref()).await?),
        None => None,
    };

    let prepared_input = Arc::new(PreparedInput {
        image: prepared_image,
        text,
        relationship,
        stance,
    });

    let stream = start_filter_sse(
        state.clone(),
        caller,
        period,
        snapshot,
        plan,
        prepared_input,
        request_id,
    );

    let sse = Sse::new(stream).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(state.config.sse_keep_alive_secs))
            .text("keep-alive"),
    );

    let mut response = sse.into_response();
    let headers_mut = response.headers_mut();
    headers_mut.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-cache, no-transform"),
    );
    headers_mut.insert(
        HeaderName::from_static("x-accel-buffering"),
        HeaderValue::from_static("no"),
    );

    Ok(response)
}

fn map_multipart_error(err: MultipartError) -> ApiError {
    if err.status() == StatusCode::PAYLOAD_TOO_LARGE {
        ApiError::payload_too_large("アップロードサイズが上限（10MB）を超えています。")
    } else {
        ApiError::bad_request("multipart リクエストの形式が不正です。")
    }
}

fn resolve_request_id(ext: Option<Extension<RequestId>>) -> String {
    match ext {
        Some(Extension(RequestId(id))) => id,
        None => format!("req_{}", Uuid::now_v7().simple()),
    }
}
