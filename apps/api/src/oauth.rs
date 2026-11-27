use std::{sync::Arc, time::Duration};

use jsonwebtoken::{
    Algorithm, DecodingKey, EncodingKey, Header, Validation, decode, decode_header, encode,
    jwk::{JwkSet, KeyAlgorithm, PublicKeyUse},
};
use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;
use zeroize::Zeroizing;

use crate::{config::AppConfig, error::ApiError};

const JWKS_CACHE_TTL_SECS: i64 = 3600;
const JWKS_MIN_REFRESH_INTERVAL_SECS: i64 = 30;
const OIDC_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const OIDC_REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const APPLE_ISSUER: &str = "https://appleid.apple.com";
const GOOGLE_ISSUERS: [&str; 2] = ["https://accounts.google.com", "accounts.google.com"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedIdentity {
    pub subject: String,
    pub audience: String,
}

#[derive(Debug, Deserialize)]
struct OidcClaims {
    sub: String,
    #[serde(default)]
    email_verified: Option<EmailVerifiedClaim>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum EmailVerifiedClaim {
    Bool(bool),
    Str(String),
}

impl EmailVerifiedClaim {
    fn is_verified_true(&self) -> bool {
        match self {
            Self::Bool(b) => *b,
            Self::Str(s) => s.eq_ignore_ascii_case("true"),
        }
    }
}

#[derive(Debug, Serialize)]
struct AppleClientSecretClaims<'a> {
    iss: &'a str,
    iat: i64,
    exp: i64,
    aud: &'a str,
    sub: &'a str,
}

#[derive(Debug, Deserialize)]
struct AppleTokenExchangeResponse {
    refresh_token: Option<String>,
}

/// Cached OIDC JWKS verifier and Apple token exchange/revoke client.
#[derive(Clone)]
pub struct OidcClient {
    http: reqwest::Client,
    apple_jwks: Arc<RwLock<Option<(i64, JwkSet)>>>,
    google_jwks: Arc<RwLock<Option<(i64, JwkSet)>>>,
}

impl Default for OidcClient {
    fn default() -> Self {
        Self::new()
    }
}

impl OidcClient {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(OIDC_CONNECT_TIMEOUT)
            .timeout(OIDC_REQUEST_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("reqwest client for OIDC should build");
        Self {
            http,
            apple_jwks: Arc::new(RwLock::new(None)),
            google_jwks: Arc::new(RwLock::new(None)),
        }
    }

    /// Verify a Sign in with Apple identity token against Apple's JWKS.
    pub async fn verify_apple_id_token(
        &self,
        token: &str,
        config: &AppConfig,
        now_unix_secs: i64,
    ) -> Result<VerifiedIdentity, ApiError> {
        if config.apple_client_ids.is_empty() {
            return Err(ApiError::bad_request(
                "Sign in with Apple はこの環境で設定されていません。",
            ));
        }

        self.verify_oidc_token(
            token,
            &config.apple_jwks_url,
            &self.apple_jwks,
            &[APPLE_ISSUER],
            &config.apple_client_ids,
            now_unix_secs,
            false,
        )
        .await
    }

    /// Verify a Google Sign-In ID token against Google's JWKS.
    pub async fn verify_google_id_token(
        &self,
        token: &str,
        config: &AppConfig,
        now_unix_secs: i64,
    ) -> Result<VerifiedIdentity, ApiError> {
        if config.google_client_ids.is_empty() {
            return Err(ApiError::bad_request(
                "Google ログインはこの環境で設定されていません。",
            ));
        }

        self.verify_oidc_token(
            token,
            &config.google_jwks_url,
            &self.google_jwks,
            &GOOGLE_ISSUERS,
            &config.google_client_ids,
            now_unix_secs,
            true,
        )
        .await
    }

    /// Exchange an Apple `authorization_code` for a refresh token stored encrypted for later revoke.
    pub async fn exchange_apple_authorization_code(
        &self,
        code: &str,
        preferred_client_id: Option<&str>,
        config: &AppConfig,
        now_unix_secs: i64,
    ) -> Result<Zeroizing<String>, ApiError> {
        let client_id = preferred_client_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| config.apple_client_ids.first().map(String::as_str))
            .ok_or_else(|| {
                ApiError::bad_request("Sign in with Apple のクライアント ID が設定されていません。")
            })?;
        let client_secret = build_apple_client_secret(config, client_id, now_unix_secs)?;

        let form_body = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("client_id", client_id)
            .append_pair("client_secret", &client_secret)
            .append_pair("code", code)
            .append_pair("grant_type", "authorization_code")
            .finish();

        let response = self
            .http
            .post(&config.apple_token_url)
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .body(form_body)
            .send()
            .await
            .map_err(|_| {
                ApiError::upstream_error(
                    "APPLE_TOKEN_EXCHANGE_FAILED",
                    "Apple 認証サーバーとの通信に失敗しました。",
                )
            })?;

        let status = response.status();
        if status.is_client_error() {
            return Err(ApiError::unauthorized(
                "Apple 認証コードの検証に失敗しました。",
            ));
        }
        if !status.is_success() {
            return Err(ApiError::upstream_error(
                "APPLE_TOKEN_EXCHANGE_FAILED",
                "Apple 認証サーバーが一時的に利用できません。",
            ));
        }

        let payload = response
            .json::<AppleTokenExchangeResponse>()
            .await
            .map_err(|_| {
                ApiError::upstream_error(
                    "APPLE_TOKEN_EXCHANGE_FAILED",
                    "Apple 認証サーバーの応答解析に失敗しました。",
                )
            })?;

        let refresh_token = payload
            .refresh_token
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                ApiError::unauthorized("Apple リフレッシュトークンを取得できませんでした。")
            })?;

        Ok(Zeroizing::new(refresh_token))
    }

    /// Revoke a stored Sign in with Apple refresh token on `DELETE /v1/auth/me`.
    pub async fn revoke_apple_refresh_token(
        &self,
        refresh_token: &str,
        config: &AppConfig,
        now_unix_secs: i64,
    ) -> Result<(), ApiError> {
        let client_id = config.apple_client_ids.first().ok_or_else(|| {
            ApiError::upstream_error(
                "APPLE_REVOKE_FAILED",
                "Apple アカウント連携の失効設定が不足しています。",
            )
        })?;
        let client_secret = build_apple_client_secret(config, client_id, now_unix_secs)?;

        let form_body = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("client_id", client_id)
            .append_pair("client_secret", &client_secret)
            .append_pair("token", refresh_token)
            .append_pair("token_type_hint", "refresh_token")
            .finish();

        let response = self
            .http
            .post(&config.apple_revoke_url)
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .body(form_body)
            .send()
            .await
            .map_err(|_| {
                ApiError::upstream_error(
                    "APPLE_REVOKE_FAILED",
                    "Apple アカウント連携の失効に失敗しました。時間をおいて再度お試しください。",
                )
            })?;

        if !response.status().is_success() {
            return Err(ApiError::upstream_error(
                "APPLE_REVOKE_FAILED",
                "Apple アカウント連携の失効に失敗しました。時間をおいて再度お試しください。",
            ));
        }

        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn verify_oidc_token(
        &self,
        token: &str,
        jwks_url: &str,
        cache: &RwLock<Option<(i64, JwkSet)>>,
        issuers: &[&str],
        audiences: &[String],
        now_unix_secs: i64,
        require_email_verified_true: bool,
    ) -> Result<VerifiedIdentity, ApiError> {
        let header = decode_header(token)
            .map_err(|_| ApiError::unauthorized("認証トークンの形式が不正です。"))?;

        if !matches!(header.alg, Algorithm::RS256 | Algorithm::ES256) {
            return Err(ApiError::unauthorized("非対応の署名アルゴリズムです。"));
        }

        let kid = header
            .kid
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| ApiError::unauthorized("トークンの鍵 ID (kid) が不足しています。"))?;

        let jwk_set = self.get_jwks(jwks_url, cache, now_unix_secs, false).await?;
        let jwk = match jwk_set.find(kid) {
            Some(found) => found.clone(),
            None => {
                // Key rotation fallback: refresh JWKS once before rejecting.
                let refreshed = self.get_jwks(jwks_url, cache, now_unix_secs, true).await?;
                refreshed
                    .find(kid)
                    .cloned()
                    .ok_or_else(|| ApiError::unauthorized("一致する公開鍵が見つかりません。"))?
            }
        };

        if let Some(key_use) = jwk.common.public_key_use.as_ref()
            && *key_use != PublicKeyUse::Signature
        {
            return Err(ApiError::unauthorized(
                "署名用途以外の公開鍵は使用できません。",
            ));
        }
        if let Some(key_alg) = jwk.common.key_algorithm
            && key_alg != KeyAlgorithm::from(header.alg)
        {
            return Err(ApiError::unauthorized(
                "公開鍵のアルゴリズムが一致しません。",
            ));
        }

        let decoding_key = DecodingKey::from_jwk(&jwk)
            .map_err(|_| ApiError::unauthorized("公開鍵の解析に失敗しました。"))?;

        let mut validation = Validation::new(header.alg);
        validation.validate_exp = false;
        validation.validate_nbf = false;
        validation.set_issuer(issuers);
        validation.set_audience(audiences);

        #[derive(Debug, Deserialize)]
        struct RawClaimsWithExp {
            sub: String,
            exp: u64,
            #[serde(default)]
            nbf: Option<u64>,
            #[serde(default)]
            aud: Option<serde_json::Value>,
            #[serde(default)]
            email_verified: Option<EmailVerifiedClaim>,
        }

        let token_data = decode::<RawClaimsWithExp>(token, &decoding_key, &validation)
            .map_err(|_| ApiError::unauthorized("外部認証トークンの検証に失敗しました。"))?;

        let now_u64 = u64::try_from(now_unix_secs).unwrap_or(0);
        if now_unix_secs < 0 || token_data.claims.exp <= now_u64 {
            return Err(ApiError::unauthorized(
                "外部認証トークンの有効期限が切れています。",
            ));
        }
        if token_data
            .claims
            .nbf
            .is_some_and(|nbf| nbf > now_u64.saturating_add(60))
        {
            return Err(ApiError::unauthorized(
                "外部認証トークンの有効開始時刻前のため使用できません。",
            ));
        }

        let claims = OidcClaims {
            sub: token_data.claims.sub,
            email_verified: token_data.claims.email_verified,
        };

        let verified_ok = if require_email_verified_true {
            claims
                .email_verified
                .as_ref()
                .is_some_and(EmailVerifiedClaim::is_verified_true)
        } else {
            !claims
                .email_verified
                .as_ref()
                .is_some_and(|v| !v.is_verified_true())
        };
        if !verified_ok {
            return Err(ApiError::unauthorized(
                "メールアドレスが確認されていないアカウントです。",
            ));
        }

        let audience = match token_data.claims.aud.as_ref() {
            Some(serde_json::Value::String(s)) => audiences
                .iter()
                .find(|allowed| allowed.as_str() == s)
                .cloned()
                .unwrap_or_else(|| audiences[0].clone()),
            Some(serde_json::Value::Array(arr)) => arr
                .iter()
                .filter_map(|v| v.as_str())
                .find_map(|cand| audiences.iter().find(|allowed| allowed.as_str() == cand))
                .cloned()
                .unwrap_or_else(|| audiences[0].clone()),
            _ => audiences[0].clone(),
        };

        let subject = claims.sub.trim().to_owned();
        if subject.is_empty() {
            return Err(ApiError::unauthorized(
                "認証トークンにユーザー識別子が含まれていません。",
            ));
        }

        Ok(VerifiedIdentity { subject, audience })
    }

    async fn get_jwks(
        &self,
        jwks_url: &str,
        cache: &RwLock<Option<(i64, JwkSet)>>,
        now_unix_secs: i64,
        force_refresh: bool,
    ) -> Result<JwkSet, ApiError> {
        {
            let guard = cache.read().await;
            if let Some((fetched_at, jwks)) = guard.as_ref() {
                let age = now_unix_secs.saturating_sub(*fetched_at);
                if (!force_refresh && age < JWKS_CACHE_TTL_SECS)
                    || (force_refresh && age < JWKS_MIN_REFRESH_INTERVAL_SECS)
                {
                    return Ok(jwks.clone());
                }
            }
        }

        let response = self.http.get(jwks_url).send().await.map_err(|_| {
            ApiError::upstream_error(
                "OIDC_JWKS_UNAVAILABLE",
                "認証プロバイダの公開鍵を取得できませんでした。",
            )
        })?;

        if !response.status().is_success() {
            return Err(ApiError::upstream_error(
                "OIDC_JWKS_UNAVAILABLE",
                "認証プロバイダの公開鍵取得に失敗しました。",
            ));
        }

        let jwks = response.json::<JwkSet>().await.map_err(|_| {
            ApiError::upstream_error(
                "OIDC_JWKS_UNAVAILABLE",
                "認証プロバイダの公開鍵形式が不正です。",
            )
        })?;

        let mut guard = cache.write().await;
        *guard = Some((now_unix_secs, jwks.clone()));
        Ok(jwks)
    }
}

fn build_apple_client_secret(
    config: &AppConfig,
    client_id: &str,
    now_unix_secs: i64,
) -> Result<Zeroizing<String>, ApiError> {
    let team_id = config
        .apple_team_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            ApiError::internal_error("APPLE_TEAM_ID が設定されていないため処理を続行できません。")
        })?;
    let key_id = config
        .apple_key_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            ApiError::internal_error("APPLE_KEY_ID が設定されていないため処理を続行できません。")
        })?;
    let private_pem = config
        .apple_private_key_pem
        .as_deref()
        .map(String::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            ApiError::internal_error(
                "APPLE_PRIVATE_KEY_PEM が設定されていないため処理を続行できません。",
            )
        })?;

    let encoding_key = EncodingKey::from_ec_pem(private_pem.as_bytes())
        .map_err(|_| ApiError::internal_error("APPLE_PRIVATE_KEY_PEM の形式が不正です。"))?;

    let mut header = Header::new(Algorithm::ES256);
    header.kid = Some(key_id.to_owned());

    let claims = AppleClientSecretClaims {
        iss: team_id,
        iat: now_unix_secs,
        exp: now_unix_secs.saturating_add(300),
        aud: APPLE_ISSUER,
        sub: client_id,
    };

    let jwt = encode(&header, &claims, &encoding_key).map_err(|_| {
        ApiError::internal_error("Apple クライアントシークレットの署名に失敗しました。")
    })?;
    Ok(Zeroizing::new(jwt))
}
