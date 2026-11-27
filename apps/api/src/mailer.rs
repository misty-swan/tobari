use std::time::Duration;

use async_trait::async_trait;
use serde::Serialize;
use zeroize::Zeroizing;

use crate::config::AppConfig;

const RESEND_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const RESEND_REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

/// Abstraction for delivering Magic Link sign-in emails without leaking PII to logs.
#[async_trait]
pub trait EmailSender: Send + Sync {
    async fn send_magic_link(&self, to_email: &str, magic_link_url: &str) -> Result<(), String>;
}

/// Resend HTTP API email sender (`POST /emails`).
pub struct ResendEmailSender {
    client: reqwest::Client,
    api_base_url: String,
    api_key: Zeroizing<String>,
    from_email: String,
}

impl ResendEmailSender {
    pub fn from_config(config: &AppConfig) -> Option<Self> {
        let api_key = config.resend_api_key.as_deref()?.trim();
        if api_key.is_empty() {
            return None;
        }
        let client = reqwest::Client::builder()
            .connect_timeout(RESEND_CONNECT_TIMEOUT)
            .timeout(RESEND_REQUEST_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("reqwest client for Resend should build");
        Some(Self {
            client,
            api_base_url: config.resend_api_base_url.clone(),
            api_key: Zeroizing::new(api_key.to_owned()),
            from_email: config.magic_link_from_email.clone(),
        })
    }
}

#[derive(Serialize)]
struct ResendEmailPayload<'a> {
    from: &'a str,
    to: [&'a str; 1],
    subject: &'a str,
    text: String,
}

#[async_trait]
impl EmailSender for ResendEmailSender {
    async fn send_magic_link(&self, to_email: &str, magic_link_url: &str) -> Result<(), String> {
        let body = ResendEmailPayload {
            from: &self.from_email,
            to: [to_email],
            subject: "【帳 - tobari】ログイン用リンクのご案内",
            text: format!(
                "『帳 - tobari』をご利用いただきありがとうございます。\n\n\
                 以下のリンクを開くと、ログイン（または初回アカウント登録）が完了します。\n\n\
                 {magic_link_url}\n\n\
                 ※ このリンクの有効期限は15分です。\n\
                 ※ お心当たりのない場合は、このメールをそのまま破棄してください。\n"
            ),
        };

        let url = format!("{}/emails", self.api_base_url);
        let response = self
            .client
            .post(url)
            .bearer_auth(self.api_key.as_str())
            .json(&body)
            .send()
            .await
            .map_err(|err| format!("resend request error: {err}"))?;

        if !response.status().is_success() {
            return Err(format!("resend returned status {}", response.status()));
        }

        Ok(())
    }
}

/// Development fallback when `RESEND_API_KEY` is unconfigured; never logs email or token.
#[derive(Debug, Default)]
pub struct NoopDevEmailSender;

#[async_trait]
impl EmailSender for NoopDevEmailSender {
    async fn send_magic_link(&self, _to_email: &str, _magic_link_url: &str) -> Result<(), String> {
        tracing::info!(event = "magic_link_delivery_skipped_unconfigured");
        Ok(())
    }
}
