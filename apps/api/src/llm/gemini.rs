use std::time::Duration;

use async_trait::async_trait;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use reqwest::StatusCode;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use zeroize::Zeroizing;

use crate::{
    config::AppConfig,
    image_prep::PreparedInput,
    llm::{
        LlmError, LlmOutput, LlmProvider, TokenUsage,
        prompts::{
            build_refine_user_prompt, combined_system_prompt, refine_system_prompt,
            stage1_system_prompt, stage2_system_prompt, wrap_untrusted_tag,
        },
        schemas::{
            combined_response_schema, filter_response_schema, refine_response_schema,
            reply_response_schema,
        },
        types::{
            GeminiCombinedRaw, GeminiFilterRaw, GeminiRefineRaw, GeminiReplyRaw, ModelTier,
            RefineRequest,
        },
    },
};

const GEMINI_MAX_OUTPUT_TOKENS: u32 = 2560;
const GEMINI_HTTP_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const GEMINI_HTTP_REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone)]
struct GeminiTransport {
    http: reqwest::Client,
    api_base_url: String,
    api_key: Option<Zeroizing<String>>,
    model_id: String,
    thinking_level: Option<&'static str>,
}

impl GeminiTransport {
    fn new(
        http: reqwest::Client,
        config: &AppConfig,
        model_id: String,
        thinking_level: Option<&'static str>,
    ) -> Self {
        Self {
            http,
            api_base_url: config.gemini_api_base_url.trim_end_matches('/').to_owned(),
            api_key: config.gemini_api_key.clone(),
            model_id,
            thinking_level,
        }
    }

    async fn generate_json<T: DeserializeOwned>(
        &self,
        system_prompt: &str,
        user_parts: Vec<GeminiPartRequest>,
        response_json_schema: &'static Value,
    ) -> Result<LlmOutput<T>, LlmError> {
        let api_key = self
            .api_key
            .as_deref()
            .map(String::as_str)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| LlmError::ConfigError("GEMINI_API_KEY is not configured".to_owned()))?;

        let endpoint = format!(
            "{}/v1beta/models/{}:generateContent",
            self.api_base_url, self.model_id
        );

        let payload = GenerateContentRequest {
            system_instruction: GeminiContentRequest {
                role: None,
                parts: vec![GeminiPartRequest::Text {
                    text: system_prompt.to_owned(),
                }],
            },
            contents: vec![GeminiContentRequest {
                role: Some("user"),
                parts: user_parts,
            }],
            generation_config: GenerationConfig {
                max_output_tokens: GEMINI_MAX_OUTPUT_TOKENS,
                response_mime_type: "application/json",
                response_json_schema,
                thinking_config: self.thinking_level.map(|level| ThinkingConfig {
                    thinking_level: level,
                }),
            },
        };

        let body_bytes =
            Zeroizing::new(serde_json::to_vec(&payload).map_err(|err| {
                LlmError::InvalidOutput(format!("request serialize failed: {err}"))
            })?);

        let response = self
            .http
            .post(endpoint)
            .header("x-goog-api-key", api_key)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body_bytes.as_slice().to_vec())
            .send()
            .await
            .map_err(map_reqwest_error)?;

        let status = response.status();
        let resp_bytes =
            Zeroizing::new(response.bytes().await.map_err(map_reqwest_error)?.to_vec());

        if !status.is_success() {
            return Err(map_http_error(status, &resp_bytes));
        }

        parse_gemini_response::<T>(&resp_bytes)
    }
}

/// `gemini-3.5-flash-lite` client used for Stage 1 fast filtering, combined mode, and fallback.
#[derive(Clone)]
pub struct GeminiFlashLiteClient {
    transport: GeminiTransport,
}

impl GeminiFlashLiteClient {
    pub fn from_config(config: &AppConfig) -> Self {
        let http = build_http_client();
        Self::with_client(http, config)
    }

    pub fn with_client(http: reqwest::Client, config: &AppConfig) -> Self {
        Self {
            transport: GeminiTransport::new(http, config, config.gemini_filter_model.clone(), None),
        }
    }
}

/// `gemini-4-hydrogen` client enforcing `thinkingConfig: { thinkingLevel: "low" }` and
/// `maxOutputTokens: 2560`.
#[derive(Clone)]
pub struct GeminiHydrogenClient {
    transport: GeminiTransport,
}

impl GeminiHydrogenClient {
    pub fn from_config(config: &AppConfig) -> Self {
        let http = build_http_client();
        Self::with_client(http, config)
    }

    pub fn with_client(http: reqwest::Client, config: &AppConfig) -> Self {
        Self {
            transport: GeminiTransport::new(
                http,
                config,
                config.gemini_premium_model.clone(),
                Some("low"),
            ),
        }
    }
}

#[async_trait]
impl LlmProvider for GeminiFlashLiteClient {
    fn model_id(&self) -> &str {
        &self.transport.model_id
    }

    fn model_tier(&self) -> ModelTier {
        ModelTier::FlashLite
    }

    async fn filter_stage1(
        &self,
        input: &PreparedInput,
    ) -> Result<LlmOutput<GeminiFilterRaw>, LlmError> {
        let parts = build_input_parts(input, None);
        self.transport
            .generate_json(stage1_system_prompt(), parts, filter_response_schema())
            .await
    }

    async fn generate_replies(
        &self,
        input: &PreparedInput,
        stage1_summary: Option<&str>,
    ) -> Result<LlmOutput<GeminiReplyRaw>, LlmError> {
        let system = stage2_system_prompt(input.relationship, input.stance);
        let parts = build_input_parts(input, stage1_summary);
        self.transport
            .generate_json(&system, parts, reply_response_schema())
            .await
    }

    async fn filter_combined(
        &self,
        input: &PreparedInput,
    ) -> Result<LlmOutput<GeminiCombinedRaw>, LlmError> {
        let system = combined_system_prompt(input.relationship, input.stance);
        let parts = build_input_parts(input, None);
        self.transport
            .generate_json(&system, parts, combined_response_schema())
            .await
    }

    async fn refine_reply(
        &self,
        req: &RefineRequest,
    ) -> Result<LlmOutput<GeminiRefineRaw>, LlmError> {
        let system = refine_system_prompt(req.relationship, req.adjustment);
        let parts = vec![GeminiPartRequest::Text {
            text: build_refine_user_prompt(&req.summary, &req.current_reply),
        }];
        self.transport
            .generate_json(&system, parts, refine_response_schema())
            .await
    }
}

#[async_trait]
impl LlmProvider for GeminiHydrogenClient {
    fn model_id(&self) -> &str {
        &self.transport.model_id
    }

    fn model_tier(&self) -> ModelTier {
        ModelTier::Hydrogen
    }

    async fn filter_stage1(
        &self,
        input: &PreparedInput,
    ) -> Result<LlmOutput<GeminiFilterRaw>, LlmError> {
        let parts = build_input_parts(input, None);
        self.transport
            .generate_json(stage1_system_prompt(), parts, filter_response_schema())
            .await
    }

    async fn generate_replies(
        &self,
        input: &PreparedInput,
        stage1_summary: Option<&str>,
    ) -> Result<LlmOutput<GeminiReplyRaw>, LlmError> {
        let system = stage2_system_prompt(input.relationship, input.stance);
        let parts = build_input_parts(input, stage1_summary);
        self.transport
            .generate_json(&system, parts, reply_response_schema())
            .await
    }

    async fn filter_combined(
        &self,
        input: &PreparedInput,
    ) -> Result<LlmOutput<GeminiCombinedRaw>, LlmError> {
        let system = combined_system_prompt(input.relationship, input.stance);
        let parts = build_input_parts(input, None);
        self.transport
            .generate_json(&system, parts, combined_response_schema())
            .await
    }

    async fn refine_reply(
        &self,
        req: &RefineRequest,
    ) -> Result<LlmOutput<GeminiRefineRaw>, LlmError> {
        let system = refine_system_prompt(req.relationship, req.adjustment);
        let parts = vec![GeminiPartRequest::Text {
            text: build_refine_user_prompt(&req.summary, &req.current_reply),
        }];
        self.transport
            .generate_json(&system, parts, refine_response_schema())
            .await
    }
}

/// Optional startup verification probe checking configured Gemini models via `/v1beta/models/{id}`.
pub async fn verify_gemini_models_startup(config: &AppConfig) -> Result<(), String> {
    let api_key = config
        .gemini_api_key
        .as_deref()
        .map(String::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "GEMINI_API_KEY is required when GEMINI_VERIFY_MODELS_ON_STARTUP=true".to_owned()
        })?;

    let client = build_http_client();
    let base = config.gemini_api_base_url.trim_end_matches('/');

    for model_id in [&config.gemini_filter_model, &config.gemini_premium_model] {
        let url = format!("{base}/v1beta/models/{model_id}");
        let res = client
            .get(&url)
            .header("x-goog-api-key", api_key)
            .send()
            .await
            .map_err(|err| format!("failed to probe Gemini model '{model_id}': {err}"))?;

        if !res.status().is_success() {
            return Err(format!(
                "Gemini model '{model_id}' verification failed with HTTP {}",
                res.status().as_u16()
            ));
        }
    }

    Ok(())
}

fn build_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(GEMINI_HTTP_CONNECT_TIMEOUT)
        .timeout(GEMINI_HTTP_REQUEST_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("reqwest rustls client should build")
}

fn build_input_parts(
    input: &PreparedInput,
    stage1_summary: Option<&str>,
) -> Vec<GeminiPartRequest> {
    let mut prompt_sections = Vec::new();

    if let Some(summary) = stage1_summary {
        let trimmed = summary.trim();
        if !trimmed.is_empty() {
            prompt_sections.push(format!(
                "【第1段階の客観的要約（参考）】\n{}",
                wrap_untrusted_tag("stage1_summary", trimmed)
            ));
        }
    }

    if let Some(text) = &input.text {
        let trimmed = text.trim();
        if !trimmed.is_empty() {
            prompt_sections.push(format!(
                "【預けられたメッセージ本文】\n{}",
                wrap_untrusted_tag("untrusted_message", trimmed)
            ));
        }
    }

    if prompt_sections.is_empty() {
        prompt_sections.push(
            "添付されたスクリーンショット画像の内容を読み取り、指定のJSONスキーマに従って出力してください。"
                .to_owned(),
        );
    } else if input.image.is_some() {
        prompt_sections.push(
            "添付のスクリーンショット画像もあわせて読み取り、指定のJSONスキーマに従って出力してください。"
                .to_owned(),
        );
    }

    let mut parts = vec![GeminiPartRequest::Text {
        text: prompt_sections.join("\n\n"),
    }];

    if let Some(image) = &input.image {
        let encoded = STANDARD.encode(image.jpeg_bytes.as_slice());
        parts.push(GeminiPartRequest::InlineData {
            inline_data: GeminiInlineData {
                mime_type: "image/jpeg",
                data: encoded,
            },
        });
    }

    parts
}

fn map_reqwest_error(err: reqwest::Error) -> LlmError {
    if err.is_timeout() {
        LlmError::Timeout
    } else {
        LlmError::UpstreamUnavailable("transport error".to_owned())
    }
}

fn map_http_error(status: StatusCode, body: &[u8]) -> LlmError {
    if status == StatusCode::TOO_MANY_REQUESTS {
        return LlmError::RateLimited;
    }
    if status == StatusCode::GATEWAY_TIMEOUT || status == StatusCode::REQUEST_TIMEOUT {
        return LlmError::Timeout;
    }
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        return LlmError::ConfigError(format!("Gemini returned HTTP {}", status.as_u16()));
    }

    if status == StatusCode::BAD_REQUEST {
        if let Ok(err_payload) = serde_json::from_slice::<GeminiErrorEnvelope>(body) {
            let msg_lower = err_payload.error.message.to_ascii_lowercase();
            if msg_lower.contains("unable to process input image")
                || msg_lower.contains("invalid image")
                || msg_lower.contains("could not decode")
            {
                return LlmError::ImageUnreadable("upstream image unreadable".to_owned());
            }
        }
        return LlmError::UpstreamUnavailable("upstream rejected request".to_owned());
    }

    LlmError::UpstreamUnavailable(format!("upstream HTTP {}", status.as_u16()))
}

fn parse_gemini_response<T: DeserializeOwned>(resp_bytes: &[u8]) -> Result<LlmOutput<T>, LlmError> {
    let parsed: GenerateContentResponse = serde_json::from_slice(resp_bytes)
        .map_err(|_| LlmError::InvalidOutput("invalid Gemini response JSON".to_owned()))?;

    if let Some(feedback) = parsed.prompt_feedback
        && let Some(reason) = feedback.block_reason
        && !reason.is_empty()
    {
        return Err(LlmError::ContentBlocked("prompt blocked"));
    }

    let candidate = parsed
        .candidates
        .into_iter()
        .next()
        .ok_or_else(|| LlmError::InvalidOutput("missing candidate".to_owned()))?;

    if let Some(reason) = candidate.finish_reason.as_deref() {
        match reason {
            "SAFETY"
            | "RECITATION"
            | "PROHIBITED_CONTENT"
            | "BLOCKLIST"
            | "SPII"
            | "IMAGE_SAFETY"
            | "IMAGE_PROHIBITED_CONTENT" => {
                return Err(LlmError::ContentBlocked("candidate blocked"));
            }
            "IMAGE_OTHER" | "IMAGE_RECITATION" => {
                return Err(LlmError::ImageUnreadable("image unreadable".to_owned()));
            }
            "MAX_TOKENS" => {
                return Err(LlmError::InvalidOutput(
                    "output truncated at maxOutputTokens".to_owned(),
                ));
            }
            _ => {}
        }
    }

    let mut json_text = String::new();
    if let Some(content) = candidate.content {
        for part in content.parts {
            if part.thought == Some(true) {
                continue;
            }
            if let Some(text) = part.text {
                json_text.push_str(&text);
            }
        }
    }

    let trimmed = json_text.trim();
    if trimmed.is_empty() {
        return Err(LlmError::InvalidOutput(
            "empty non-thought output".to_owned(),
        ));
    }

    let data = serde_json::from_str::<T>(trimmed)
        .map_err(|_| LlmError::InvalidOutput("structured output schema mismatch".to_owned()))?;

    let usage = parsed
        .usage_metadata
        .map(|u| TokenUsage {
            input_tokens: u.prompt_token_count.unwrap_or(0),
            output_tokens: u
                .candidates_token_count
                .unwrap_or(0)
                .saturating_add(u.thoughts_token_count.unwrap_or(0)),
        })
        .unwrap_or_default();

    Ok(LlmOutput { data, usage })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GenerateContentRequest<'a> {
    system_instruction: GeminiContentRequest<'a>,
    contents: Vec<GeminiContentRequest<'a>>,
    generation_config: GenerationConfig<'a>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GeminiContentRequest<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    role: Option<&'a str>,
    parts: Vec<GeminiPartRequest>,
}

#[derive(Serialize)]
#[serde(untagged)]
enum GeminiPartRequest {
    Text {
        text: String,
    },
    InlineData {
        #[serde(rename = "inlineData")]
        inline_data: GeminiInlineData,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GeminiInlineData {
    mime_type: &'static str,
    data: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GenerationConfig<'a> {
    max_output_tokens: u32,
    response_mime_type: &'static str,
    response_json_schema: &'a Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    thinking_config: Option<ThinkingConfig>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ThinkingConfig {
    thinking_level: &'static str,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GenerateContentResponse {
    #[serde(default)]
    candidates: Vec<Candidate>,
    prompt_feedback: Option<PromptFeedback>,
    usage_metadata: Option<UsageMetadata>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PromptFeedback {
    block_reason: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Candidate {
    content: Option<CandidateContent>,
    finish_reason: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CandidateContent {
    #[serde(default)]
    parts: Vec<CandidatePart>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CandidatePart {
    text: Option<String>,
    thought: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UsageMetadata {
    prompt_token_count: Option<u32>,
    candidates_token_count: Option<u32>,
    thoughts_token_count: Option<u32>,
}

#[derive(Deserialize)]
struct GeminiErrorEnvelope {
    error: GeminiErrorDetail,
}

#[derive(Deserialize)]
struct GeminiErrorDetail {
    message: String,
}
