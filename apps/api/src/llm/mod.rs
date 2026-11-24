pub mod gemini;
pub mod prompts;
pub mod schemas;
pub mod types;

use async_trait::async_trait;

use crate::{
    image_prep::PreparedInput,
    llm::types::{
        GeminiCombinedRaw, GeminiFilterRaw, GeminiRefineRaw, GeminiReplyRaw, ModelTier,
        RefineRequest,
    },
};

/// Non-PII token accounting returned by LLM providers for zero-retention telemetry.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TokenUsage {
    pub input_tokens: u32,
    pub output_tokens: u32,
}

/// Provider result paired with token telemetry.
#[derive(Debug, Clone)]
pub struct LlmOutput<T> {
    pub data: T,
    pub usage: TokenUsage,
}

/// Typed upstream LLM failure modes mapped deterministically into SSE or JSON errors.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LlmError {
    ContentBlocked(&'static str),
    ImageUnreadable(String),
    Timeout,
    RateLimited,
    UpstreamUnavailable(String),
    InvalidOutput(String),
    ConfigError(String),
}

impl LlmError {
    /// Whether this failure should trigger graceful fallback to `gemini-3.5-flash-lite`.
    pub fn is_fallback_eligible(&self) -> bool {
        matches!(
            self,
            Self::Timeout
                | Self::RateLimited
                | Self::UpstreamUnavailable(_)
                | Self::InvalidOutput(_)
        )
    }

    pub fn sse_code(&self) -> &'static str {
        match self {
            Self::ContentBlocked(_) => "CONTENT_BLOCKED",
            Self::ImageUnreadable(_) => "IMAGE_UNREADABLE",
            Self::Timeout => "TIMEOUT",
            Self::RateLimited
            | Self::UpstreamUnavailable(_)
            | Self::InvalidOutput(_)
            | Self::ConfigError(_) => "UPSTREAM_UNAVAILABLE",
        }
    }

    pub fn user_message(&self) -> &'static str {
        match self {
            Self::ContentBlocked(_) => {
                "安全上の理由によりこの内容は処理できませんでした。表現を変えてお試しください。"
            }
            Self::ImageUnreadable(_) => {
                "文字が読み取りづらい画像でした。もう少し明るい画面でお試しください。"
            }
            Self::Timeout => "応答の生成に時間がかかっています。少し待ってから再度お試しください。",
            Self::RateLimited
            | Self::UpstreamUnavailable(_)
            | Self::InvalidOutput(_)
            | Self::ConfigError(_) => {
                "現在 AI 応答が一時的に混み合っています。少し時間をおいてお試しください。"
            }
        }
    }
}

/// Abstract LLM provider enabling mock injection and model generation upgrades.
#[async_trait]
pub trait LlmProvider: Send + Sync {
    fn model_id(&self) -> &str;
    fn model_tier(&self) -> ModelTier;

    async fn filter_stage1(
        &self,
        input: &PreparedInput,
    ) -> Result<LlmOutput<GeminiFilterRaw>, LlmError>;

    async fn generate_replies(
        &self,
        input: &PreparedInput,
        stage1_summary: Option<&str>,
    ) -> Result<LlmOutput<GeminiReplyRaw>, LlmError>;

    async fn filter_combined(
        &self,
        input: &PreparedInput,
    ) -> Result<LlmOutput<GeminiCombinedRaw>, LlmError>;

    async fn refine_reply(
        &self,
        req: &RefineRequest,
    ) -> Result<LlmOutput<GeminiRefineRaw>, LlmError>;
}
