use std::{
    convert::Infallible,
    pin::Pin,
    sync::Arc,
    task::{Context, Poll},
    time::{Duration, Instant},
};

use axum::response::sse::Event;
use futures_core::Stream;
use serde::Serialize;
use tokio::{sync::mpsc, task::JoinHandle};
use tokio_util::sync::CancellationToken;
use tracing::instrument::WithSubscriber as _;

use crate::{
    auth::Caller,
    clock::JstPeriod,
    error::ApiError,
    image_prep::PreparedInput,
    llm::{
        LlmError, TokenUsage,
        types::{
            ModelTier, RefineRequest, RefineResponse, SseDoneEvent, SseErrorEvent, SseMetaEvent,
            SseReplyResultEvent,
        },
    },
    quota::{
        FilterExecutionPlan, QuotaReservationGuard, QuotaSnapshot, RefineExecutionPlan,
        record_filter_success, record_refine_success, remaining_today_for_caller,
    },
    state::AppState,
};

/// SSE response stream tied to a [`CancellationToken`].
///
/// Dropping the stream (e.g. client socket disconnect) cancels the token immediately so
/// in-flight upstream AI tasks are aborted without charging the user's quota.
pub struct CancellableSseStream {
    rx: mpsc::Receiver<Result<Event, Infallible>>,
    cancel_token: CancellationToken,
}

impl Drop for CancellableSseStream {
    fn drop(&mut self) {
        self.cancel_token.cancel();
    }
}

impl Stream for CancellableSseStream {
    type Item = Result<Event, Infallible>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.rx.poll_recv(cx)
    }
}

/// Guard ensuring spawned upstream tasks are aborted whenever dropped before completion.
struct AbortOnDrop<T>(Option<JoinHandle<T>>);

impl<T> AbortOnDrop<T> {
    fn new(handle: JoinHandle<T>) -> Self {
        Self(Some(handle))
    }

    fn abort(&mut self) {
        if let Some(handle) = self.0.take() {
            handle.abort();
        }
    }

    async fn await_result(&mut self) -> Result<T, tokio::task::JoinError> {
        let res = match self.0.as_mut() {
            Some(handle) => handle.await,
            None => unreachable!("AbortOnDrop awaited after completion/abort"),
        };
        self.0 = None;
        res
    }
}

impl<T> Drop for AbortOnDrop<T> {
    fn drop(&mut self) {
        self.abort();
    }
}

/// Spawn the two-stage or combined SSE filtering pipeline and return its cancellable stream.
#[allow(clippy::too_many_arguments)]
pub fn start_filter_sse(
    state: AppState,
    caller: Caller,
    period: JstPeriod,
    snapshot: QuotaSnapshot,
    plan: FilterExecutionPlan,
    quota_guard: QuotaReservationGuard,
    input: Arc<PreparedInput>,
    request_id: String,
) -> CancellableSseStream {
    let (tx, rx) = mpsc::channel::<Result<Event, Infallible>>(8);
    let cancel_token = CancellationToken::new();
    let task_cancel = cancel_token.clone();
    let dispatch = tracing::dispatcher::get_default(|d| d.clone());

    tokio::spawn(
        async move {
            run_filter_pipeline(
                tx,
                task_cancel,
                state,
                caller,
                period,
                snapshot,
                plan,
                quota_guard,
                input,
                request_id,
            )
            .await;
        }
        .with_subscriber(dispatch),
    );

    CancellableSseStream { rx, cancel_token }
}

#[allow(clippy::too_many_arguments)]
async fn run_filter_pipeline(
    tx: mpsc::Sender<Result<Event, Infallible>>,
    cancel_token: CancellationToken,
    state: AppState,
    caller: Caller,
    period: JstPeriod,
    snapshot: QuotaSnapshot,
    plan: FilterExecutionPlan,
    quota_guard: QuotaReservationGuard,
    input: Arc<PreparedInput>,
    request_id: String,
) {
    let started = Instant::now();
    let tier = caller.tier();
    let (trial_hydrogen_remaining, fair_use_active) = match &caller {
        Caller::Guest { .. } => (0, false),
        Caller::User(u) => (
            u.trial_hydrogen_remaining,
            matches!(
                plan,
                FilterExecutionPlan::CombinedFlashLite {
                    fair_use_active: true
                }
            ),
        ),
    };

    let meta = SseMetaEvent {
        request_id: request_id.clone(),
        tier,
        remaining_today: remaining_today_for_caller(&caller, &snapshot),
        trial_hydrogen_remaining,
        fair_use_active,
    };

    if !send_sse_json(&tx, "meta", &meta).await {
        return;
    }

    match plan {
        FilterExecutionPlan::CombinedFlashLite { .. } => {
            run_combined_mode(
                &tx,
                &cancel_token,
                &state,
                &caller,
                &period,
                quota_guard,
                input,
                &request_id,
                started,
            )
            .await;
        }
        FilterExecutionPlan::ParallelTwoStage {
            consume_trial_hydrogen,
        } => {
            run_parallel_two_stage(
                &tx,
                &cancel_token,
                &state,
                &caller,
                &period,
                quota_guard,
                input,
                consume_trial_hydrogen,
                &request_id,
                started,
            )
            .await;
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_combined_mode(
    tx: &mpsc::Sender<Result<Event, Infallible>>,
    cancel_token: &CancellationToken,
    state: &AppState,
    caller: &Caller,
    period: &JstPeriod,
    quota_guard: QuotaReservationGuard,
    input: Arc<PreparedInput>,
    request_id: &str,
    started: Instant,
) {
    let flash_lite = Arc::clone(&state.flash_lite);
    let mut task = AbortOnDrop::new(tokio::spawn(async move {
        flash_lite.filter_combined(&input).await
    }));

    let llm_result = tokio::select! {
        _ = cancel_token.cancelled() => {
            task.abort();
            return;
        }
        res = task.await_result() => res,
    };

    let output = match llm_result {
        Ok(Ok(out)) => out,
        Ok(Err(err)) => {
            emit_llm_error(tx, request_id, caller, state.flash_lite.model_id(), &err).await;
            return;
        }
        Err(_) => {
            emit_sse_error(
                tx,
                "UPSTREAM_UNAVAILABLE",
                "現在 AI 応答が一時的に混み合っています。少し時間をおいてお試しください。",
            )
            .await;
            return;
        }
    };

    let usage = output.usage;
    let Ok((filter_event, reply_event)) =
        output.data.into_stage_events(ModelTier::FlashLite, false)
    else {
        emit_llm_error(
            tx,
            request_id,
            caller,
            state.flash_lite.model_id(),
            &LlmError::InvalidOutput("character length validation failed".to_owned()),
        )
        .await;
        return;
    };

    if cancel_token.is_cancelled() {
        return;
    }

    if record_filter_success(&state.db, caller, period, false)
        .await
        .is_err()
    {
        emit_sse_error(tx, "DB_UNAVAILABLE", "利用状況の更新に失敗しました。").await;
        return;
    }
    quota_guard.commit_and_release();

    if !send_sse_json(tx, "filter_result", &filter_event).await {
        return;
    }
    if !send_sse_json(tx, "reply_result", &reply_event).await {
        return;
    }
    log_filter_completed(
        request_id,
        caller,
        state.flash_lite.model_id(),
        false,
        started.elapsed().as_millis() as u64,
        usage,
    );
    let done = SseDoneEvent {
        status: "ok".to_owned(),
        zero_retention_verified: true,
    };
    let _ = send_sse_json(tx, "done", &done).await;
}

#[allow(clippy::too_many_arguments)]
async fn run_parallel_two_stage(
    tx: &mpsc::Sender<Result<Event, Infallible>>,
    cancel_token: &CancellationToken,
    state: &AppState,
    caller: &Caller,
    period: &JstPeriod,
    quota_guard: QuotaReservationGuard,
    input: Arc<PreparedInput>,
    consume_trial_hydrogen: bool,
    request_id: &str,
    started: Instant,
) {
    let flash_a = Arc::clone(&state.flash_lite);
    let input_a = Arc::clone(&input);
    let mut task_a = AbortOnDrop::new(tokio::spawn(async move {
        flash_a.filter_stage1(&input_a).await
    }));

    let hydrogen_b = Arc::clone(&state.hydrogen);
    let input_b = Arc::clone(&input);
    let mut task_b = AbortOnDrop::new(tokio::spawn(async move {
        hydrogen_b.generate_replies(&input_b, None).await
    }));

    let res_a = tokio::select! {
        _ = cancel_token.cancelled() => {
            task_a.abort();
            task_b.abort();
            return;
        }
        res = task_a.await_result() => res,
    };

    let output_a = match res_a {
        Ok(Ok(out)) => out,
        Ok(Err(err)) => {
            task_b.abort();
            emit_llm_error(tx, request_id, caller, state.flash_lite.model_id(), &err).await;
            return;
        }
        Err(_) => {
            task_b.abort();
            emit_sse_error(
                tx,
                "UPSTREAM_UNAVAILABLE",
                "現在 AI 応答が一時的に混み合っています。少し時間をおいてお試しください。",
            )
            .await;
            return;
        }
    };

    let usage_a = output_a.usage;
    let Ok(filter_event) = output_a.data.into_sse_event() else {
        task_b.abort();
        emit_llm_error(
            tx,
            request_id,
            caller,
            state.flash_lite.model_id(),
            &LlmError::InvalidOutput("stage1 character validation failed".to_owned()),
        )
        .await;
        return;
    };

    if cancel_token.is_cancelled() || !send_sse_json(tx, "filter_result", &filter_event).await {
        task_b.abort();
        return;
    }

    let stage2_timeout = Duration::from_millis(state.config.stage2_timeout_ms);
    let timed_b = tokio::select! {
        _ = cancel_token.cancelled() => {
            task_b.abort();
            return;
        }
        res = tokio::time::timeout(stage2_timeout, task_b.await_result()) => res,
    };

    let mut fallback_needed = false;
    let mut resolved_reply: Option<(SseReplyResultEvent, TokenUsage, &str, bool)> = None;

    match timed_b {
        Ok(Ok(Ok(output_b))) => match output_b.data.into_reply_options() {
            Ok(replies) => {
                resolved_reply = Some((
                    SseReplyResultEvent {
                        model_tier: ModelTier::Hydrogen,
                        fallback: false,
                        replies,
                    },
                    output_b.usage,
                    state.hydrogen.model_id(),
                    false,
                ));
            }
            Err(_) => {
                fallback_needed = true;
            }
        },
        Ok(Ok(Err(LlmError::ContentBlocked(reason)))) => {
            emit_llm_error(
                tx,
                request_id,
                caller,
                state.hydrogen.model_id(),
                &LlmError::ContentBlocked(reason),
            )
            .await;
            return;
        }
        Ok(Ok(Err(_other_err))) => {
            fallback_needed = true;
        }
        Ok(Err(_join_err)) => {
            fallback_needed = true;
        }
        Err(_timeout_elapsed) => {
            task_b.abort();
            fallback_needed = true;
        }
    }

    if fallback_needed {
        if cancel_token.is_cancelled() {
            return;
        }

        let flash_fb = Arc::clone(&state.flash_lite);
        let input_fb = Arc::clone(&input);
        let summary_fb = filter_event.summary.clone();
        let mut fb_task = AbortOnDrop::new(tokio::spawn(async move {
            flash_fb
                .generate_replies(&input_fb, Some(&summary_fb))
                .await
        }));

        let fb_res = tokio::select! {
            _ = cancel_token.cancelled() => {
                fb_task.abort();
                return;
            }
            res = fb_task.await_result() => res,
        };

        let output_fb = match fb_res {
            Ok(Ok(out)) => out,
            Ok(Err(err)) => {
                emit_llm_error(tx, request_id, caller, state.flash_lite.model_id(), &err).await;
                return;
            }
            Err(_) => {
                emit_sse_error(
                    tx,
                    "UPSTREAM_UNAVAILABLE",
                    "現在 AI 応答が一時的に混み合っています。少し時間をおいてお試しください。",
                )
                .await;
                return;
            }
        };

        let Ok(replies) = output_fb.data.into_reply_options() else {
            emit_llm_error(
                tx,
                request_id,
                caller,
                state.flash_lite.model_id(),
                &LlmError::InvalidOutput("fallback reply validation failed".to_owned()),
            )
            .await;
            return;
        };

        resolved_reply = Some((
            SseReplyResultEvent {
                model_tier: ModelTier::FlashLite,
                fallback: true,
                replies,
            },
            output_fb.usage,
            state.flash_lite.model_id(),
            true,
        ));
    }

    let Some((reply_event, usage_b, model_used, used_fallback)) = resolved_reply else {
        return;
    };

    if cancel_token.is_cancelled() {
        return;
    }

    let should_consume_trial = consume_trial_hydrogen && !used_fallback;
    if record_filter_success(&state.db, caller, period, should_consume_trial)
        .await
        .is_err()
    {
        emit_sse_error(tx, "DB_UNAVAILABLE", "利用状況の更新に失敗しました。").await;
        return;
    }
    quota_guard.commit_and_release();

    if !send_sse_json(tx, "reply_result", &reply_event).await {
        return;
    }
    let combined_usage = TokenUsage {
        input_tokens: usage_a.input_tokens.saturating_add(usage_b.input_tokens),
        output_tokens: usage_a.output_tokens.saturating_add(usage_b.output_tokens),
    };
    log_filter_completed(
        request_id,
        caller,
        model_used,
        used_fallback,
        started.elapsed().as_millis() as u64,
        combined_usage,
    );
    let done = SseDoneEvent {
        status: "ok".to_owned(),
        zero_retention_verified: true,
    };
    let _ = send_sse_json(tx, "done", &done).await;
}

/// Execute tone refinement (`POST /v1/tobari/refine`) with Hydrogen -> Flash Lite fallback.
#[allow(clippy::too_many_arguments)]
pub async fn run_refine_pipeline(
    state: &AppState,
    user_id: &str,
    caller: &Caller,
    period: &JstPeriod,
    plan: RefineExecutionPlan,
    quota_guard: QuotaReservationGuard,
    req: &RefineRequest,
    request_id: &str,
) -> Result<RefineResponse, ApiError> {
    let started = Instant::now();

    let (response, usage, model_used, used_fallback, should_consume_trial) = match plan {
        RefineExecutionPlan::DirectFlashLite => {
            let out = state
                .flash_lite
                .refine_reply(req)
                .await
                .map_err(|err| map_refine_llm_error(&err))?;
            let usage = out.usage;
            let mapped = out
                .data
                .into_response(ModelTier::FlashLite, false)
                .map_err(|_| {
                    ApiError::upstream_error(
                        "UPSTREAM_UNAVAILABLE",
                        "現在 AI 応答が一時的に混み合っています。少し時間をおいてお試しください。",
                    )
                })?;
            (mapped, usage, state.flash_lite.model_id(), false, false)
        }
        RefineExecutionPlan::HydrogenWithFallback {
            consume_trial_refine,
        } => {
            let timeout = Duration::from_millis(state.config.stage2_timeout_ms);
            let timed = tokio::time::timeout(timeout, state.hydrogen.refine_reply(req)).await;
            let fallback_needed = match timed {
                Ok(Ok(out)) => {
                    let usage = out.usage;
                    if let Ok(mapped) = out.data.into_response(ModelTier::Hydrogen, false) {
                        return commit_and_return_refine(
                            state,
                            user_id,
                            caller,
                            period,
                            quota_guard,
                            mapped,
                            usage,
                            state.hydrogen.model_id(),
                            false,
                            consume_trial_refine,
                            request_id,
                            started,
                        )
                        .await;
                    }
                    true
                }
                Ok(Err(err)) => {
                    if !err.is_fallback_eligible() {
                        return Err(map_refine_llm_error(&err));
                    }
                    true
                }
                Err(_) => true,
            };

            if !fallback_needed {
                unreachable!()
            }

            let fb_out = state
                .flash_lite
                .refine_reply(req)
                .await
                .map_err(|err| map_refine_llm_error(&err))?;
            let usage = fb_out.usage;
            let mapped = fb_out
                .data
                .into_response(ModelTier::FlashLite, true)
                .map_err(|_| {
                    ApiError::upstream_error(
                        "UPSTREAM_UNAVAILABLE",
                        "現在 AI 応答が一時的に混み合っています。少し時間をおいてお試しください。",
                    )
                })?;
            (mapped, usage, state.flash_lite.model_id(), true, false)
        }
    };

    commit_and_return_refine(
        state,
        user_id,
        caller,
        period,
        quota_guard,
        response,
        usage,
        model_used,
        used_fallback,
        should_consume_trial,
        request_id,
        started,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn commit_and_return_refine(
    state: &AppState,
    user_id: &str,
    caller: &Caller,
    period: &JstPeriod,
    quota_guard: QuotaReservationGuard,
    response: RefineResponse,
    usage: TokenUsage,
    model_used: &str,
    used_fallback: bool,
    should_consume_trial: bool,
    request_id: &str,
    started: Instant,
) -> Result<RefineResponse, ApiError> {
    record_refine_success(&state.db, user_id, period, should_consume_trial).await?;
    quota_guard.commit_and_release();

    tracing::info!(
        event = "tobari_refine_completed",
        request_id = %request_id,
        user_tier = caller.tier().as_str(),
        model_used = model_used,
        fallback = used_fallback,
        latency_ms = started.elapsed().as_millis() as u64,
        input_tokens = usage.input_tokens,
        output_tokens = usage.output_tokens,
    );

    Ok(response)
}

fn map_refine_llm_error(err: &LlmError) -> ApiError {
    ApiError::upstream_error(err.sse_code(), err.user_message())
}

async fn send_sse_json<T: Serialize>(
    tx: &mpsc::Sender<Result<Event, Infallible>>,
    event_name: &'static str,
    payload: &T,
) -> bool {
    let Ok(event) = Event::default().event(event_name).json_data(payload) else {
        return false;
    };
    tx.send(Ok(event)).await.is_ok()
}

async fn emit_sse_error(tx: &mpsc::Sender<Result<Event, Infallible>>, code: &str, message: &str) {
    let payload = SseErrorEvent {
        code: code.to_owned(),
        message: message.to_owned(),
    };
    let _ = send_sse_json(tx, "error", &payload).await;
}

async fn emit_llm_error(
    tx: &mpsc::Sender<Result<Event, Infallible>>,
    request_id: &str,
    caller: &Caller,
    model_used: &str,
    err: &LlmError,
) {
    tracing::warn!(
        event = "tobari_filter_failed",
        request_id = %request_id,
        user_tier = caller.tier().as_str(),
        model_used = model_used,
        error_code = err.sse_code(),
    );
    emit_sse_error(tx, err.sse_code(), err.user_message()).await;
}

fn log_filter_completed(
    request_id: &str,
    caller: &Caller,
    model_used: &str,
    fallback: bool,
    latency_ms: u64,
    usage: TokenUsage,
) {
    tracing::info!(
        event = "tobari_filter_completed",
        request_id = %request_id,
        user_tier = caller.tier().as_str(),
        model_used = model_used,
        fallback = fallback,
        latency_ms = latency_ms,
        input_tokens = usage.input_tokens,
        output_tokens = usage.output_tokens,
    );
}
